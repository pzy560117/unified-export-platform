# CONTRACT-001：Provider Contract v1 与错误映射

- Task ID: TASK-20260511-001
- Issue: ISSUE-001 / GitHub #1
- Contract ID: CONTRACT-001
- Status: locked for M1
- Version: `export-provider.v1`
- Scope: 子系统通过 HTTP/Feign 接入统一导出平台的最小稳定契约。
- Non-goal: 不实现具体业务子系统导出逻辑；不规定子系统内部数据库、权限或模板实现。

## 1. 适用边界

平台负责导出任务、调度、文件写入/下载、审计和错误归一。子系统 Provider 负责：

- 按调用方上下文执行数据范围控制。
- 返回字段元数据、总数、游标分页数据。
- 对敏感字段进行脱敏或剔除。
- 在 Word/PDF/CUSTOM 场景中执行自定义渲染。

导出服务不做自身认证；调用方认证由上游服务负责，平台仅透传必要上下文与审计字段。

## 2. 版本与兼容策略

| 项 | 规则 |
| --- | --- |
| 契约版本 | 所有请求必须带 `contractVersion="export-provider.v1"`，HTTP Header 同步带 `X-Export-Contract-Version: export-provider.v1`。 |
| 向后兼容 | v1 内允许响应新增可选字段；不得删除/重命名必填字段，不得改变字段语义。 |
| 破坏性变更 | 必须升级为 `export-provider.v2`，平台 registry 按 taskCode/providerVersion 显式选择。 |
| 未知字段 | 双方必须忽略未知字段，并不得因未知字段失败。 |
| 时区与时间 | 时间统一使用 ISO-8601 带时区字符串；业务日期可使用 `YYYY-MM-DD`。 |

## 3. 调用顺序锁定

Excel/CSV/ZIP 主路径必须按以下顺序调用：

1. `metadata`：锁定字段、格式、游标能力和分页上限。
2. `count`：获取符合筛选条件的数据总量；如果子系统不支持精确总数，可返回 `countMode=UNAVAILABLE`。
3. `query`：按游标分页拉取数据，直到 `hasMore=false`。

Word/PDF/CUSTOM 渲染路径必须按以下顺序调用：

1. `metadata`：确认格式能力与渲染能力。
2. `render`：子系统生成渲染产物或返回渲染错误。

`render` 不参与 Excel/CSV 主路径；`query` 不参与 Word/PDF/CUSTOM 直渲染路径，除非后续 v2 明确扩展。

## 4. 通用请求字段

所有 Provider API 请求体包含以下通用字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `requestId` | string | 是 | 平台生成的单次 provider 调用 ID，用于幂等与追踪。 |
| `taskId` | string | 是 | 导出任务 ID。 |
| `taskCode` | string | 是 | 注册的导出任务编码。 |
| `contractVersion` | string | 是 | 固定为 `export-provider.v1`。 |
| `format` | string | 是 | `XLSX` / `CSV` / `WORD` / `PDF` / `CUSTOM`。 |
| `queryParams` | object | 是 | 业务筛选条件；平台仅透传，不解释业务含义。 |
| `callerContext` | object | 否 | 调用方上下文，供子系统做权限/数据范围与审计。 |
| `trace` | object | 否 | 链路追踪字段，如 `traceId`、`spanId`。 |

`callerContext` 建议字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `callerService` | string | 否 | 调用方服务名。 |
| `operatorId` | string | 否 | 操作人 ID。 |
| `operatorName` | string | 否 | 操作人展示名。 |
| `tenantId` | string | 否 | 租户或组织标识。 |
| `roles` | string[] | 否 | 调用方已认证角色，仅供子系统参考。 |
| `dataScopes` | string[] | 否 | 调用方已解析的数据范围，仅供子系统参考。 |

## 5. API 定义

### 5.1 metadata

`POST /export-provider/v1/metadata`

响应字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `taskCode` | string | 是 | 任务编码。 |
| `schemaVersion` | string | 是 | 子系统字段 schema 版本。 |
| `supportedFormats` | string[] | 是 | 支持格式。 |
| `fields` | Field[] | 是 | 导出字段，顺序即表头顺序。 |
| `cursor` | object | 是 | 游标能力说明。 |
| `limits` | object | 是 | Provider 侧限制。 |
| `render` | object | 否 | Word/PDF/CUSTOM 渲染能力。 |

`Field`：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `fieldKey` | string | 是 | 稳定字段键。 |
| `header` | string | 是 | 导出表头。 |
| `type` | string | 是 | `STRING` / `NUMBER` / `DECIMAL` / `DATE` / `DATETIME` / `BOOLEAN`。 |
| `required` | boolean | 是 | 是否主路径必含。 |
| `sensitive` | boolean | 是 | 是否敏感字段。 |
| `masking` | string | 否 | 脱敏规则说明，如 `PHONE_MASK`、`NONE`。 |
| `example` | string | 否 | 示例值。 |

`cursor` 至少包含：`type`（`STABLE_FIELD` / `OPAQUE_TOKEN`）、`fieldKey`（当 `STABLE_FIELD` 时必填）、`pageSizeMax`。

### 5.2 count

`POST /export-provider/v1/count`

响应字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `countMode` | string | 是 | `EXACT` / `ESTIMATED` / `UNAVAILABLE`。 |
| `totalCount` | integer | 条件必填 | `EXACT` 或 `ESTIMATED` 时必填，非负。 |
| `snapshotToken` | string | 否 | 查询快照标识；如返回，后续 `query` 必须带回。 |

### 5.3 query

`POST /export-provider/v1/query`

请求在通用字段基础上增加：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `pageSize` | integer | 是 | 本页大小，不得超过 metadata.cursor.pageSizeMax。 |
| `cursorToken` | string | 否 | 首页为空；后续使用上页响应的 `nextCursorToken`。 |
| `snapshotToken` | string | 否 | 来自 count 响应。 |

响应字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `rows` | object[] | 是 | 本页数据；字段键必须来自 metadata.fields。 |
| `hasMore` | boolean | 是 | 是否还有下一页。 |
| `nextCursorToken` | string | 条件必填 | `hasMore=true` 时必填。 |
| `processedCount` | integer | 否 | Provider 已处理数量，可用于进度。 |

### 5.4 render

`POST /export-provider/v1/render`

仅用于 `WORD` / `PDF` / `CUSTOM`。请求在通用字段基础上增加：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `templateCode` | string | 否 | 子系统模板编码。 |
| `renderOptions` | object | 否 | 渲染参数。 |

响应字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `contentType` | string | 是 | MIME 类型。 |
| `fileName` | string | 是 | 建议文件名。 |
| `contentBase64` | string | 条件必填 | 小文件可直接返回。 |
| `temporaryUrl` | string | 条件必填 | 大文件可返回临时下载地址。 |
| `checksum` | string | 否 | 内容校验值。 |

`contentBase64` 与 `temporaryUrl` 至少返回一个。

## 6. 错误映射锁定

Provider 失败统一使用响应体：

```json
{
  "errorCode": "PROVIDER_QUERY_FAILED",
  "message": "safe message for audit and task error",
  "retryable": true,
  "details": {}
}
```

| Provider errorCode | HTTP | 平台标准错误 | 平台任务处理 | 是否重试 |
| --- | --- | --- | --- | --- |
| `INVALID_REQUEST` | 400 | `PROVIDER_INVALID_REQUEST` | 任务失败，记录参数错误 | 否 |
| `UNAUTHORIZED_CONTEXT` | 403 | `PROVIDER_PERMISSION_DENIED` | 创建/执行失败并审计 | 否 |
| `TASK_DISABLED` | 409 | `TASK_DISABLED` | 不创建无效任务或执行失败 | 否 |
| `SCHEMA_MISMATCH` | 409 | `PROVIDER_SCHEMA_MISMATCH` | 任务失败，提示契约不兼容 | 否 |
| `DATA_TOO_LARGE` | 413 | `PROVIDER_DATA_TOO_LARGE` | 进入超大导出控制或失败 | 否 |
| `QUERY_TIMEOUT` | 504 | `PROVIDER_QUERY_TIMEOUT` | 按重试策略处理，最终失败可追溯 | 是 |
| `PROVIDER_UNAVAILABLE` | 503 | `PROVIDER_UNAVAILABLE` | 按重试策略处理，最终失败可追溯 | 是 |
| `QUERY_FAILED` | 500 | `PROVIDER_QUERY_FAILED` | 按重试策略处理，最终失败可追溯 | 取 `retryable` |
| `RENDER_UNSUPPORTED` | 422 | `PROVIDER_RENDER_UNSUPPORTED` | 不暴露 `provider_gap`，任务失败 | 否 |
| `RENDER_FAILED` | 500 | `PROVIDER_RENDER_FAILED` | 不暴露 `renderer_failure`，任务失败 | 取 `retryable` |
| unknown / malformed | 500 | `PROVIDER_UNKNOWN_ERROR` | 任务失败，记录原始追踪摘要 | 否 |

`provider_gap`、`renderer_failure` 仅作为测试/分析标签，不作为 Provider errorCode、平台对外错误码或任务状态暴露。`cancel_requested` 仅作为平台内部执行中取消收口标记，不作为正式对外状态。

## 7. 超时与重试

| API | 单次超时 | 最大尝试次数 | 重试退避 | 说明 |
| --- | --- | --- | --- | --- |
| metadata | 3s | 2 | 200ms, 500ms | 只重试网络错误、5xx、超时。 |
| count | 5s | 2 | 500ms, 1000ms | 只重试网络错误、5xx、超时。 |
| query | 10s | 3 | 500ms, 1000ms, 2000ms | 游标分页按页重试；不得跳页。 |
| render | 30s | 2 | 1000ms, 3000ms | CUSTOM 大文件建议返回 temporaryUrl。 |

重试必须使用相同 `requestId`、`taskId`、`cursorToken` 与 `snapshotToken`，确保 Provider 可做幂等判断。超过最大尝试次数后，平台将任务置为 `FAILED` 并记录标准错误码和安全错误消息。

## 8. 最小采购订单样例

```json
{
  "taskCode": "purchase-order-export",
  "schemaVersion": "purchase-order.v1",
  "supportedFormats": ["XLSX", "CSV"],
  "fields": [
    {"fieldKey":"orderNo","header":"订单编号","type":"STRING","required":true,"sensitive":false,"masking":"NONE"},
    {"fieldKey":"supplierName","header":"供应商","type":"STRING","required":true,"sensitive":false,"masking":"NONE"},
    {"fieldKey":"buyerName","header":"采购商","type":"STRING","required":true,"sensitive":false,"masking":"NONE"},
    {"fieldKey":"orderAmount","header":"订单价格","type":"DECIMAL","required":true,"sensitive":false,"masking":"NONE"},
    {"fieldKey":"goodsName","header":"货物","type":"STRING","required":true,"sensitive":false,"masking":"NONE"},
    {"fieldKey":"signedDate","header":"签订日期","type":"DATE","required":true,"sensitive":false,"masking":"NONE"}
  ],
  "cursor": {"type":"STABLE_FIELD","fieldKey":"orderNo","pageSizeMax":1000},
  "limits": {"maxQueryParamBytes":65536,"maxRowsPerRequest":1000}
}
```

## 9. GAP 关闭结论

| Gap | 结论 |
| --- | --- |
| GAP-006 | 已关闭：`metadata -> count -> query` 和 `metadata -> render` 顺序已在本契约锁定。 |
| GAP-007 | 已关闭：错误映射已锁定；`provider_gap` / `renderer_failure` / `cancel_requested` 仅作内部测试/分析标签，不对外暴露为正式状态或错误码。 |
