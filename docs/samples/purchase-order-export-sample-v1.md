# 采购订单导出样板 v1

- Task ID: TASK-20260511-001
- Issue: ISSUE-003 / GitHub #3
- Sample ID: SAMPLE-001
- Status: closed for M1
- Provider contract: `export-provider.v1`
- Task code: `purchase-order-export`
- Non-goal: 不全量接入采购、销售、物流、仓储等所有子系统；本样板仅作为第一个可验证接入模板。

## 1. 样板边界

采购订单样板由采购子系统 Provider 按 `docs/contracts/provider-contract-v1.md` 提供 `metadata -> count -> query` 能力。平台仅透传查询条件、调用方上下文与审计字段，不直接查询真实采购数据库。

数据库相关测试使用自备 fixture / generator 数据，并跳过真实数据库查询。

## 2. 查询条件

| 字段 | 类型 | 必填 | 说明 | 示例 |
| --- | --- | --- | --- | --- |
| `signedDateFrom` | date | 否 | 签订日期起始，闭区间，格式 `YYYY-MM-DD`。 | `2026-01-01` |
| `signedDateTo` | date | 否 | 签订日期结束，闭区间，格式 `YYYY-MM-DD`。 | `2026-03-31` |
| `supplierKeyword` | string | 否 | 供应商名称模糊匹配；建议最大 100 字符。 | `华东` |
| `buyerKeyword` | string | 否 | 采购商名称模糊匹配；建议最大 100 字符。 | `上海` |
| `goodsKeyword` | string | 否 | 货物名称模糊匹配；建议最大 100 字符。 | `钢材` |
| `orderStatus` | string[] | 否 | 订单状态集合。允许 `DRAFT` / `SIGNED` / `FULFILLING` / `CLOSED` / `CANCELED`。 | `["SIGNED","FULFILLING"]` |
| `minOrderAmount` | decimal | 否 | 订单价格下限，单位元。 | `1000.00` |
| `maxOrderAmount` | decimal | 否 | 订单价格上限，单位元。 | `500000.00` |
| `includeCanceled` | boolean | 否 | 是否包含已取消订单；默认 `false`。 | `false` |

约束：

- `signedDateFrom <= signedDateTo`。
- `minOrderAmount <= maxOrderAmount`。
- 字符串条件由调用方/子系统按业务规则清理；平台不解释业务含义。
- 查询参数体整体不得超过 provider contract 中 `maxQueryParamBytes=65536`。

## 3. 字段顺序、表头与敏感字段

`metadata.fields` 顺序即 Excel / CSV 表头顺序。

| 顺序 | fieldKey | 表头 | 类型 | 必含 | 敏感 | 脱敏规则 | 说明 |
| ---: | --- | --- | --- | --- | --- | --- | --- |
| 1 | `orderNo` | 订单编号 | STRING | 是 | 否 | `NONE` | 采购订单稳定业务编号。 |
| 2 | `supplierName` | 供应商 | STRING | 是 | 否 | `NONE` | 供应商展示名称。 |
| 3 | `buyerName` | 采购商 | STRING | 是 | 否 | `NONE` | 采购方展示名称。 |
| 4 | `orderAmount` | 订单价格 | DECIMAL | 是 | 否 | `NONE` | 含税订单金额，单位元，保留 2 位。 |
| 5 | `currency` | 币种 | STRING | 是 | 否 | `NONE` | 默认 `CNY`。 |
| 6 | `goodsName` | 货物 | STRING | 是 | 否 | `NONE` | 主货物或汇总名称。 |
| 7 | `quantity` | 数量 | DECIMAL | 否 | 否 | `NONE` | 主计量数量，保留 3 位。 |
| 8 | `unit` | 单位 | STRING | 否 | 否 | `NONE` | 如 `吨`、`件`。 |
| 9 | `signedDate` | 签订日期 | DATE | 是 | 否 | `NONE` | 业务签订日期。 |
| 10 | `orderStatus` | 订单状态 | STRING | 是 | 否 | `NONE` | `DRAFT` / `SIGNED` / `FULFILLING` / `CLOSED` / `CANCELED`。 |
| 11 | `supplierContactPhoneMasked` | 供应商联系电话 | STRING | 否 | 是 | `PHONE_MASK` | 子系统仅返回脱敏值，如 `138****0001`。 |
| 12 | `buyerContactPhoneMasked` | 采购商联系电话 | STRING | 否 | 是 | `PHONE_MASK` | 子系统仅返回脱敏值。 |
| 13 | `createdAt` | 创建时间 | DATETIME | 否 | 否 | `NONE` | ISO-8601 带时区字符串。 |
| 14 | `updatedAt` | 更新时间 | DATETIME | 否 | 否 | `NONE` | ISO-8601 带时区字符串。 |

敏感字段规则：

- Provider 不得返回原始手机号字段，如 `supplierContactPhone`、`buyerContactPhone`、`phone`。
- 导出结果中只能出现已脱敏字段 `supplierContactPhoneMasked`、`buyerContactPhoneMasked`。
- 平台后续结果校验可按 `sensitive=true` 与 `masking=PHONE_MASK` 做抽样检查。

## 4. 稳定游标字段

| 项 | 取值 |
| --- | --- |
| `cursor.type` | `STABLE_FIELD` |
| `cursor.fieldKey` | `orderNo` |
| 排序 | `orderNo ASC`，同一查询快照内稳定。 |
| `pageSizeMax` | `1000` |
| 首页请求 | `cursorToken` 为空。 |
| 后续请求 | 使用上一页 `nextCursorToken`，格式由 Provider 自定义；fixture 中使用最后一条 `orderNo`。 |

游标测试规则：

- 空数据集返回 `rows=[]`、`hasMore=false`、无 `nextCursorToken`。
- 非空数据集每页不超过 `pageSizeMax`。
- `hasMore=true` 时必须返回 `nextCursorToken`。
- 不允许跳页；重试同一页必须使用相同 `cursorToken` 与 `snapshotToken`。

## 5. 压测数据集

压测数据由 `tests/fixtures/purchase-order-sample-fixtures.js` 使用确定性 generator 生成，不依赖真实数据库。

| 数据集 ID | 行数 | 目标验证 |
| --- | ---: | --- |
| `po-0` | 0 | 空数据仍生成仅表头文件，任务可完成。 |
| `po-1` | 1 | 最小非空数据与表头顺序。 |
| `po-20000` | 20000 | 默认单文件阈值边界。 |
| `po-20001` | 20001 | 超过单文件阈值后进入分片 / ZIP 策略。 |
| `po-100000` | 100000 | 10 万级大数据量主路径、游标分页和进度统计。 |
| `po-100001` | 100001 | 超 10 万边界，用于验证超大导出控制或严格分片策略。 |

默认压力参数：

- `singleFileRowLimit=20000`。
- `largeExportReviewThreshold=100000`。
- `pageSize=1000`。
- `snapshotToken` 由 fixture 固定为 `po-snapshot-v1`。

## 6. 状态矩阵追溯入口

| 状态 / 场景 | 样板入口 | 验证点 |
| --- | --- | --- |
| `default` | `po-1` | metadata 字段、表头顺序、最小查询链路。 |
| `empty` | `po-0` | 空数据仅表头。 |
| `processing` | `po-20000` / `po-100000` | 游标分页、进度统计、批次处理。 |
| `large_split` | `po-20001` | 超过 20000 行触发分片 / ZIP。 |
| `large_control` | `po-100001` | 超 10 万边界进入超大导出控制或严格分片。 |
| `permission_context` | 模拟 `callerContext` | 导出服务不做自身认证；由 Provider/调用方上下文决定数据范围。 |
| `sensitive_masking` | `po-1` / 任意非空数据集 | 只返回脱敏手机号字段，不返回原始手机号。 |

## 7. SAMPLE-001 关闭结论

| Gap | 结论 |
| --- | --- |
| SAMPLE-001 | 已关闭：采购订单样板已明确查询条件、字段顺序、表头、敏感字段、稳定游标字段，以及 0/1/20000/20001/100000/100001 自备压测数据集；状态矩阵中样板验证入口已在本文件第 6 节追溯。 |
