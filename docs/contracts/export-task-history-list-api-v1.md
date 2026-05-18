# TASK-API-003：导出任务历史分页接口 v1

- Task ID: TASK-20260511-001
- Issue: ISSUE-006 / GitHub #6
- Status: implemented for M2 minimum path
- Scope: `GET /api/export/tasks` 历史任务分页与可见性过滤。
- Non-goal: 不引入 PRD 外筛选条件；不建设导出服务自身认证、角色编码、组织/数据范围权限中心。

## 1. 接口

`GET /api/export/tasks?page=1&pageSize=20`

分页参数：

| 参数 | 类型 | 默认 | 约束 |
| --- | --- | --- | --- |
| `page` | integer | `1` | `1..1000000` |
| `pageSize` | integer | `20` | `1..100` |

除分页外，本 Issue 不新增 `taskCode`、`status`、时间范围等筛选条件；若后续测试文档需要新增筛选，必须按 AC-004 回填产品真相源或标记为假设。

## 2. 响应

```json
{
  "items": [
    {
      "taskId": "task_20260515040000000_xxx",
      "taskCode": "purchase-order-export",
      "format": "XLSX",
      "status": "EXECUTING",
      "totalCount": 100,
      "processedCount": 40,
      "progressPercent": 40,
      "errorMessage": null,
      "createdAt": "2026-05-15T04:00:00.000Z",
      "updatedAt": "2026-05-15T04:00:00.000Z"
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "hasMore": false
}
```

空结果返回 `200`，`items: []`、`total: 0`、`hasMore: false`。

## 3. 可见性边界

依据 `AUTH-001`，导出服务不做自身登录态认证，也不根据内置 `roles`、`tenantId`、`dataScopes` 解释管理员权限。

本实现采用基于调用方已传入上下文的最小任务范围过滤：

1. 普通上下文：`callerContext.operatorId` 与任务创建时保存的 `callerContext.operatorId` 相同，才可见。
2. 全局/管理员上下文：调用方在自身边界完成授权后，显式传入 `callerContext.listVisibility: "ALL"` 或 `callerContext.taskVisibility: "ALL"`，列表可见全局任务。
3. 缺失 `callerContext` 或缺失可匹配 `operatorId` 且未显式声明 `ALL` 时，不返回任何任务。

> 假设标记：`listVisibility` / `taskVisibility` 是测试层和服务间调用用于表达“调用方已授权全局可见”的最小上下文字段，不是 PRD 新增筛选条件，也不是导出服务内置角色模型。若产品后续锁定管理员上下文字段，应回填 AUTH/PRD 真相源。

## 4. 错误码

| 场景 | HTTP | errorCode |
| --- | --- | --- |
| `page` 非法 | 400 | `INVALID_PAGE` |
| `pageSize` 非法 | 400 | `INVALID_PAGESIZE` |
| 路由不存在 | 404 | `NOT_FOUND` |

## 5. 验收映射

| 验收项 | 映射 |
| --- | --- |
| AC-004 | 支持 `GET /api/export/tasks` 分页；普通用户只看本人任务；显式全局上下文可看全部；空结果返回空页。 |
| AC-009 / AC-E006 | 继承 `AUTH-001` 边界：导出服务不做自身认证；列表可见性基于调用方上下文，不泄露不可见任务。 |
