# Dev Codebase Map: 数据导出

- task-id: TASK-20260510-001
- change-id: add-data-export-mvp

## 拟修改模块

- order-list-query：复用当前筛选条件。
- order-export-service：生成 Excel。
- export-permission-policy：复用订单列表权限。
- export-audit-log：记录导出操作日志。

## 不修改模块

- 登录认证。
- 跨租户数据权限模型。
- 异步任务队列。

## 风险

- 权限复用不一致会导致越权导出。
- 字段映射变更会影响 QA 断言。
