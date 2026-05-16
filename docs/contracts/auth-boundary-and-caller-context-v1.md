# AUTH-001：导出微服务认证边界与调用方上下文 v1

- Task ID: TASK-20260511-001
- Issue: ISSUE-002 / GitHub #2
- Contract ID: AUTH-001
- Status: locked for M1
- Version: `auth-boundary-and-caller-context.v1`
- Scope: 明确统一导出微服务的认证职责边界、调用方上下文透传和审计字段约定。
- Non-goal: 不建设导出服务自身认证、角色编码、组织/数据范围权限体系；不替代调用方或子系统的数据权限判断。

## 1. 结论

导出服务是被其他服务模块调用的微服务，不承担用户登录态认证、角色鉴权、组织权限或数据范围权限判定。

认证与业务权限由调用方/其他服务在调用导出服务前完成。导出服务只接收可选 `callerContext`，用于：

1. 任务、下载、取消、重试等操作的审计追踪。
2. 向 Provider 透传调用方已认证上下文，供子系统按自身规则做数据范围控制、字段脱敏和审计。
3. 辅助问题排查和链路追踪。

## 2. 职责边界

| 能力 | 导出服务职责 | 调用方/其他服务职责 | Provider/子系统职责 |
| --- | --- | --- | --- |
| 用户认证 | 不做；不要求导出服务自身 token/session | 在调用导出服务前完成 | 可按自身服务边界校验来源 |
| 角色编码 | 不定义、不解释、不内置角色表 | 自行维护并传入已解析上下文（可选） | 如需角色语义，由子系统自行解释 |
| 组织权限 | 不查询组织树，不做组织范围判断 | 自行判断或传入上下文（可选） | 按自身数据模型控制数据范围 |
| 数据范围权限 | 不解析 `dataScope`，不做服务内过滤 | 自行解析或传入上下文（可选） | 执行业务数据范围控制 |
| 任务注册/启停 | 校验 `taskCode` 是否注册且启用 | 选择合法 `taskCode` | 提供已接入的 Provider 能力 |
| 文件有效期/签名 | 校验文件状态、有效期、OSS 签名策略 | 在自身入口做下载权限判断 | 无 |
| 审计 | 记录导出操作与调用方上下文摘要 | 提供来源/操作者/业务来源等上下文 | 可记录 Provider 侧审计 |

> 边界说明：导出服务仍可做输入参数校验、任务状态校验、注册启停校验、文件有效期校验和 OSS 签名有效期校验；这些不是用户认证或业务权限中心能力。

## 3. `callerContext` 字段约定

`callerContext` 是可选对象。缺失时，导出服务不得因“未提供自身认证凭据”拒绝请求；审计字段按 `unknown` 或空值记录。

建议字段如下，所有字段均可选：

| 字段 | 类型 | 说明 | 导出服务处理方式 |
| --- | --- | --- | --- |
| `callerService` | string | 调用方服务名，如 `purchase-service` | 可写入审计日志；可透传 Provider |
| `operationSource` | string | 操作入口，如 `purchase-order-list`、`admin-console` | 可写入审计日志；可透传 Provider |
| `requesterType` | string | 请求来源类型，如 `USER` / `SYSTEM` / `JOB` | 可写入审计日志；不作为权限判断依据 |
| `operatorId` | string | 操作人 ID | 可写入审计日志；可透传 Provider |
| `operatorName` | string | 操作人展示名 | 可写入审计日志；可透传 Provider |
| `tenantId` | string | 租户或组织标识 | 可写入审计日志；可透传 Provider；不由导出服务解释权限语义 |
| `roles` | string[] | 调用方已认证角色 | 仅透传/审计摘要；不得作为导出服务内置鉴权依据 |
| `dataScopes` | string[] | 调用方已解析的数据范围 | 仅透传/审计摘要；不得作为导出服务内置鉴权依据 |
| `traceId` | string | 调用方链路 ID | 可写入审计日志和 Provider `trace` |

字段命名兼容 Provider Contract v1 的 `callerContext`，允许 v1 内新增可选字段。未知字段必须忽略或原样透传，不得导致请求失败。

## 4. 导出服务接口声明

所有导出服务 API 的认证声明统一为：

- 导出服务不要求自身认证头、登录态、用户 token 或 session。
- 调用方必须在自身服务边界完成认证与业务权限判断后再调用导出服务。
- 导出服务可接收可选 `callerContext` 用于审计和 Provider 透传。
- 导出服务不得根据内置 `role`、`org`、`dataScope` 规则拒绝创建、查询、下载、取消或重试请求。

### 4.1 创建导出任务示例

`POST /api/export/tasks`

```json
{
  "taskCode": "purchase-order-export",
  "format": "XLSX",
  "queryParams": {
    "signedDateStart": "2026-05-01",
    "signedDateEnd": "2026-05-31"
  },
  "callerContext": {
    "callerService": "purchase-service",
    "operationSource": "purchase-order-list",
    "requesterType": "USER",
    "operatorId": "u-10001",
    "operatorName": "Alice",
    "tenantId": "tenant-a",
    "roles": ["PURCHASE_EXPORTER"],
    "dataScopes": ["buyer:100", "supplier:allowed"]
  }
}
```

最小请求也合法：

```json
{
  "taskCode": "purchase-order-export",
  "format": "XLSX",
  "queryParams": {}
}
```

## 5. 审计记录约定

导出服务审计日志至少应能记录以下来源字段的安全摘要（字段可为空）：

| 审计字段 | 来源 | 说明 |
| --- | --- | --- |
| `taskId` | 导出服务生成 | 导出任务 ID |
| `taskCode` | 请求体 | 导出任务编码 |
| `action` | 导出服务 | `CREATE` / `DOWNLOAD` / `CANCEL` / `RETRY` / `EXECUTE` 等 |
| `callerService` | `callerContext.callerService` | 调用方服务 |
| `operationSource` | `callerContext.operationSource` | 操作入口 |
| `operatorId` | `callerContext.operatorId` | 操作人或系统账号 |
| `tenantId` | `callerContext.tenantId` | 租户/组织标识，仅作审计摘要 |
| `traceId` | `callerContext.traceId` 或链路追踪 | 链路追踪 ID |

审计日志不得记录密钥、token、cookie、私钥或完整敏感凭据。

## 6. 测试调整原则

FR/AC 中涉及权限的测试按以下原则调整：

1. 创建、查询、下载、取消、重试接口测试不验证导出服务自身认证中间件、登录态或 token。
2. 需要权限上下文的测试使用模拟 `callerContext`，验证字段可被审计和透传。
3. `roles`、`tenantId`、`dataScopes` 只能作为调用方已认证上下文示例；测试不得要求导出服务根据这些字段做内置权限判定。
4. 权限不足类场景如 AC-009 / AC-E006，应由调用方服务或 Provider 模拟返回 403/权限失败，或在导出服务测试中标记为“跳过自身认证校验，仅验证审计与错误记录”。
5. 下载保护测试聚焦文件状态、文件有效期和签名 URL 策略，不把它扩展为导出服务自身用户鉴权。

## 7. Provider 透传约定

当调用 Provider Contract v1 的 `metadata`、`count`、`query`、`render` 时，导出服务可将 `callerContext` 原样或安全摘要透传给 Provider。

Provider 负责按自身业务模型处理权限、数据范围和字段脱敏。导出服务不得在透传前强制要求 `roles`、`tenantId`、`dataScopes` 必填，也不得解析这些字段来替代 Provider 的业务数据权限判断。

## 8. 验收映射

| 验收点 | ISSUE-002 结论 |
| --- | --- |
| AUTH-001 | 已关闭：导出服务不承担自身认证职责 |
| FR/AC 权限测试 | 调整为模拟调用方上下文或跳过导出服务自身认证校验 |
| 审计字段 | 支持记录 `callerService`、`operationSource`、`operatorId`、`tenantId`、`traceId` 等可选字段 |
| 角色/组织/数据范围 | 不在导出服务内置编码、解释或判定 |
| 接口文档 | 声明认证由调用方/其他服务自行提供 |

## 9. 后续依赖

- ISSUE-004 创建任务实现需按本文接收可选 `callerContext`，且不得新增导出服务自身认证前置条件。
- ISSUE-006 历史任务可见性需明确“调用方侧过滤”或“基于调用方已传入上下文的任务范围过滤”，不能扩展为导出服务自身权限中心。
- ISSUE-008 审计日志基础结构需承接本文审计字段。
- ISSUE-015 下载有效期与审计需承接本文边界，下载授权由调用方负责，导出服务只处理文件状态/有效期/签名策略。
