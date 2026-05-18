# Issue Gate

## 开发前

- Issue 有唯一编号、业务目标、验收标准、输入输出、非目标。
- Dev 只能领取单个 Issue。

## 开发后

- 有代码变更摘要、自测命令、结果和风险。
- Dev handoff 必须包含 branch、commit hash、commit message、GitHub Issue URL/编号。
- commit message 必须包含 `TASK-... ISSUE-...`；commit body 必须包含 `Refs #N` 或对应 GitHub Issue URL。
- Orchestrator 必须用 `git log --format` / `git rev-parse --verify` 验证 handoff 中的 commit hash 存在。
- 若 handoff 缺 commit hash、commit 不存在、commit 未关联对应 Issue，Issue Gate 判定为不通过；不得标记 `devIssueXXX=passed`，应置为 `retryable_failed` 或 `waiting_human`。
- 可交 QA 或明确阻塞。
