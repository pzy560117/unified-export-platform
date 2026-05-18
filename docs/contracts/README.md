# Contracts

- [CONTRACT-001：Provider Contract v1 与错误映射](./provider-contract-v1.md)
- [AUTH-001：导出微服务认证边界与调用方上下文 v1](./auth-boundary-and-caller-context-v1.md)
- [TASK-API-001：导出任务创建接口 v1](./export-task-create-api-v1.md)
- [TASK-API-002：导出任务详情/进度查询接口 v1](./export-task-detail-api-v1.md)
- [TASK-API-003：导出任务历史分页接口 v1](./export-task-history-list-api-v1.md)
- [TASK-API-004：导出任务下载接口 v1](./export-task-download-api-v1.md)
- [TASK-LOG-001：任务日志与审计日志基础结构 v1](./export-task-log-audit-v1.md)
- [TASK-SCHEDULER-001：Scheduler 轮询与 DB 原子抢锁 v1](./export-scheduler-lock-v1.md)
- [TASK-SCHEDULER-002：按子系统并发限制 v1](./export-subsystem-concurrency-v1.md)
- [TASK-EXECUTOR-001：Provider 查询、游标分页与流式写入 v1](./export-provider-execution-v1.md)

## Samples

- [SAMPLE-001：采购订单导出样板 v1](../samples/purchase-order-export-sample-v1.md)

## Implementations

- `src/export/task-service.js`：ISSUE-004 创建任务、ISSUE-005 任务详情/进度查询、ISSUE-006 历史分页与可见性过滤、ISSUE-008 任务日志和审计日志基础结构、ISSUE-009 scheduler 轮询与 DB 原子抢锁语义、ISSUE-010 按子系统并发限制、ISSUE-011 provider 查询/游标分页/流式写入、ISSUE-014 下载接口/OSS 签名 URL/stream 分支的最小服务实现。
