# PRD Gate 检查：统一导出平台

- Task ID: TASK-20260511-001
- Feature ID: FEAT-EXPORT-PLATFORM-001
- 检查时间: 2026-05-11
- 输入依据:
  - runtime/tasks/TASK-20260511-001/input/extracted/product/prd-lite.md
  - runtime/tasks/TASK-20260511-001/input/extracted/product/acceptance-criteria.md
  - runtime/tasks/TASK-20260511-001/input/extracted/product/difficulty-research.md
  - runtime/tasks/TASK-20260511-001/input/extracted/product/page-inventory.md
  - runtime/tasks/TASK-20260511-001/input/extracted/product/requirement-interface-matrix.md
  - runtime/tasks/TASK-20260511-001/input/extracted/product/state-matrix.yaml
- Gate 规则: gates/prd-gate.md

## Gate 结论

PRD Gate：通过（基于 2026-05-12 人工确认）。

理由：目标、范围、需求、接口能力、验收标准、状态矩阵总体完整；此前合同/环境类未决项已由人工确认给出处理原则：provider contract、性能边界由执行团队自动补充；导出服务不做自身认证；采购订单样板字段已给出；OSS 使用阿里云 OSS 且配置外置；数据库相关测试使用自备测试数据并跳过真实数据库查询。

## 必过条件检查

### 1. 目标、用户角色、场景、边界清楚

结论：基本通过。

证据：
- 目标：统一采购、销售、物流、仓储等子系统导出入口；同步下载改异步任务；平台统一负责权限、调度、下载保护、审计、清理和结果校验。
- 角色：业务用户/业务系统、管理员、子系统开发者、平台/运维。
- 边界：一期以后端平台能力为准；不做新前端页面、审批流、全量子系统接入；不把子系统实现类打包进平台进程。

注意：样板模块确认为“采购订单导出”，已确认核心字段包含订单编号、供应商、采购商、订单价格、货物、签订日期等；其余表头、查询条件、敏感字段、稳定游标字段由执行团队按样板自动补充。

### 2. 数据对象、权限规则、状态和异常流清楚

结论：通过（认证边界已调整为调用方负责）。

已明确：
- 数据对象/能力：export task、registry/config、provider contract、scheduler、file/download、audit/task log、cleanup job。
- 权限/认证边界：导出服务作为微服务不做自身认证；调用者为其他服务模块，认证由调用方/其他服务自行提供。导出服务仅接收调用方传入的必要上下文/审计字段，下载有效期仍由文件状态与 OSS 签名策略控制。
- 状态：PENDING / EXECUTING / COMPLETED / FAILED / EXPIRED / CANCELED 以及 default、empty、processing、error、permission_denied、disabled、expired、canceled、long_content 等验证态。
- 异常：任务未注册、禁用、子系统查询失败、OSS 上传失败、权限不足、文件过期、重复抢锁、参数过长、超大导出。

已确认/处理：
- 认证：导出服务不需要自身认证，认证由调用方/其他服务自行提供。
- OSS：使用阿里云 OSS，bucket/path、签名 URL、文件保留期、清理策略等全部外置到配置文件。
- provider contract、超大导出阈值/策略、cancel_requested 可见性由执行团队在后续 Issue/技术方案中自动补充并固化。
- 数据库相关测试使用自备测试数据，跳过真实数据库查询。

### 3. 每个需求项有验收标准

结论：通过。

证据：FR-001 到 FR-013 均有 AC-001 到 AC-013 映射；异常场景 AC-E001 到 AC-E010 覆盖主失败流。

### 4. 未决问题明确标记，不伪装成已确认

结论：通过。

证据：GAP-001 到 GAP-008 已列出；provider_gap、renderer_failure、cancel_requested、CONTRACT-001 等分析标签/内部状态未直接作为对外状态写死。

## 阻塞项

P0-blocking before Dev：
1. CONTRACT-001：provider contract 细节需锁定，包括请求/响应字段、错误映射、metadata -> count -> query -> render 调用约束、超时/重试、版本兼容策略。
2. AUTH-001：统一认证上下文、角色编码、组织/数据范围字段需确认。
3. SAMPLE-001：采购订单样板模块字段、表头、查询条件、敏感字段、稳定游标字段和压测数据需落地。

P1-blocking before Release：
4. OPS-001：OSS 签名 URL、保留期、清理策略和流式下载策略需由运维确认。
5. PERF-001：10 万/100001 等边界下吞吐、分片、拒绝策略和压测基线需确认。

## 下一阶段建议

可以进入 Issue 修订、GitHub Issue 同步和 Dev 前置处理。Issue 需吸收本次人工确认：移除导出服务自身认证实现依赖，补充 provider contract/OSS/性能/样板默认方案，并在测试中使用自备测试数据跳过真实数据库查询。


## 人工确认记录

详见 requirements/TASK-20260511-001/human-confirmation-20260512.md。
