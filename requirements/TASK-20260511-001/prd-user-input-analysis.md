# PRD 待用户补充项深度分析

- Task ID: TASK-20260511-001
- Feature ID: FEAT-EXPORT-PLATFORM-001
- 分析时间: 2026-05-12
- 输入依据:
  - requirements/TASK-20260511-001/prd-gate-check.md
  - runtime/tasks/TASK-20260511-001/input/extracted/product/prd-lite.md
  - runtime/tasks/TASK-20260511-001/input/extracted/product/acceptance-criteria.md
  - runtime/tasks/TASK-20260511-001/input/extracted/product/requirement-interface-matrix.md
  - runtime/tasks/TASK-20260511-001/input/extracted/product/state-matrix.yaml
  - planning/issues/TASK-20260511-001/issue-split.md
  - planning/milestones/TASK-20260511-001/milestone-split.md

## 结论

当前 PRD 主干已具备：目标、范围、角色、主流程、状态、异常、验收标准、里程碑和 Issue 草案。但仍不能进入 Dev，因为有 3 类 P0 开发前必须由用户/业务/架构方补充确认：

1. provider contract 接入合同：平台与子系统怎么调、怎么失败、怎么兼容。
2. 认证与权限上下文：用户、角色、组织、数据范围字段从哪里来、如何透传、如何审计。
3. 采购订单样板模块：字段、表头、查询条件、敏感字段、游标字段、压测数据。

另外有 2 类 P1/P0 发布前需要确认：OSS 下载/过期/清理策略，以及超大导出性能与拒绝策略。

## P0：开发前必须补充

### 1. CONTRACT-001：provider contract 接入合同

为什么阻塞：
- FR-008 要求子系统通过 HTTP/Feign provider contract 接入，平台无需改核心代码即可执行导出。
- AC-008 已锁定 metadata -> count -> query -> render 顺序，但错误映射、provider_gap、renderer_failure 是否对外暴露仍待确认。
- ISSUE-001 依赖子系统负责人确认，否则 ISSUE-007、ISSUE-011、ISSUE-019 都只能靠假设实现。

需要用户补充/确认：
- provider 接口清单：metadata、count、query、render 是否都是必选接口？不同格式是否可选？
- 请求字段：taskCode、exportFormat、queryParams、page/cursor、operator、tenant/org/dataScope、traceId/requestId 等字段命名和类型。
- 响应字段：totalCount、records、nextCursor、hasMore、file/stream/renderResult、errorCode、errorMessage 等字段命名和类型。
- 错误码映射：子系统超时、查询失败、无权限、参数非法、模板缺失、渲染失败分别映射到平台什么错误。
- 超时/重试策略：count/query/render 分别超时多久，哪些错误可重试，最大重试次数。
- 版本兼容：contract version 放 header 还是 body；新增字段是否向后兼容；子系统未升级时平台如何处理。
- 对外状态边界：provider_gap、renderer_failure、cancel_requested 是否只用于日志/测试标签，是否出现在 API 返回。

最小可回答格式：
- 「metadata/count/query 必选，render 仅 Word/PDF/CUSTOM 必选；错误码统一映射为 XXX；provider_gap/renderer_failure 不对外，只写日志；contractVersion 放请求头。」

### 2. AUTH-001：统一认证上下文、角色编码和数据范围字段

为什么阻塞：
- FR-009、AC-009 要求创建和下载前做权限校验，普通用户历史仅本人，管理员可看全局。
- PRD 只说明需要统一认证上下文、角色编码、组织/数据范围字段，未定义具体字段来源和编码。
- ISSUE-002 是 ISSUE-004/005/006/008/015 的前置依赖。

需要用户补充/确认：
- 登录身份字段：userId、username、tenantId、employeeNo 等哪个是主键。
- 角色编码：管理员角色的准确 code；普通业务用户、子系统管理员、运维角色是否区分。
- 组织/数据范围字段：orgId、deptId、companyId、dataScope、region 等字段有哪些，格式是什么。
- 来源与透传：由网关 header 传入，还是平台从认证服务查询；转发给子系统时透传哪些 header/body 字段。
- 权限模型：创建导出、查看详情、查看历史、下载、注册启停、取消/重试分别需要什么权限点。
- 越权响应：是否统一 403；任务不存在和无权限是否都返回 404/403，避免泄露任务存在性。
- 审计字段：必须记录 operator、ip、org、action、taskId、result、reason 中哪些字段。

最小可回答格式：
- 「用户身份从网关 header X-User-Id 获取；管理员角色为 EXPORT_ADMIN；数据范围字段为 X-Org-Ids；无权限统一 403 并记录 operator/org/action/result。」

### 3. SAMPLE-001：采购订单样板模块字段、表头、查询条件、敏感字段、游标字段和压测数据

为什么阻塞：
- PRD 选了采购订单导出作为样板模块，但没有落地字段和数据集。
- 没有样板模块，provider contract、游标分页、脱敏校验、分片 ZIP、性能压测都缺少可验证入口。
- ISSUE-003 是 ISSUE-011/012/020 的关键依赖。

需要用户补充/确认：
- 查询条件：采购订单导出支持哪些筛选项，例如订单号、供应商、日期范围、状态、组织、创建人等。
- 导出字段与顺序：每一列表头、字段 key、字段类型、格式化规则。
- 敏感字段清单：哪些字段必须脱敏/剔除，例如手机号、身份证、银行卡、价格字段、供应商敏感信息等。
- 数据权限规则：采购订单按什么维度过滤，用户可见本人/本组织/指定数据范围？
- 游标字段：稳定排序和分页字段，例如 orderId + updatedAt，是否允许 offset 分页。
- 空数据行为：仅表头文件的表头来自 metadata 还是固定配置。
- 压测数据：0/1/20000/20001/100000/100001 这几组数据由谁提供，是否可造数。

最小可回答格式：
- 「采购订单样板字段用附件/表格确认；游标用 order_id 升序；敏感字段为 supplier_phone、contact_id_no；压测数据允许测试环境造数。」

## P0/P1：发布前必须补充，建议现在同步确认

### 4. OPS-001：OSS 签名 URL、保留期、清理策略和流式下载策略

为什么重要：
- PRD 默认文件 15 天、历史 30 天，但 OSS bucket/path、签名有效期、清理权限未确认。
- ISSUE-017 是 M4 下载保护和清理的前置依赖。

需要补充：
- OSS bucket、路径规则、是否按租户/子系统隔离。
- 签名 URL 有效期，例如 5 分钟/10 分钟/30 分钟。
- 文件保留期是否固定 15 天，历史保留是否固定 30 天。
- 清理策略是删除 OSS 对象，还是仅标记过期后异步删除。
- stream 下载触发条件：文件过大、内网环境、OSS 不可用、权限限制等。
- 运维账号/权限和清理失败告警。

### 5. PERF-001：超大导出阈值、拒绝策略和性能基线

为什么重要：
- AC-E010 写的是「按配置拒绝或进入更严格控制流」，这是产品决策空缺。
- 单文件 20000 行已明确，但总量 100000/100001 的处理策略未完全锁定。

需要补充：
- 单任务最大总行数：100000 是否上限？100001 是拒绝还是进入特殊审批/降级队列？
- 单子系统并发数默认值与可配置范围。
- 每批 query size、流式写入 buffer、ZIP 分片数量上限。
- 任务最长执行时间，超时后失败还是继续。
- 子系统查询 QPS/吞吐基线和压测验收指标。

## P1：可后置但建议补充清楚

### 6. Word/PDF/CUSTOM 模板边界

需要补充：
- 哪些格式一期必须可用，哪些只是合同预留。
- Word/PDF 模板由子系统维护还是平台 registry 配置。
- 渲染失败是否进入 FAILED，是否允许重试。

### 7. 取消/重试产品细节

需要补充：
- EXECUTING 任务用户点击取消后，前端/API 返回什么文案和状态。
- FAILED 重试是新 taskId，还是原 taskId 状态回到 PENDING。
- COMPLETED 是否允许“重新导出”为新任务。

### 8. 历史查询筛选维度

需要补充：
- 历史列表除分页外是否支持 taskCode、状态、创建时间、导出格式、子系统等筛选。
- 如果测试文档需要筛选项，必须回填 PRD，否则只能作为测试假设。

## 建议给用户的确认顺序

1. 先确认 CONTRACT-001、AUTH-001、SAMPLE-001。这 3 项确认后，Issue 才能从 drafted_not_ready_for_dev 转 ready。
2. 同步拉运维确认 OPS-001，避免 M4 下载和清理返工。
3. 在样板模块压测前确认 PERF-001，尤其是 100001 行以上到底拒绝还是特殊控制流。

## 可直接发给业务/用户的补充问题

1. 采购订单样板导出：请提供查询条件、导出字段/表头顺序、敏感字段、稳定分页字段，以及是否允许测试环境造 0/1/20000/20001/100000/100001 数据。
2. 认证权限：请确认用户身份、管理员角色 code、组织/数据范围字段来源，以及创建/查询/下载/注册/取消重试各自权限点。
3. Provider 合同：请确认 metadata/count/query/render 的请求响应字段、错误码映射、超时重试、版本号位置，以及 provider_gap/renderer_failure/cancel_requested 是否不对外暴露。
4. OSS/下载：请确认 bucket/path、签名 URL 有效期、文件/历史保留期、清理方式、stream 下载触发条件。
5. 超大导出：请确认超过 100000 或 100001 行时是拒绝、排队、审批，还是进入更严格控制流。

## 门禁建议

- 当前 PRD Gate 维持 needs_human_confirmation。
- CONTRACT-001/AUTH-001/SAMPLE-001 未确认前，不建议同步 GitHub Issue，不建议派 Dev。
- 三个 P0 补充项确认后，可更新 PRD Gate 为 conditional_pass 或 pass，并推进 Issue Gate。
