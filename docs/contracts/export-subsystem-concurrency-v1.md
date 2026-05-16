# TASK-SCHEDULER-002：按子系统并发限制 v1

- Task ID: TASK-20260511-001
- Issue: ISSUE-010
- GitHub Issue: https://github.com/pzy560117/unified-export-platform/issues/10
- 关联验收: AC-005
- 依赖边界: ISSUE-007 registry/config；ISSUE-009 scheduler DB 原子抢锁

## 1. 目标

在多实例 scheduler 轮询时，平台按子系统统计当前未过期 `EXECUTING` 任务数，并在抢锁前应用 registry/config 中的子系统并发上限，保证同一子系统的执行数不超过配置值。

本契约只定义 per-subsystem 最小限流语义；不建设全局资源编排平台，不处理跨集群资源配额、优先级队列或复杂公平调度。

## 2. 配置来源

每个 taskCode 的 registry entry 支持以下字段：

```json
{
  "taskCode": "purchase-order-export",
  "limits": {
    "maxQueryParamBytes": 65536,
    "subsystemConcurrencyLimit": 1
  },
  "config": {
    "subsystem": "purchase"
  }
}
```

- `config.subsystem`: 子系统标识；同一个子系统下可有多个 taskCode。未显式配置时，测试替身以 `taskCode` 作为兜底子系统，生产环境应显式配置。
- `limits.subsystemConcurrencyLimit`: 正整数，同一子系统允许的最大未过期执行中任务数。未配置时默认 `1`。
- 兼容既有 registry/config 测试中的 `config.concurrencyLimit`，作为历史配置别名；建议后续统一迁移到 `limits.subsystemConcurrencyLimit`。

## 3. 调度语义

| 场景 | 行为 |
| --- | --- |
| 子系统未达到上限 | scheduler 可继续执行 ISSUE-009 的原子抢锁，成功后任务进入 `EXECUTING`。 |
| 子系统已达到上限 | scheduler 跳过该候选任务；任务保持 `PENDING`，等待后续轮询。 |
| 同轮还有其它子系统候选 | scheduler 可继续扫描并抢占未受限子系统任务。 |
| 所有候选均受限或无候选 | 本轮返回空领取结果；不把受限任务置失败或取消。 |
| 已过期 `EXECUTING` 锁 | 不计入当前执行数；可按 ISSUE-009 过期锁规则重新抢占。 |

当前内存实现通过 `InMemoryExportTaskRepository.claimNextPendingTask(..., canClaim)` 在原子抢锁前执行候选过滤；真实 MySQL 仓储应将“执行数统计 + 条件抢锁”置于可接受的一致性边界内，例如事务、行锁/命名锁或等价机制，避免并发实例同时观察到未达上限后超额抢占。

## 4. 服务响应

`scheduler.claimNextTask(...)` 在返回 `200` 或 `204` 时可携带 `skippedBySubsystemConcurrency`，用于测试和调度观测：

```json
[
  {
    "taskId": "task_xxx",
    "taskCode": "purchase-invoice-export",
    "subsystem": "purchase",
    "activeCount": 1,
    "limit": 1,
    "reason": "SUBSYSTEM_CONCURRENCY_LIMIT_REACHED"
  }
]
```

该字段用于内部调度观测，不代表对外 API 契约。

## 5. 验收映射

| 验收点 | 证据 |
| --- | --- |
| AC-005 同一子系统执行数不超过配置值 | `tests/api/export-subsystem-concurrency.test.js` 覆盖同子系统已有执行任务时跳过待执行任务。 |
| 调度跳过/等待策略 | 测试覆盖受限任务保持 `PENDING`，所有候选受限时返回 `204` 等待后续轮询。 |
| 不阻塞其它子系统 | 测试覆盖 purchase 达上限后继续领取 sales 任务。 |
| registry/config 配置承接 | 测试覆盖 `limits.subsystemConcurrencyLimit` 注册、查询和正整数校验。 |

## 6. 后续承接

- 生产 MySQL 仓储需把并发统计与抢锁放在数据库一致性保护内；当前内存仓储是最小可验证替身。
- ISSUE-011 worker 主流程完成后，需要及时更新任务终态，释放未过期 `EXECUTING` 计数占用。
- 可在运维层补充 `subsystemConcurrencyLimit` 默认值、上限范围和监控告警。
