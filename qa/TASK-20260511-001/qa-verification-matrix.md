# QA 验证矩阵：统一导出平台

- Task ID: TASK-20260511-001
- Feature ID: FEAT-EXPORT-PLATFORM-001
- GitHub Issue: https://github.com/pzy560117/unified-export-platform/issues/20
- QA Issue: ISSUE-020「补齐 QA 验证矩阵和回归测试计划」
- 验证日期: 2026-05-17
- QA 结论: 当前仓库内可执行 API/契约/静态检查均通过；本矩阵作为 QA Gate 的独立追溯入口，不以 Dev self-test 替代。

## 1. 验证命令与证据

| Command | Scope | Result | Evidence Path |
| --- | --- | --- | --- |
| `node --test tests/api/*.test.js tests/contracts/*.test.js` | API + contract + fixture executable tests | PASS：18 tests / 18 pass / 0 fail | terminal output recorded in `runtime/tasks/TASK-20260511-001/qa-ISSUE-020-handoff.md` |
| `git diff --check` | whitespace / patch hygiene | PASS：no output | terminal output recorded in handoff |
| `node --check src/export/task-service.js && for f in tests/api/*.test.js tests/contracts/*.test.js; do node --check "$f"; done` | JS syntax/static parse check | PASS：no output | terminal output recorded in handoff |

## 2. FR / AC / 状态矩阵追溯

| Requirement ID | Acceptance | State / Scenario Coverage | Test Asset | Layer | Command / Runner | Evidence Path | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FR-001 创建导出任务 | AC-001, AC-E002, AC-E003, AC-E009 | default=PENDING, disabled/unregistered, long_content, no service-auth required | `tests/api/export-task-create.test.js`; `docs/contracts/export-task-create-api-v1.md` | API + contract | `node --test tests/api/*.test.js tests/contracts/*.test.js` | handoff command output | PASS | 覆盖 1s 内返回、taskId、PENDING、未注册/禁用/参数过长、调用方上下文透传。 |
| FR-002 查询详情/进度 | AC-002, AC-E004, AC-E006, AC-012 | default, empty/404, processing, error, permission_denied, canceled | `tests/api/export-task-detail.test.js`; `docs/contracts/export-task-detail-api-v1.md` | API + contract | same | handoff command output | PASS | 覆盖 status/totalCount/processedCount/progressPercent/errorMessage。 |
| FR-003 下载文件 | AC-003, AC-010, AC-E006, AC-E007 | COMPLETED 未过期、stream 分支、disabled/not completed、expired、permission_denied | `tests/api/export-task-download.test.js`; `docs/contracts/export-task-download-api-v1.md` | API + contract | same | handoff command output | PASS | 覆盖签名 URL、流式下载、410/403、下载日志。 |
| FR-004 历史任务 | AC-004, AC-009 | default, empty, permission_denied；普通用户本人、管理员全局 | `tests/api/export-task-history-list.test.js`; `docs/contracts/export-task-history-list-api-v1.md` | API + contract | same | handoff command output | PASS | 测试不引入未确认筛选维度。 |
| FR-005 调度与并发 | AC-005, AC-E008 | scheduler empty/processing；DB 原子抢锁；per-subsystem limit | `tests/api/export-scheduler-lock.test.js`; `tests/api/export-subsystem-concurrency.test.js`; `docs/contracts/export-scheduler-lock-v1.md`; `docs/contracts/export-subsystem-concurrency-v1.md` | API/service | same | handoff command output | PASS | 覆盖重复抢锁仅一个实例成功，同子系统执行数不超配置。 |
| FR-006 大数据分片导出 | AC-006, AC-E001, AC-E010 | empty data header-only；1/20000/20001/100000/100001 boundary；ZIP packaging / reject control | `tests/api/export-chunk-zip.test.js`; `tests/api/export-provider-execution.test.js`; `docs/contracts/export-provider-execution-v1.md` | API/service | same | handoff command output | PASS | 覆盖默认 20000 阈值、分片、ZIP、空数据。 |
| FR-007 注册/启停/配置 | AC-007, AC-E003 | default, disabled, permission_denied, unique taskCode, config sync | `tests/api/export-registry-config.test.js` | API/service | same | handoff command output | PASS | 覆盖注册、查询、启停、配置一致性。 |
| FR-008 Provider contract 接入 | AC-008, AC-E004 | metadata -> count -> query；metadata -> render；error/timeout mapping；provider_gap internal only | `tests/contracts/provider-contract-v1.test.js`; `tests/api/export-provider-execution.test.js`; `docs/contracts/provider-contract-v1.md` | contract + service | same | handoff command output | PASS | 验证平台无需改核心代码即可按 contract 调用 provider。 |
| FR-009 脱敏/签名/调用方上下文审计 | AC-009, AC-E006 | permission_denied create/detail/history/download；caller context pass-through；signature expiry | `tests/contracts/auth-boundary-and-caller-context-v1.test.js`; `tests/api/export-task-create.test.js`; `tests/api/export-task-download.test.js`; `tests/contracts/purchase-order-sample-v1.test.js` | contract + API | same | handoff command output | PASS | 导出服务不做自身认证；权限测试以模拟调用方上下文实现。 |
| FR-010 日志/失败追踪 | AC-010, AC-E004, AC-E005 | create/execute/fail/download/cancel/retry audit and task log | `tests/api/export-task-log-audit.test.js`; `tests/api/export-failure-traceability.test.js` | API/service | same | handoff command output | PASS | 覆盖失败原因、OSS 上传失败、审计链路。 |
| FR-011 过期清理 | AC-011, AC-E007 | cleanup default/empty/error；expired mark/delete；download invalid result | `tests/api/export-cleanup-job.test.js`; `tests/api/export-task-download.test.js`; `docs/contracts/export-cleanup-job-v1.md` | job + API | same | handoff command output | PASS | 覆盖文件默认保留/过期配置外置语义、清理日志。 |
| FR-012 取消/重试 | AC-012 | PENDING/FAILED cancel or retry；EXECUTING cancel_requested internal closeout；illegal state error | `tests/api/export-cancel-retry-state-machine.test.js`; `tests/api/export-task-cancel-retry.test.js` | API/service | same | handoff command output | PASS | `cancel_requested` 不作为对外状态。 |
| FR-013 多格式扩展/自定义渲染 | AC-013, AC-008 | Word/PDF/CUSTOM renderer routing；renderer_failure traceable；provider_gap internal only | `tests/api/export-renderer-routing.test.js`; `tests/contracts/provider-contract-v1.test.js` | contract + service | same | handoff command output | PASS | 覆盖多格式路由到子系统自定义渲染。 |

## 3. 重点场景覆盖清单

| Category | Required Coverage | Covered By | Status | Notes |
| --- | --- | --- | --- | --- |
| 边界数据 | 0 / 1 / 20000 / 20001 / 100000 / 100001 | `tests/api/export-chunk-zip.test.js`; `tests/fixtures/purchase-order-sample-fixtures.js` | PASS | 0 行生成仅表头；20001+ 触发分片/ZIP；100001 进入更严格控制或拒绝策略。 |
| 权限 | 创建/详情/历史/下载权限不足返回 403 且审计 | task create/detail/history/download tests + auth contract test | PASS | 按人工确认，不验证导出服务自身认证。 |
| 并发 | 多实例 DB 抢锁与同子系统并发限制 | scheduler lock + subsystem concurrency tests | PASS | 覆盖重复抢锁仅一个成功、超限跳过/等待。 |
| 失败 | provider 查询失败、OSS 上传失败、渲染失败、清理失败 | failure traceability/provider/download/renderer/cleanup tests | PASS | 失败写入 `FAILED` / errorMessage / logs。 |
| 下载 | 签名 URL、stream、未完成不可下载、过期 410、无权 403 | download tests | PASS | 下载行为与审计均覆盖。 |
| 清理 | 过期文件删除/标记、空清理、清理失败日志 | cleanup job tests | PASS | P1 AC-011 已纳入回归。 |
| 取消/重试 | PENDING/FAILED 合法、EXECUTING 内部收口、非法状态 | cancel/retry tests | PASS | 对外状态保持 CANCELED/PENDING/FAILED 等正式状态。 |
| 多格式 | XLSX/CSV 主路径、Word/PDF/CUSTOM renderer routing | provider execution + renderer routing tests | PASS | 自定义渲染由子系统 provider contract 承接。 |
| 状态矩阵 | default/empty/processing/error/permission_denied/disabled/expired/canceled/long_content | API + job tests above | PASS | 与 `state-matrix.yaml` 对齐。 |

## 4. 缺陷 / 风险

- 未发现 blocker 级缺陷。
- 风险 R-001：当前验证为 Node 内存态服务/API/契约测试，未连接真实 MySQL、阿里云 OSS 或多进程部署环境；发布前应在 ISSUE-021/release gate 中补充集成环境证据或风险接受。
- 风险 R-002：性能边界覆盖为策略/单测级验证，未形成真实 10 万+ 数据压测报告；发布前建议补充样板模块压测证据。

## 5. QA Gate 建议

建议 `passed`：ISSUE-020 要求的独立 QA 验证矩阵、回归测试计划与可执行检查已完成；剩余 R-001/R-002 作为发布前风险进入 ISSUE-021，不阻塞 QA Gate 进入下一阶段。
