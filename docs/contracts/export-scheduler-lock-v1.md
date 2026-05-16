# TASK-SCHEDULER-001：Scheduler 轮询与 DB 原子抢锁 v1

- Task ID: TASK-20260511-001
- Issue: ISSUE-009
- GitHub Issue: https://github.com/pzy560117/unified-export-platform/issues/9
- 关联验收: AC-005 / AC-E008
- 依赖边界: ISSUE-004 创建任务写入 `PENDING`；ISSUE-008 执行日志基础结构

## 1. 目标

在多实例部署下，scheduler 通过 MySQL 轮询待执行任务，并使用 DB 原子更新语义抢占任务锁，确保同一个任务同一时刻只有一个实例进入执行阶段。

本契约锁定调度/抢锁的最小服务语义；同一子系统并发上限的配置统计与跳过策略由 ISSUE-010 承接。

## 2. 状态流转

| 起始状态 | 条件 | 目标状态 | 说明 |
| --- | --- | --- | --- |
| `PENDING` | 抢锁成功 | `EXECUTING` | 写入 `lockOwnerId` / `lockAcquiredAt` / `lockExpiresAt` / `lockVersion` |
| `PENDING` | 被其它实例先抢锁 | 不变 | 当前实例返回空结果，本轮不执行该任务 |
| `EXECUTING` | `lockExpiresAt <= now` | `EXECUTING` | 视为过期锁，可由新实例重新抢占并刷新锁字段 |
| `EXECUTING` | 锁未过期 | 不变 | 不可重复抢占 |
| 其它状态 | 任意 | 不变 | 不参与 ISSUE-009 调度抢锁 |

## 3. 原子抢锁 SQL 参考

真实 MySQL 仓储应使用单条条件更新或等价事务保证原子性，示例：

```sql
UPDATE export_tasks
SET status = 'EXECUTING',
    lock_owner_id = :ownerId,
    lock_acquired_at = :now,
    lock_expires_at = :lockExpiresAt,
    lock_version = lock_version + 1,
    updated_at = :now
WHERE task_id = :candidateTaskId
  AND (
    status = 'PENDING'
    OR (status = 'EXECUTING' AND lock_expires_at <= :now)
  );
```

只有 `affected_rows = 1` 的实例获得执行权；其它实例必须视为未抢到锁并继续轮询下一候选或结束本轮。

当前仓库中的 `InMemoryExportTaskRepository.claimNextPendingTask(...)` 是上述 DB 原子语义的测试替身，不查询真实业务库。

## 4. Scheduler 服务能力

- `claimNextTask({ ownerId, callerContext, lockTtlMs })`
  - 抢占一个可执行任务。
  - 成功返回 `200` 和已进入 `EXECUTING` 的任务快照。
  - 无可执行任务返回 `204`。
  - 成功抢锁后写入 `EXECUTE` task/audit log。
- `poll({ ownerId, callerContext, batchSize, lockTtlMs })`
  - 周期轮询入口。
  - 最多抢占 `batchSize` 条任务。
  - 空队列返回 `claimed: []` 并安全结束。

## 5. 验收映射

| 验收点 | 证据 |
| --- | --- |
| AC-005 多实例调度安全 | 抢锁后任务进入 `EXECUTING`，未抢到锁的实例不执行该任务；ISSUE-010 将在此基础上追加同一子系统并发上限。 |
| AC-E008 多实例重复抢锁 | 同一 `PENDING` 任务被两个 scheduler 实例重复抢锁时，只有一个返回成功。 |
| 锁过期处理 | `EXECUTING` 且 `lockExpiresAt <= now` 可被新实例重新抢占，刷新 owner/expiry/version。 |
| 执行可追溯 | 成功抢锁写入 `EXECUTE` 生命周期日志，包含锁 owner、过期时间和版本。 |

## 6. 后续承接

- ISSUE-010：基于 registry/config 的 per-subsystem 并发上限、执行数统计与跳过/等待策略。
- ISSUE-011：worker 在抢锁成功后执行 provider `metadata -> count -> query -> render` 主流程，并更新 `processedCount`。
- ISSUE-013：worker 最终失败时写入 `FAILED` 和失败原因。
