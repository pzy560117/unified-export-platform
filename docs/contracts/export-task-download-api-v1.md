# TASK-API-004：导出任务下载接口 v1

- Task ID: TASK-20260511-001
- Issue: ISSUE-014 / GitHub #14；ISSUE-015 / GitHub #15 增量补充
- Status: implemented for M4 minimal path；ISSUE-015 已补充下载前有效期校验、签名 TTL 封顶与调用方上下文审计
- Scope: `GET /api/export/tasks/{taskId}/download`，已完成且未过期任务返回阿里云 OSS 签名 URL，必要时支持 stream 分支，并记录下载日志；下载前校验文件/任务有效期，过期返回 410 或等价失效结果。
- Non-goal: 不建设导出服务自身认证/权限中心；不绕过权限暴露裸 OSS 地址；不实现过期清理 Job（ISSUE-016）；OSS 运维配置最终锁定仍依赖 ISSUE-017。

## 1. API

```http
GET /api/export/tasks/{taskId}/download
```

可选 query：

- `mode=signed_url|stream|auto`
  - 默认 `signed_url`。
  - `stream` 返回服务端文件流对象。
  - `auto` 根据 `storage.streamMaxBytes` 对小文件走 stream，否则签名 URL。
- `signedUrlExpiresSeconds`：本次签名 URL TTL；默认由 registry/storage 配置提供。实际签名 TTL 不得超过文件剩余保留时间。

## 2. 成功响应

### 2.1 默认签名 URL

```json
{
  "mode": "SIGNED_URL",
  "provider": "aliyun-oss",
  "fileName": "purchase-order-export.xlsx",
  "contentType": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "sizeBytes": 2048,
  "expiresAt": "2026-05-16T00:05:00.000Z",
  "fileExpiresAt": "2026-05-31T00:00:00.000Z",
  "url": "https://<bucket>.<endpoint>/<objectKey>?OSSAccessKeyId=...&Expires=...&Signature=..."
}
```

约束：

- URL 必须是临时签名 URL，不返回裸 object address。
- 下载日志只记录 `objectKey`、文件名、类型、大小、签名过期时间等摘要，不持久化完整签名 URL。

### 2.2 Stream 分支

```js
{
  mode: 'STREAM',
  fileName,
  contentType,
  sizeBytes,
  stream // Node Readable stream
}
```

Stream 分支用于签名 URL 不适合直接下发的场景（例如网关需要代理、小文件自动代理、客户端无法直连 OSS）。当前最小实现通过 `storageClient.createReadStream` 注入，真实 OSS SDK stream 由 ISSUE-017/运维配置确认后接入。

## 3. 前置校验与错误

| 场景 | 响应 |
| --- | --- |
| taskId 不存在 | `404 TASK_NOT_FOUND` |
| 外部访问策略拒绝 | `403 TASK_ACCESS_DENIED`，记录拒绝审计，不记录 objectKey/签名 URL |
| 任务/文件已过期 | `410 FILE_EXPIRED`，在状态/文件 manifest 检查阶段返回，不调用 OSS 签名或 stream |
| 任务非 `COMPLETED` | `409 TASK_NOT_DOWNLOADABLE` |
| file manifest 不存在 | `409 FILE_NOT_AVAILABLE` |
| 指定 stream 但 storage client 不支持 | `409 STREAM_NOT_SUPPORTED` |
| 指定签名 URL 但 storage client 不支持 | `409 SIGNED_URL_NOT_SUPPORTED` |

## 4. 审计与日志

下载请求写入 `DOWNLOAD` task/audit log：

- 成功：记录文件摘要和签名过期摘要。
- 权限拒绝：记录 `result=DENIED`、调用方上下文和失败原因，不记录 objectKey/签名 URL，避免泄露文件详情。
- 过期：记录 `result=EXPIRED`、调用方上下文、失败原因和 `fileExpiresAt`。

- `mode`: `SIGNED_URL` 或 `STREAM`
- `provider`: `aliyun-oss`（签名 URL 分支）
- `fileName` / `contentType` / `sizeBytes`
- `signedUrlExpiresAt`（签名 URL 分支）
- `fileExpiresAt`（文件/任务保留期到期时间）
- `objectKey`（仅成功下载记录对象 key 摘要，不记录完整签名 URL）
- `callerContext` 中的 `callerService`、`operationSource`、`operatorId`、`tenantId`、`traceId`

## 5. OSS 配置

Registry entry 可配置：

```js
storage: {
  provider: 'aliyun-oss',
  bucket: 'export-results',
  endpoint: 'oss-cn-hangzhou.aliyuncs.com',
  signedUrlExpiresSeconds: 300,
  downloadMode: 'SIGNED_URL',
  streamMaxBytes: 10485760,
  fileRetentionDays: 15
}
```

说明：

- 默认值仅为本地最小实现与测试替身；正式 bucket/path/签名 TTL/stream 条件需由 ISSUE-017 运维配置锁定。
- `fileRetentionDays` 为 manifest `expiresAt` 生成/运维配置的默认保留期依据；下载接口以任务/manifest 中的 `expiresAt` 为准做下载前校验。
- 当前 `createAliyunOssStorageClient` 是无真实凭据的签名 URL 适配骨架，真实 AK/SecurityToken 不写入仓库。

## 6. 验收映射

| 验收标准 | 覆盖 |
| --- | --- |
| AC-003 | `COMPLETED` 且未过期任务默认返回阿里云 OSS 签名 URL；`mode=stream` 可走流式下载分支；非完成/缺文件/过期任务不可下载。 |
| AC-010 | 下载成功、权限拒绝、文件过期均写 `DOWNLOAD` task/audit log，保留调用来源、操作人、结果摘要和签名/文件过期时间。 |
| AC-009 / AC-E006 | 外部 accessPolicy 拒绝返回 403，不泄露 objectKey 或签名 URL，并记录调用方审计。 |
| AC-E007 | 任务/文件过期返回 410 `FILE_EXPIRED`，不调用 OSS 签名或 stream。 |

## 7. 测试入口

- `tests/api/export-task-download.test.js`
  - 签名 URL 默认分支与 DOWNLOAD 日志。
  - stream 分支。
  - 非 `COMPLETED` 返回 409。
  - 过期文件返回 410。
  - 外部访问策略拒绝返回 403 并记录拒绝审计。
  - 签名 URL TTL 不超过文件剩余保留期。
  - EXPIRED 任务/过期文件返回 410 并记录过期审计。
