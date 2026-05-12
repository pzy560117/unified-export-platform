# Issue 001: Export Permission

- issue-id: ISSUE-001
- task-id: TASK-20260510-001
- change-id: add-data-export-mvp
- milestone: M1-data-export-mvp
- 关联 PRD 段落: PRD-004
- 关联 AC: AC-002, AC-004
- 关联 TC: TC-002, TC-004

## 目标

导出权限与订单列表查询权限一致，禁止越权导出。

## 输入

- 当前登录用户、订单筛选条件、订单数据范围。

## 输出

- 导出权限判定结果。
- 无权限时明确错误信息。

## 验收

- 无权限用户导出失败。
- 有权限用户只能导出允许范围内订单。
- 安全测试覆盖越权场景。

## Dev 交付要求

- 给出权限检查入口、复用订单列表查询权限的方式和自测清单。

## QA 关注点

- 无权限、跨数据范围、敏感字段导出三类场景。
