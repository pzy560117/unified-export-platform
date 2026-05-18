# Release Checklist：统一导出平台

- Task ID: TASK-20260511-001
- Issue: ISSUE-021 发布前风险接受与 Release Gate 检查
- Project: 龙钢aicoding项目
- Scope: 统一导出平台 MVP/一期能力闭环；不包含生产部署。
- Gate Date: 2026-05-17

## 1. 前置 Gate

| Gate | Status | Evidence |
| --- | --- | --- |
| Task Binding | PASS | `runtime/tasks/TASK-20260511-001/task-state.json` |
| PRD Gate | PASS with human confirmation | `requirements/TASK-20260511-001/prd-gate-check.md`; `human-confirmation-20260512.md` |
| Milestone Gate | PASS / drafted | `planning/milestones/TASK-20260511-001/milestone-split.md` |
| Issue Gate | PASS | `planning/issues/TASK-20260511-001/issue-split.md`; `github-issues.json` |
| Dev Gate | PASS | `dev-ISSUE-001-handoff.md` .. `dev-ISSUE-019-handoff.md`; commits linked to GitHub Issues #1-#19 |
| QA Gate | PASS with release risks | `qa-ISSUE-020-handoff.md`; `qa-verification-matrix.md`; `regression-test-plan.md`; `qa-defects.md` |

## 2. 功能范围核对

| Area | Included | Evidence |
| --- | --- | --- |
| Provider contract / error mapping | Yes | `docs/contracts/provider-contract-v1.md`; contract tests |
| Auth boundary / caller context | Yes | `docs/contracts/auth-boundary-and-caller-context-v1.md`; API tests |
| Purchase order sample | Yes | `tests/contracts/purchase-order-sample-v1.test.js`; fixtures |
| Task create/detail/history | Yes | `tests/api/export-task-create.test.js`; `export-task-detail.test.js`; `export-task-history-list.test.js` |
| Registry/config | Yes | `tests/api/export-registry-config.test.js` |
| Scheduler lock / concurrency | Yes | `tests/api/export-scheduler-lock.test.js`; `export-subsystem-concurrency.test.js` |
| Provider execution / chunk ZIP | Yes | `tests/api/export-provider-execution.test.js`; `export-chunk-zip.test.js` |
| Failure traceability / audit | Yes | `tests/api/export-failure-traceability.test.js`; `export-task-log-audit.test.js` |
| Download / expiry / cleanup | Yes | `tests/api/export-task-download.test.js`; `export-cleanup-job.test.js` |
| Cancel / retry | Yes | `tests/api/export-cancel-retry-state-machine.test.js`; `export-task-cancel-retry.test.js` |
| Word/PDF/CUSTOM routing | Yes | `tests/api/export-renderer-routing.test.js` |
| QA matrix regression | Yes | `tests/api/export-qa-issue-020-matrix.test.js` |

## 3. 发布前必须确认项

| Item | Required Before Production | Current Decision |
| --- | --- | --- |
| 真实 MySQL 连接与事务锁验证 | Yes | 转风险接受 R-001；未在本地 gate 伪造通过。 |
| 阿里云 OSS bucket/path/签名 URL/清理权限验证 | Yes | 转风险接受 R-001；配置口径已外置，真实连通性待环境验证。 |
| 多实例 scheduler lock 验证 | Yes | 转风险接受 R-001；当前为内存态/契约测试。 |
| 100000+ 真实数据压测 | Yes | 转风险接受 R-002；当前为策略/边界单测。 |
| 回滚路径 | Yes | 已写入 `rollback-plan.md`。 |
| 监控与告警 | Yes | 已写入 `monitoring-plan.md`。 |
| 缺陷状态 | Yes | `qa-defects.md` 未发现 blocker/defect，仅记录 release 风险。 |

## 4. Go / No-Go 结论

- Release Gate 结论：`passed_with_risk_acceptance_required`。
- 允许进入：部署前 dry-run / staging 集成验证 / 人工风险接受。
- 不允许直接生产部署，除非 R-001/R-002 已补证或由负责人签署风险接受。
