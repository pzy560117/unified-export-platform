# Agent Handoff 协议

每个 Agent 输出必须固定包含：

```text
【角色】
Orchestrator / PM / Dev / QA

【任务编号】
TASK-xxx

【输入依据】
引用的 PRD / Issue / Test Case / Memory / Gate

【处理结果】
完成了什么

【产物路径】
文件路径 / PR / 测试报告

【门禁结论】
通过 / 不通过 / 需要人工确认

【下一步建议】
进入下一阶段 / 返回修复 / 等待确认
```
