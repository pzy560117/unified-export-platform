# TASK-EXECUTOR-001：Provider 查询、游标分页与流式写入 v1

- Task ID: TASK-20260511-001
- Issue: ISSUE-011 / GitHub #11
- Status: implemented for M3 minimal path
- Scope: Excel/CSV 主路径的 provider `metadata -> count -> query` 调用、游标分页、流式写入、进度更新；ISSUE-012 追加 20000 行默认阈值、分片 ZIP manifest、空数据仅表头文件策略。
- Non-goal: 不统一承接复杂 Word/PDF/CUSTOM 模板；不实现 OSS 上传或下载授权。

## 1. 执行入口

Scheduler 抢锁成功后，worker 调用 executor：

```js
const executor = createExportTaskExecutor({ service, providerClient, fileWriter });
await executor.executeTask(taskId, { pageSize: 1000 });
```

要求：

- `taskId` 必须存在，且通常处于 `EXECUTING`。
- `providerClient` 必须实现 `metadata(request)`、`count(request)`、`query(request)`。
- `fileWriter` 推荐为流式 writer，至少实现 `writeHeader(fields)`、`writeRows(rows)`、`close()`；也可传 Node `Writable` objectMode stream。

## 2. Provider 调用顺序

Excel/CSV 主路径固定顺序：

1. `metadata`：读取字段、表头和 cursor 限制。
2. `count`：读取 `totalCount` 与可选 `snapshotToken`。
3. `query`：首页 `cursorToken=null`，后续使用上页 `nextCursorToken`，直到 `hasMore=false`。

所有请求均带：

- `requestId`
- `taskId`
- `taskCode`
- `contractVersion="export-provider.v1"`
- `format`
- `queryParams`
- 可选 `callerContext`

- `count.snapshotToken` 如存在，后续每次 `query` 必须带回。
- `metadata` / `count` / `query` 按 `provider-contract-v1.md` 的最大尝试次数执行前置重试记录；重试使用相同 `requestId`、`taskId`、`cursorToken` 与 `snapshotToken`，每次下一尝试前写入 `RETRY` 日志。
- 查询最终失败时任务进入 `FAILED`，写入标准 `errorCode`、安全 `errorMessage` 和 `FAIL` 日志；日志详情必须脱敏。

## 3. 游标分页规则

- `pageSize` 不得超过 `metadata.cursor.pageSizeMax`。
- `hasMore=true` 时，Provider 必须返回非空 `nextCursorToken`。
- 平台不得跳页；每页以当前 cursor 请求，写入成功后更新进度。
- `processedCount` 优先使用 Provider 返回值；缺省时按本页 rows 累加。

## 4. 流式写入规则

- 执行器先根据 `metadata.fields` 写表头。
- 每页 `query.rows` 到达后立即调用 `fileWriter.writeRows(rows)`，避免把全量数据缓存在 executor 内。
- 空数据时仍写表头，并产出一个 `HEADER_ONLY` 文件 manifest。
- 单文件数据行默认阈值 `singleFileRowLimit=20000`：
  - `totalDataRows <= 20000`：产出单文件 manifest（`SINGLE_FILE`，0 行为 `HEADER_ONLY`）。
  - `totalDataRows > 20000`：按 20000 数据行一片拆分，每片都包含表头，并产出 ZIP manifest（`SPLIT_ZIP`，`type=application/zip`）。
- 当前最小实现提供：
  - `InMemoryExportFileWriter`：兼容测试替身。
  - `InMemoryChunkedZipExportFileWriter` / `createChunkedZipExportFileWriter`：分片/ZIP/空表头测试替身，返回可追踪 manifest；真实 OSS 上传与下载授权由后续 Issue 承接。
  - `createStreamExportFileWriter(writable)`：Node Writable objectMode 适配。

## 5. 进度与终态

执行器会更新任务：

| 时机 | 状态/字段 |
| --- | --- |
| `count` 后 | `totalCount`、`processedCount=0`、`progressPercent=0` |
| 每页写入后 | `processedCount`、`progressPercent`，并写 `PROGRESS` 日志 |
| 全部完成 | `status=COMPLETED`、`progressPercent=100`、释放 lock 字段，并写 `COMPLETE` 日志 |
| Provider/写入/OSS 上传失败 | `status=FAILED`、`errorCode`、安全 `errorMessage`、释放 lock 字段，并写 `FAIL` 日志 |

进度计算：`totalCount > 0` 时按 `floor(processedCount / totalCount * 100)`，完成前最高 99；完成时置 100。

## 5.1 失败可追溯约定

- Provider 可重试失败：在下一次尝试前写 `RETRY` task/audit log，`details` 至少包含 `phase`、`attempt`、`maxAttempts`、`requestId`、`cursorToken`、`snapshotToken` 和 `errorCode`。
- Provider 最终失败：调用 `failTask`，任务置 `FAILED`，详情接口返回安全 `errorMessage`，task/audit log 写 `FAIL`。
- OSS 上传失败：执行器支持注入 `storageClient.upload` 测试替身；上传异常同样置 `FAILED` 并记录 `OSS_UPLOAD_FAILED` 等错误码、失败阶段和脱敏详情。不接入真实 OSS。
- 错误消息与日志详情不得包含 token/secret/password/cookie/credential/privateKey/authorization 等凭据。

## 6. 验收映射

| 验收标准 | 覆盖 |
| --- | --- |
| AC-006 | 已覆盖大数据主路径的游标分页、流式逐页写入、超过 20000 行分片与 ZIP manifest。 |
| AC-E001 | `po-0` 空数据完成，生成仅表头文件策略 `HEADER_ONLY`。 |
| AC-E004 | Provider query 失败时按重试策略记录 `RETRY` 前置日志；最终失败任务进入 `FAILED`，记录标准错误码/安全错误消息，详情和日志可追溯。 |
| AC-E005 | 注入式 `storageClient.upload` 失败时任务进入 `FAILED`，记录 `OSS_UPLOAD_FAILED` / 安全失败原因和脱敏日志详情。 |
| AC-E010 | `po-20000` 保持单文件；`po-20001` 拆为 ZIP（首片 20000 行，次片 1 行）。 |

## 7. 测试入口

- `tests/api/export-provider-execution.test.js`
  - `po-20001`：验证 `metadata -> count -> query`、21 次游标分页、流式写入、进度与完成日志。
  - `po-0`：验证空数据写表头。
  - query 失败：验证 `FAILED` 与 `errorMessage` 可追溯。
- `tests/api/export-failure-traceability.test.js`
  - Provider query 连续失败：验证重试前置 `RETRY` 日志、相同 request/cursor/snapshot、最终 `FAILED`、安全 `errorMessage` 与脱敏详情。
  - OSS 上传失败 fake：验证任务失败、`OSS_UPLOAD_FAILED`、失败阶段与原因可追溯。
- `tests/api/export-chunk-zip.test.js`
  - `po-20000`：验证默认阈值内保持单文件。
  - `po-20001`：验证超过默认阈值后拆分为多 part 并生成 ZIP manifest。
  - `po-0`：验证空数据完成且仅保留表头文件。
