# TASK-LOG-001：任务日志与审计日志基础结构 v1

- Task ID: TASK-20260511-001
- Issue: ISSUE-008
- GitHub Issue: https://github.com/pzy560117/unified-export-platform/issues/8
- 关联验收: AC-010 / FR-010
- 依赖边界: AUTH-001（导出服务不做自身认证，仅记录调用方上下文摘要）

## 1. 目标

建立导出任务全链路追踪的最小日志基础结构，使创建、执行、失败、下载、取消、重试都能按 `taskId` 追溯关键操作人、时间和失败原因。

本契约只锁定日志结构与最小服务能力，不实现 BI 报表、外部日志平台接入、下载/取消/重试完整业务接口。

## 2. 日志类型

| 日志 | 用途 | 最小查询能力 |
| --- | --- | --- |
| audit log | 操作审计摘要，面向安全/合规追踪 | 内部追加与读取全部条目 |
| task log | 任务生命周期明细，面向任务排障 | 按 `taskId` 查询 |

## 3. 生命周期动作

`action` 必须为以下值之一：

| action | 说明 |
| --- | --- |
| `CREATE` | 任务创建并进入 `PENDING` |
| `EXECUTE` | 调度/worker 开始或继续执行 |
| `FAIL` | 执行失败，必须尽量记录安全失败原因 |
| `DOWNLOAD` | 下载或签名 URL 发放动作 |
| `CANCEL` | 取消动作或取消请求收口 |
| `RETRY` | 失败/可重试任务重新入队 |

## 4. task log 字段

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `taskId` | string | 是 | 导出任务 ID |
| `taskCode` | string | 是 | 导出任务编码 |
| `action` | enum | 是 | 生命周期动作 |
| `status` | string | 是 | 记录事件发生时任务状态或目标状态 |
| `message` | string/null | 否 | 安全可读说明 |
| `errorMessage` | string/null | 否 | 失败原因摘要；不得包含凭据 |
| `callerService` | string | 是 | 调用方服务；缺失记为 `unknown` |
| `operationSource` | string | 是 | 操作入口；缺失记为 `unknown` |
| `operatorId` | string | 是 | 操作人或系统账号；缺失记为 `unknown` |
| `tenantId` | string | 是 | 租户/组织摘要；缺失记为 `unknown` |
| `traceId` | string | 是 | 链路 ID；缺失记为 `unknown` |
| `createdAt` | ISO datetime | 是 | 日志产生时间 |
| `details` | object | 是 | 安全附加信息，默认 `{}` |

## 5. audit log 字段

审计日志沿用 `auth-boundary-and-caller-context-v1.md` 中的来源摘要字段，并扩展到 `EXECUTE` / `FAIL` / `DOWNLOAD` / `CANCEL` / `RETRY`。为兼容 ISSUE-004 创建任务既有验收，`CREATE` 审计保持原摘要字段；非创建事件可携带 `status` 和 `errorMessage`。

## 6. 脱敏约定

日志不得记录密钥、token、cookie、私钥或完整敏感凭据。`details` 中 key 命中以下模式时，值必须替换为 `[REDACTED]`：

- `token`
- `secret`
- `password`
- `cookie`
- `credential`
- `privateKey`
- `authorization`

嵌套对象和数组同样适用。

## 7. 最小接口/服务能力

### 服务方法

- `recordTaskEvent(taskId, event)`：为已存在任务追加 task log 与 audit log。
- `listTaskLogs(taskId, options)`：按 `taskId` 查询 task log，并复用现有外部 `accessPolicy` 决策。

### HTTP 读取入口

`GET /api/export/tasks/{taskId}/logs`

成功响应：

```json
{
  "items": [
    {
      "taskId": "task_test_ISSUE_008_001",
      "taskCode": "purchase-order-export",
      "action": "FAIL",
      "status": "FAILED",
      "message": null,
      "errorMessage": "provider query failed after retries",
      "callerService": "purchase-service",
      "operationSource": "purchase-order-list",
      "operatorId": "u-10001",
      "tenantId": "tenant-a",
      "traceId": "trace-issue-008-fail",
      "createdAt": "2026-05-15T21:00:00.000Z",
      "details": {}
    }
  ]
}
```

本 Issue 不新增外部写日志 HTTP API；后续下载、取消、重试、scheduler/worker Issue 应调用服务内部 `recordTaskEvent`。

## 8. 验收映射

| 验收点 | 证据 |
| --- | --- |
| 创建可追溯 | `createTask` 自动写入 `CREATE` audit/task log |
| 执行/失败/下载/取消/重试可追溯 | `recordTaskEvent` 支持 `EXECUTE` / `FAIL` / `DOWNLOAD` / `CANCEL` / `RETRY` |
| 失败原因 | `errorMessage` 写入 task log；非空时写入 audit log |
| 关键操作人和时间 | callerContext 摘要 + `createdAt` |
| 不记录敏感凭据 | `details` 基于 key 递归脱敏 |

## 9. 后续承接

- ISSUE-013：失败状态流转需在最终失败时调用 `recordTaskEvent(... action: FAIL ...)`。
- ISSUE-014/015：下载接口需在签名 URL 或 stream 分支调用 `DOWNLOAD` 日志。
- ISSUE-018：取消/重试 API 需调用 `CANCEL` / `RETRY` 日志。
- ISSUE-009/011：scheduler/worker 执行阶段需调用 `EXECUTE` 日志。
