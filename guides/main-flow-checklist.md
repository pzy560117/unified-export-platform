# 主流程闭环检查清单

| 阶段 | 输入 | 负责 Agent | 输出文件 | Gate | 进入下一阶段条件 | 失败处理 |
| --- | --- | --- | --- | --- | --- | --- |
| Feishu | 原始需求 | Orchestrator | demand-notes.md, task-id, change-id | Human Gate | task-id=TASK-20260510-001 和 change-id=add-data-export-mvp 已建立 | 缺目标/约束时等待人工确认 |
| PM | demand-notes.md | PM | prd.md, acceptance-criteria.md, milestones.md, issues/*.md, traceability.md | PRD Gate | PRD/AC/Issue/Traceability 完整 | 退回需求澄清 |
| Dev | 单个 Issue | Dev | dev/*-dev-report.md, self-test.md | Issue Gate | 每个 Issue 有 Dev handoff 和自测结果 | 退回 PM 补 Issue 或进入阻塞 |
| QA | PRD/Issue/AC/Dev self-test | QA | qa/test-plan.md, qa/test-cases.md, qa-report.md, defects.md, regression-report.md | QA Gate | defect 已回归，QA report 建议 Release | 生成 defect issue 并回到 Dev |
| Release | QA report, regression | Orchestrator | release-gate.md, delivery-summary.md | Release Gate | 发布结论明确且未关闭缺陷为 0 | 进入 Human Gate 或回到修复 |
| Memory | release-gate, QA defects | Orchestrator | retrospective-memory.md | Memory Gate | Decision/Lesson/Failed Case/Reusable Rule 已沉淀 | 缺证据则不写 Memory |
