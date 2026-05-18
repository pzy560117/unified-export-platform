# TASK-20260511-001 Issue Commit Recovery

## 背景

发现 Dev 子 Agent 完成 ISSUE-001..016 后只写入 handoff 与测试结果，未按 GitHub Issue 形成对应 git commit。为避免 ISSUE-017 继续混入，已暂停 `product-dev-team-autopilot`，并在修复分支补齐可追溯提交。

## 分支

- Branch: `repair/TASK-20260511-001-issue-commits`
- Base: `e15911a Initial project artifacts for unified export platform`

## Commit 映射

| Issue | Commit | 说明 |
|---|---:|---|
| ISSUE-001 / #1 | `80dedfd` | provider contract 与错误映射文档/测试 |
| ISSUE-002 / #2 | `46af14e` | 认证边界与 callerContext 文档/测试 |
| ISSUE-003 / #3 | `3ad3f89` | 采购订单样板与 fixtures/contract test |
| ISSUE-004 / #4 | `dd57e01`, `5869fc6` | 创建接口契约与测试 |
| ISSUE-005 / #5 | `8554fa1`, `36a2555` | 详情接口契约与测试 |
| ISSUE-006 / #6 | `191fae2`, `fca07ea` | 历史分页契约与测试 |
| ISSUE-007 / #7 | `745504a` | registry/config 测试 |
| ISSUE-008 / #8 | `32fefd7`, `20f534a` | 日志审计契约与测试 |
| ISSUE-009 / #9 | `87b4faf`, `9862314` | scheduler lock 契约与测试 |
| ISSUE-010 / #10 | `970200c`, `892e81c` | 子系统并发契约与测试 |
| ISSUE-011 / #11 | `91f0476`, `321385e` | provider execution 契约与测试 |
| ISSUE-012 / #12 | `5edefcb` | 分片 ZIP 测试 |
| ISSUE-013 / #13 | `57b03f6` | 失败可追溯测试 |
| ISSUE-014 / #14 | `ce4f847`, `94d061a` | 下载契约、签名 URL 与测试 |
| ISSUE-015 / #15 | `16483f8` | 空提交记录：有效期/审计行为覆盖在 ISSUE-014 下载测试与共享实现中 |
| ISSUE-016 / #16 | `a155fcf`, `bd8cff6` | 清理 job 契约与测试 |
| ISSUE-017 / #17 | `f5194ea` | OSS/export storage config 模块 |
| ISSUE-004..017 | `92d2f5c` | 共享 `src/export/task-service.js` 最终实现骨架 |
| shared docs | `770e7b8` | README、contract index、PRD traceability 更新 |

## 重要说明

`src/export/task-service.js` 是 ISSUE-004..017 连续累积修改后的最终文件。原工作区没有逐 Issue 的历史 patch，因此不能安全还原成完全逐 Issue 的实现 commit。为避免伪造不可验证历史，已将该共享实现作为 `ISSUE-004-017` backbone commit，并把每个 Issue 的契约/测试/配置补成独立 commit。

## 验证

已通过：

```bash
node tests/contracts/provider-contract-v1.test.js
node tests/contracts/auth-boundary-and-caller-context-v1.test.js
node tests/contracts/purchase-order-sample-v1.test.js
for f in tests/api/*.test.js; do node "$f"; done
node -c src/export/task-service.js
node -c src/export/export-storage-config.js
git diff --check
git status --short --branch
```

结果：全部测试通过，工作区 clean。

## 后续门禁加固建议

1. Dev handoff 必须包含 commit hash；没有 commit hash 不得标记 `devIssueXXX=passed`。
2. 每个 Dev Issue 完成时必须 commit，message 包含 `TASK-... ISSUE-...` 和 `Refs #N`。
3. Orchestrator 处理 handoff 时检查 `git status --short` 和 handoff commit hash。
4. 共享实现允许 backbone commit，但必须显式声明覆盖的 Issue 范围。
