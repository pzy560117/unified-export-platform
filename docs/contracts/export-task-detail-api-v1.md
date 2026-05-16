# TASK-API-002：导出任务详情/进度查询接口 v1

- Task ID: TASK-20260511-001
- Issue: ISSUE-005 / GitHub #5
- Status: implemented for M2 task-detail path
- Endpoint: `GET /api/export/tasks/{taskId}`
- Scope: 查询单个导出任务的状态、总数、已处理数、进度和错误信息。
- Non-goal: 不处理下载文件；不实现历史分页；不实现调度执行、取消/重试状态流转；不建设导出服务自身认证或权限中心。

## 1. 请求

```http
GET /api/export/tasks/task_20260515191200000_ab12cd34ef56ab78
```

导出服务不要求自身认证头、登录态、用户 token 或 session。调用方可按 ISSUE-002 约定传入可选 `callerContext`，用于调用链审计/外部访问策略判断；导出服务不得内置解释 `roles` / `tenantId` / `dataScopes`。

## 2. 响应

成功返回 HTTP `200`：

```json
{
  "taskId": "task_20260515191200000_ab12cd34ef56ab78",
  "status": "EXECUTING",
  "totalCount": 100,
  "processedCount": 35,
  "progressPercent": 35,
  "errorMessage": null
}
```

字段规则：

| 字段 | 说明 |
| --- | --- |
| `taskId` | 导出任务 ID。 |
| `status` | 当前任务状态，如 `PENDING` / `EXECUTING` / `FAILED` / `COMPLETED` / `CANCELED`。`cancel_requested` 仅为后续执行内部收口标记，不作为正式对外状态值。 |
| `totalCount` | 总记录数；创建后/计数前可为 `null`。 |
| `processedCount` | 已处理记录数；创建后默认为 `0`。 |
| `progressPercent` | 进度百分比，范围 `0..100`。 |
| `errorMessage` | 失败/取消等可追溯原因；无错误时为 `null`。 |

## 3. 错误

| 场景 | HTTP | 错误码 | 是否返回任务详情 |
| --- | --- | --- | --- |
| `taskId` 缺失或空字符串 | 400 | `INVALID_TASK_ID` | 否 |
| 任务不存在 | 404 | `TASK_NOT_FOUND` | 否 |
| 外部调用方/Provider 策略拒绝查看 | 403 | `TASK_ACCESS_DENIED` | 否 |

## 4. 认证边界

- 导出服务不做自身认证，不要求 auth header/session/token。
- `roles`、`tenantId`、`dataScopes` 仅作为调用方已认证上下文保存/透传，不作为导出服务内置权限判断依据。
- 权限不足类场景（AC-009 / AC-E006）由调用方服务或 Provider/外部策略判断；当前最小实现提供 `accessPolicy` 注入点用于模拟外部拒绝并返回 403，避免在导出服务内建设权限中心。

## 5. 验收映射

| AC | 覆盖 |
| --- | --- |
| AC-002 | `GET /api/export/tasks/{taskId}` 返回 `status`、`totalCount`、`processedCount`、`progressPercent`、`errorMessage`。 |
| AC-E002 | 任务不存在返回 `TASK_NOT_FOUND` / 404，不泄露任务详情。 |
| AC-E004 | 失败任务返回 `FAILED` 与 `errorMessage`，为子系统查询失败最终可追溯提供详情入口。 |
| AC-009 / AC-E006 | 导出服务不做自身认证；外部策略拒绝时返回 403 且不泄露任务详情。 |
| AC-012 | 查询接口可返回正式 `CANCELED` 状态；不对外暴露内部 `cancel_requested`。 |
