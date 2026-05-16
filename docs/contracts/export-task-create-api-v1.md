# TASK-API-001：导出任务创建接口 v1

- Task ID: TASK-20260511-001
- Issue: ISSUE-004 / GitHub #4
- Status: implemented for M2 create-task path
- Endpoint: `POST /api/export/tasks`
- Scope: 创建导出任务、校验 `taskCode`、接收调用方上下文、写入 `PENDING`、1 秒内返回 `taskId`。
- Non-goal: 不同步生成文件；不做下载、调度、OSS、历史列表；不建设导出服务自身认证或权限中心。

## 1. 请求

```json
{
  "taskCode": "purchase-order-export",
  "format": "XLSX",
  "queryParams": {
    "signedDateStart": "2026-05-01",
    "signedDateEnd": "2026-05-31"
  },
  "callerContext": {
    "callerService": "purchase-service",
    "operationSource": "purchase-order-list",
    "requesterType": "USER",
    "operatorId": "u-10001",
    "operatorName": "Alice",
    "tenantId": "tenant-a",
    "roles": ["PURCHASE_EXPORTER"],
    "dataScopes": ["buyer:100"],
    "traceId": "trace-001"
  }
}
```

字段规则：

| 字段 | 必填 | 规则 |
| --- | --- | --- |
| `taskCode` | 是 | 必须已注册且启用。当前最小实现内置 `purchase-order-export`，承接 ISSUE-003 样板与 ISSUE-007 gate。 |
| `format` | 否 | 默认 `XLSX`；如 registry 声明格式集合，则必须在支持范围内。 |
| `queryParams` | 否 | 业务筛选条件对象；导出服务仅透传，不解释业务含义；序列化后不得超过 `maxQueryParamBytes`（默认 65536 bytes）。 |
| `callerContext` | 否 | 调用方上下文对象，用于审计与后续 Provider 透传；缺失不得触发导出服务自身认证失败。 |

## 2. 响应

成功创建后返回 HTTP `202`：

```json
{
  "taskId": "task_20260515191200000_ab12cd34ef56ab78",
  "status": "PENDING"
}
```

要求：

- `taskId` 全局唯一，由导出服务生成。
- 任务写入后状态为 `PENDING`。
- 创建路径不执行 provider 查询、不生成文件、不上传 OSS。
- 正常内存/数据库写入条件下应在 1 秒内返回。

## 3. taskCode 校验与错误

| 场景 | HTTP | 错误码 | 是否落任务 |
| --- | --- | --- | --- |
| `taskCode` 缺失或空字符串 | 400 | `INVALID_TASK_CODE` | 否 |
| `taskCode` 未注册 | 400 | `TASK_NOT_REGISTERED` | 否 |
| `taskCode` 已注册但禁用 | 409 | `TASK_DISABLED` | 否 |
| `queryParams` 不是对象 | 400 | `INVALID_QUERY_PARAMS` | 否 |
| `callerContext` 不是对象 | 400 | `INVALID_CALLER_CONTEXT` | 否 |
| `queryParams` 超过长度限制 | 400 | `QUERY_PARAMS_TOO_LARGE` | 否 |
| `format` 不支持 | 400 | `UNSUPPORTED_FORMAT` | 否 |

## 4. 认证边界与审计

导出服务不要求自身认证头、登录态、用户 token 或 session。调用方必须在自身边界完成认证与业务权限判断后再调用本接口。

创建接口会写入 `CREATE` 审计摘要：

| 审计字段 | 来源 |
| --- | --- |
| `taskId` | 导出服务生成 |
| `taskCode` | 请求体 |
| `callerService` | `callerContext.callerService`，缺失为 `unknown` |
| `operationSource` | `callerContext.operationSource`，缺失为 `unknown` |
| `operatorId` | `callerContext.operatorId`，缺失为 `unknown` |
| `tenantId` | `callerContext.tenantId`，缺失为 `unknown` |
| `traceId` | `callerContext.traceId`，缺失为 `unknown` |

`roles`、`tenantId`、`dataScopes` 仅作为调用方已认证上下文保存/透传，不作为导出服务内置权限判定依据。权限不足类场景（AC-009 / AC-E006）由调用方或 Provider 判定；创建接口自身仅确保可审计，不扩展为认证中心。

## 5. 验收映射

| AC | 覆盖 |
| --- | --- |
| AC-001 | 已注册启用 `taskCode` 创建成功，返回唯一 `taskId`，状态 `PENDING`，1 秒内返回。 |
| AC-E002 | 未注册 `taskCode` 返回 `TASK_NOT_REGISTERED`，不落无效任务。 |
| AC-E003 | 禁用 `taskCode` 返回 `TASK_DISABLED`，不落无效任务。 |
| AC-E006 / AC-009 | 导出服务不做自身认证；接收并审计调用方上下文，权限不足由调用方/Provider 判定。 |
| AC-E009 | `queryParams` 超过长度限制返回 400，且不落任务。 |
