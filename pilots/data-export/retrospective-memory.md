# Retrospective Memory: 数据导出

- task-id: TASK-20260510-001
- change-id: add-data-export-mvp

## Decision

- task-id: TASK-20260510-001
- 决策：数据导出 MVP 采用同步导出，超过 5000 行返回“请缩小筛选范围”的明确错误。
- 证据：prd.md#PRD-005，release-gate.md。

## Lesson

- 导出需求必须在开发前固定字段映射、权限规则、数据量上限和操作日志，否则 QA 无法形成稳定断言。
- 证据：traceability.md，qa/test-cases.md。

## Failed Case

- DEFECT-001：无权限导出错误提示不明确。
- 原因：Dev 自测覆盖了拒绝导出，但没有验证错误提示是否可理解。
- 预防：权限类失败必须检查错误提示、是否生成文件、是否写失败日志。

## Reusable Rule

- 导出类需求检查九要素：导出对象、筛选条件、字段映射、权限规则、导出格式、数据量边界、脱敏规则、操作日志、MVP / 非 MVP 范围。
- 每个导出 Issue 必须至少绑定一个 AC 和一个 TC。
