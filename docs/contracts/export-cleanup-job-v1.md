# TASK-API-006：过期文件清理/标记过期契约 v1

- Task ID: TASK-20260511-001
- Issue: ISSUE-016 / GitHub #16
- Status: implemented for M4 minimal path
- Scope: Cleanup Job、过期标记/可选删除、清理日志、空清理。
- Non-goal: 不做长期归档系统；不锁定真实 OSS 运维凭据/权限（ISSUE-017 后续复核）。

## 1. 保留期配置

Registry entry 的 `storage` 可外置配置：

```js
storage: {
  provider: 'aliyun-oss',
  signedUrlExpiresSeconds: 300,
  fileRetentionDays: 15,
  historyRetentionDays: 30,
  downloadMode: 'SIGNED_URL',
  streamMaxBytes: 10485760
}
```

默认策略：

- `fileRetentionDays = 15`：已完成导出文件默认保留 15 天。
- `historyRetentionDays = 30`：历史记录默认保留 30 天。

说明：当前最小实现从 registry/storage 配置读取默认值；正式 bucket/path、清理权限与调度周期由 ISSUE-017 运维配置确认。

## 2. Cleanup Job 行为

入口：`createExportTaskCleanupJob({ service|repository, registryRepository, storageClient, now, batchSize, deleteExpiredFiles, deleteExpiredHistory })`，或通过 service 快捷方法 `service.cleanupExpiredTasks(options)`。

执行：

```js
await cleanup.run({
  now: new Date('2026-05-16T00:00:00.000Z'),
  deleteExpiredFiles: true,
  deleteExpiredHistory: false,
  callerContext: { callerService: 'cleanup-job', operatorId: 'system-cleanup' }
});
```

规则：

1. 扫描 repository 当前批次任务，默认 `batchSize=500`。
2. `COMPLETED` 任务的文件到期后标记：
   - task `status = EXPIRED`
   - `expiredAt` / `file.expiredAt`
   - 若缺失 `file.expiresAt`，按 `completedAt + storage.fileRetentionDays` 推导。
3. `deleteExpiredFiles=true` 且 `storageClient.deleteObject` 可用时，删除 OSS 对象并写入 `file.deletedAt` / `fileDeletedAt`。
4. `deleteExpiredHistory=true` 且 repository 支持 `delete` 时，超过 `historyRetentionDays` 的历史任务可删除。
5. 无到期任务时返回空清理摘要，不报错、不写无意义任务日志。
6. `dryRun=true` 时仅返回预计结果，不更新 repository、不删除对象。

## 3. 响应摘要

```json
{
  "checkedCount": 1,
  "expiredCount": 1,
  "deletedFileCount": 1,
  "deletedHistoryCount": 0,
  "dryRun": false,
  "expiredTasks": [
    {
      "taskId": "task_issue_016_expired",
      "fileExpiresAt": "2026-05-15T00:00:00.000Z",
      "objectKey": "exports/task_issue_016_expired/result.xlsx",
      "fileDeleted": true
    }
  ],
  "deletedFileKeys": ["exports/task_issue_016_expired/result.xlsx"],
  "historyDeletedTasks": [],
  "failedFileDeletes": []
}
```

## 4. 日志与审计

每个被标记过期的任务写入 `CLEANUP` task/audit log：

- `action = CLEANUP`
- `status = EXPIRED`
- `message = expired export file marked` 或 `expired export file marked and deleted`
- `details.result = EXPIRED`
- `details.fileExpiresAt` / `details.historyExpiresAt`
- `details.objectKey`（仅对象 key 摘要，不记录签名 URL 或凭据）
- `details.fileDeleted`
- `callerContext` 使用 Job 传入上下文；缺省回退到任务创建上下文。

## 5. 下载失效联动

被 Cleanup Job 标记为 `EXPIRED` 后，`GET /api/export/tasks/{taskId}/download` 返回：

```json
{
  "errorCode": "FILE_EXPIRED",
  "message": "download file has expired"
}
```

HTTP status：`410`。

## 6. 验收映射

| 验收标准 | 覆盖 |
| --- | --- |
| AC-011 | 过期文件可被 Cleanup Job 标记 `EXPIRED`，可选删除 OSS 对象，下载返回 410 失效结果。 |
| FR-011 | 文件过期清理策略可执行，默认文件 15 天、历史 30 天由配置提供。 |
| AC-010 延续 | 清理动作写 `CLEANUP` 日志，保留调用来源、操作人、对象 key 摘要和过期时间。 |

## 7. 测试入口

- `tests/api/export-cleanup-job.test.js`
  - 过期完成任务标记 `EXPIRED`。
  - `deleteExpiredFiles=true` 时调用 storage client 删除对象并记录删除时间。
  - 缺失 `file.expiresAt` 时按默认 15 天文件保留期推导。
  - `deleteExpiredHistory=true` 时按默认 30 天历史保留期清理历史。
  - 空清理安全返回摘要。
  - 标记过期后下载返回 `410 FILE_EXPIRED`。
