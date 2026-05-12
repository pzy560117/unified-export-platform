# Dev Report: ISSUE-002 Field Mapping

- task-id: TASK-20260510-001
- change-id: add-data-export-mvp
- 关联 Issue: ISSUE-002
- 关联 AC: AC-003, AC-004
- 关联 TC: TC-003, TC-004

## 理解的业务目标

Excel 字段名、顺序、格式和脱敏规则必须固定，避免业务对账时字段漂移。

## 拟修改模块

- export-field-mapping
- export-mask-policy

## 实现策略

建立字段映射表：订单号、下单时间、客户姓名、手机号脱敏、订单金额、订单状态。

## 自测清单

- 字段顺序与映射表一致。
- 手机号显示为前三后四，中间星号。
- 空字段输出为空字符串。

## 风险

字段新增需要 PM 先更新 PRD 和 AC。

## 交给 QA 的关注点

重点验证 TC-003 和 TC-004。
