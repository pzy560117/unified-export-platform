# Dev Report: ISSUE-001 Export Permission

- task-id: TASK-20260510-001
- change-id: add-data-export-mvp
- 关联 Issue: ISSUE-001
- 关联 AC: AC-002, AC-004
- 关联 TC: TC-002, TC-004

## 理解的业务目标

导出权限必须与订单列表查询权限一致，禁止无权限或跨数据范围导出。

## 拟修改模块

- export-permission-policy
- order-list-query permission adapter

## 实现策略

复用订单列表查询权限，并在导出前执行同一数据范围过滤。

## 自测清单

- 有权限用户可导出允许范围订单。
- 无权限用户被拒绝。
- 跨数据范围订单不会进入导出结果。

## 风险

错误提示需要 QA 验证是否清晰。

## 交给 QA 的关注点

重点验证 TC-002 和 TC-004。
