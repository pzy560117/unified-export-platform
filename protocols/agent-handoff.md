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

【Git 追溯】
Dev 必填：branch、commit hash、commit message、GitHub Issue URL/编号；无代码变更也必须说明 no-op commit 或无变更原因。

【门禁结论】
通过 / 不通过 / 需要人工确认

【下一步建议】
进入下一阶段 / 返回修复 / 等待确认
```

## Dev Handoff Git 硬规则

- Dev 每次只能处理一个明确 Issue。
- Dev 完成 Issue 后必须在当前仓库提交对应 commit，commit message 必须包含 `TASK-... ISSUE-...`，commit body 必须包含 `Refs #N` 或对应 GitHub Issue URL。
- Dev handoff 必须写入 commit hash；没有 commit hash 的 handoff 视为不通过。
- 若实现跨多个 Issue 的共享骨架，允许单独 backbone commit，但必须在 commit message/body 和 handoff 中列明覆盖的 Issue 范围，并为每个 Issue 保留独立契约/测试/配置 commit 或明确 no-op commit。
- Orchestrator 处理 Dev handoff 时必须验证 commit hash 存在于 `git log`，且不得在缺失 commit hash 时把 `devIssueXXX` 标记为 `passed`。
