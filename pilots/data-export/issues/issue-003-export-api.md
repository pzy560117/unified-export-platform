# Issue 003: Export API

- issue-id: ISSUE-003
- task-id: TASK-20260510-001
- change-id: add-data-export-mvp
- milestone: M1-data-export-mvp
- 关联 PRD 段落: PRD-002, PRD-005
- 关联 AC: AC-001, AC-005, AC-006
- 关联 TC: TC-001, TC-005, TC-006

## 目标

实现按当前筛选条件导出 Excel 的 API 或服务入口。

## 输入

- 订单列表筛选条件、字段映射、权限判定结果。

## 输出

- Excel 文件或超限错误。
- 操作日志。

## 验收

- 当前筛选条件生效。
- 超过数据量上限返回明确错误。
- API 测试和回归测试通过。

## Dev 交付要求

- 输出 API 契约、数据量上限处理、日志写入和自测清单。

## QA 关注点

- 当前筛选条件、超限错误、操作日志、成功文件格式。
