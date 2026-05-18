# Monitoring Plan：统一导出平台

## 1. 核心指标

| Metric | Dimension | Alert Suggestion |
| --- | --- | --- |
| export_task_create_total | taskCode, format, callerService | 创建量突增/突降 |
| export_task_status_total | status, taskCode | FAILED/CANCELED/EXPIRED 异常上升 |
| export_task_execution_duration_seconds | taskCode, format, rowRange | P95/P99 超过发布阈值 |
| export_task_provider_error_total | taskCode, providerErrorCode | provider 查询/渲染失败上升 |
| export_task_oss_upload_error_total | bucket, taskCode | OSS 上传失败非 0 告警 |
| export_task_download_total | mode, statusCode | 403/410/5xx 异常上升 |
| export_task_cleanup_result_total | result | 清理失败非 0 告警 |
| export_scheduler_claim_total | ownerId, result | 多实例抢锁异常/长期无 claim |

## 2. 日志字段

- taskId
- taskCode
- format
- status
- callerService
- operationSource
- operatorId / tenantId / traceId
- errorCode / sanitized errorMessage
- objectKey（不得包含密钥）
- lockOwnerId / lockExpiresAt

## 3. 发布后检查

1. 创建任务：PENDING 返回 < 1s。
2. scheduler：可 claim 且同子系统并发限制生效。
3. provider：metadata/count/query 或 metadata/render 顺序符合契约。
4. 文件：XLSX/CSV/ZIP/WORD/PDF/CUSTOM 文件元信息正确。
5. 下载：SIGNED_URL/STREAM 可用；过期返回 410；无权返回 403。
6. cleanup：过期文件可标记 EXPIRED，删除失败有日志。
7. 审计：CREATE/EXECUTE/PROGRESS/COMPLETE/FAIL/DOWNLOAD/CANCEL/RETRY/CLEANUP 可追溯。

## 4. 告警分级

- P0：越权下载、敏感信息泄露、批量失败、无法回滚。
- P1：OSS 上传失败、provider 大面积失败、scheduler 卡死。
- P2：单个 taskCode 失败率升高、清理失败、下载 410/403 异常波动。
