# QA Test Cases

- task-id: TASK-20260510-001
- change-id: add-data-export-mvp

| TC | AC | Issue | 步骤 | 期望 | 类型 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| TC-001 | AC-001 | ISSUE-003 | 按状态=已支付筛选后导出 | Excel 只包含已支付订单 | API/E2E | 通过 |
| TC-002 | AC-002 | ISSUE-001 | 无权限用户点击导出 | 拒绝导出并提示权限不足 | Permission | DEFECT-001 后通过 |
| TC-003 | AC-003 | ISSUE-002 | 导出样例订单 | 字段名和顺序符合映射表 | API | 通过 |
| TC-004 | AC-004 | ISSUE-001/002 | 导出含手机号订单 | 手机号脱敏 | Security | 通过 |
| TC-005 | AC-005 | ISSUE-003 | 模拟 5001 行导出 | 返回缩小筛选范围错误 | Boundary | 通过 |
| TC-006 | AC-006 | ISSUE-003 | 成功和失败各导出一次 | 均写操作日志 | Audit | 通过 |
