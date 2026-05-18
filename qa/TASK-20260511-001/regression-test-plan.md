# 回归测试计划：统一导出平台

- Task ID: TASK-20260511-001
- Feature ID: FEAT-EXPORT-PLATFORM-001
- GitHub Issue: https://github.com/pzy560117/unified-export-platform/issues/20
- Scope: ISSUE-004 到 ISSUE-019 已交付能力的 QA 回归收口。
- Principle: 回归结论必须来自 QA 独立执行的命令/证据；不得以 Dev handoff 或 Dev self-test 替代。

## 1. 回归目标

1. 验证 FR-001 到 FR-013、AC-001 到 AC-013、AC-E001 到 AC-E010 与状态矩阵一致。
2. 覆盖边界数据、权限、并发、失败、下载、清理、取消/重试、多格式渲染。
3. 在发布前识别必须进入 ISSUE-021 的环境/性能风险。

## 2. 回归环境与约束

| Item | Plan |
| --- | --- |
| Runtime | Node.js built-in test runner (`node --test`) |
| Data | 仓库内 fixtures / in-memory repository；涉及真实 DB 查询按人工确认使用自备测试数据或跳过真实查询。 |
| Auth | 导出服务不做自身认证；权限类测试使用模拟调用方上下文与可见性规则。 |
| OSS | 使用配置/签名 URL/stream 语义的可测试替身；真实阿里云 OSS 连通性进入 release gate 或运维验收。 |
| Frontend | PRD 明确一期无新前端页面；无浏览器 E2E 范围。 |

## 3. 回归套件

| Suite | Priority | Files / Assets | Command | Pass Criteria |
| --- | --- | --- | --- | --- |
| Contract smoke | P0 | `tests/contracts/provider-contract-v1.test.js`, `tests/contracts/auth-boundary-and-caller-context-v1.test.js`, `tests/contracts/purchase-order-sample-v1.test.js` | `node --test tests/contracts/*.test.js` | 所有契约测试通过，provider/auth/sample 口径不漂移。 |
| Task lifecycle APIs | P0 | `tests/api/export-task-create.test.js`, `export-task-detail.test.js`, `export-task-history-list.test.js` | `node --test tests/api/export-task-create.test.js tests/api/export-task-detail.test.js tests/api/export-task-history-list.test.js` | 创建、详情、历史、权限/空/禁用/长参数通过。 |
| Scheduler and execution | P0 | `export-scheduler-lock.test.js`, `export-subsystem-concurrency.test.js`, `export-provider-execution.test.js`, `export-chunk-zip.test.js` | `node --test tests/api/export-scheduler-lock.test.js tests/api/export-subsystem-concurrency.test.js tests/api/export-provider-execution.test.js tests/api/export-chunk-zip.test.js` | 抢锁、并发、游标分页、分片/ZIP/空表头边界通过。 |
| Download and retention | P0/P1 | `export-task-download.test.js`, `export-cleanup-job.test.js` | `node --test tests/api/export-task-download.test.js tests/api/export-cleanup-job.test.js` | 签名 URL/stream/403/410/清理 default-empty-error 通过。 |
| Logs and failures | P0 | `export-task-log-audit.test.js`, `export-failure-traceability.test.js` | `node --test tests/api/export-task-log-audit.test.js tests/api/export-failure-traceability.test.js` | 创建、执行、失败、下载、取消、重试日志可追溯；provider/OSS failure 有原因。 |
| Cancel/retry and multi-format | P1 | `export-cancel-retry-state-machine.test.js`, `export-task-cancel-retry.test.js`, `export-renderer-routing.test.js` | `node --test tests/api/export-cancel-retry-state-machine.test.js tests/api/export-task-cancel-retry.test.js tests/api/export-renderer-routing.test.js` | 合法/非法状态流转、多格式路由与 renderer failure 通过。 |
| Full regression | P0 | All API + contract tests | `node --test tests/api/*.test.js tests/contracts/*.test.js` | 18/18 tests pass, 0 fail。 |
| Static hygiene | P0 | Source + tests | `node --check src/export/task-service.js && for f in tests/api/*.test.js tests/contracts/*.test.js; do node --check "$f"; done`; `git diff --check` | JS parse check 通过；diff whitespace check 通过。 |

## 4. 场景设计

| Scenario Group | Test Points | Expected Result |
| --- | --- | --- |
| 边界数据 | 0、1、20000、20001、100000、100001 行；参数过长 | 0 行仅表头；20000 单文件阈值；超过阈值分片/ZIP；100001 拒绝或严格控制；过长返回 400。 |
| 权限/可见性 | 无创建/查看/下载权限；普通用户历史；管理员全局；调用方上下文缺失 | 403 不泄露数据并审计；普通用户仅本人；管理员全局；缺失上下文安全审计为 unknown。 |
| 并发/抢锁 | 多实例抢同一任务；同子系统并发达到上限 | 只有一个实例抢锁成功；超过并发上限任务不执行或等待。 |
| 失败追踪 | provider query failure、OSS upload failure、renderer failure、cleanup failure | 状态/返回码符合契约；errorMessage 与 task/audit log 可追溯。 |
| 下载 | COMPLETED 未过期、未完成、过期、无权限、stream fallback | 未过期返回 signed URL/stream；未完成不可下载；过期 410；无权限 403；记录下载日志。 |
| 清理 | 有过期文件、无过期文件、清理失败 | 标记 EXPIRED 或删除对象；空清理正常结束；失败记录日志。 |
| 取消/重试 | PENDING/FAILED 合法；EXECUTING cancel_requested；COMPLETED 等非法 | 合法流转成功并审计；EXECUTING 内部收口不暴露正式状态；非法状态返回错误。 |
| 多格式 | XLSX/CSV、Word、PDF、CUSTOM | 主路径走 count/query；Word/PDF/CUSTOM 走 metadata/render 并可追踪。 |

## 5. Release Gate 前补充建议

- 在集成环境连接真实 MySQL 与阿里云 OSS，复验 scheduler lock、签名 URL、stream 下载、cleanup delete 权限。
- 用采购订单样板补充 100000+ 行压测报告，记录耗时、内存、分片数量、ZIP 大小、失败恢复。
- 若无法完成真实环境验证，应在 ISSUE-021 中形成风险接受与回滚条件。
