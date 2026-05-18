# TASK-20260511-001 Git Gate Hardening

## 背景

发现 Dev 完成 Issue 后没有强制按 GitHub Issue commit，导致 handoff 已通过但 Git 历史不可追溯。

## 已加固规则

- `protocols/agent-handoff.md`：新增 Dev Handoff Git 硬规则。
- `gates/issue-gate.md`：新增开发后 Git 追溯门禁。

## 新门禁要求

1. Dev 每次只能处理一个明确 Issue。
2. Dev handoff 必须包含 branch、commit hash、commit message、GitHub Issue URL/编号。
3. commit message 必须包含 `TASK-... ISSUE-...`。
4. commit body 必须包含 `Refs #N` 或对应 GitHub Issue URL。
5. Orchestrator 必须验证 commit hash 存在于 `git log`。
6. 缺 commit hash、commit 不存在或未关联 Issue 时，不得标记 `devIssueXXX=passed`。

## 当前 ISSUE-017 追溯

- Branch: `repair/TASK-20260511-001-issue-commits`
- Commit: `f5194ea`
- Message: `TASK-20260511-001 ISSUE-017: extract export storage configuration`
- Body: `Refs #17`

## Cron 指令同步

已将 `product-dev-team-autopilot` payload 增加 Git 追溯门禁：处理 Dev handoff 时必须验证 commit hash，否则进入 `retryable_failed`/`waiting_human`，不能通过 Dev Gate。
