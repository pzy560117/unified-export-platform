# Dev Report: ISSUE-003 Export API

- task-id: TASK-20260510-001
- change-id: add-data-export-mvp
- 关联 Issue: ISSUE-003
- 关联 AC: AC-001, AC-005, AC-006
- 关联 TC: TC-001, TC-005, TC-006

## 理解的业务目标

导出 API 必须按当前筛选条件生成 Excel，超过 5000 行时给明确错误，并记录操作日志。

## 拟修改模块

- order-export-api
- export-row-limit-check
- export-audit-log

## 实现策略

先复用订单列表 query builder，再执行权限过滤、行数检查、字段映射和日志写入。

## 自测清单

- 当前筛选条件只导出匹配订单。
- 5001 行返回超限错误。
- 成功和失败均写日志。

## 风险

同步导出大数据量可能超时，MVP 通过 5000 行上限控制。

## 交给 QA 的关注点

重点验证 TC-001、TC-005、TC-006。
