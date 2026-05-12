# 数据导出试点闭环

## IDs

- task-id: TASK-20260510-001
- change-id: add-data-export-mvp
- milestone: M1-data-export-mvp

## 目标

用“订单列表按筛选条件导出 Excel”跑通完整链路：飞书需求 -> task-id/change-id -> PRD -> Milestone/Issue -> Dev -> QA -> Release Gate -> Memory。

## 链路

1. Orchestrator 创建 TASK 和 change-id。
2. PM 生成 PRD、验收标准、Milestone、Issue、Traceability。
3. Dev 只处理单个 Issue，输出 Dev handoff 和 self-test。
4. QA 生成测试计划、测试用例、缺陷、回归报告。
5. Orchestrator 做 Release Gate、交付总结和 Memory 复盘。

## 当前样例结论

样例闭环已完成：PM 产物、Dev handoff、QA 缺陷与回归、Release Gate、Memory 均已生成，可作为飞书主控演示用例。
