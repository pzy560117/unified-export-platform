const assert = require('assert');
const {
  InMemoryExportTaskRepository,
  createExportTaskScheduler,
  createExportTaskService,
} = require('../../src/export/task-service');

const createdAt = '2026-05-15T21:30:00.000Z';

function makeTask(taskId, patch = {}) {
  return {
    taskId,
    taskCode: 'purchase-order-export',
    format: 'XLSX',
    queryParams: {},
    callerContext: {
      callerService: 'purchase-service',
      operationSource: 'purchase-order-list',
      operatorId: 'u-10001',
      tenantId: 'tenant-a',
      traceId: `trace-${taskId}`,
    },
    status: 'PENDING',
    totalCount: null,
    processedCount: 0,
    progressPercent: 0,
    errorMessage: null,
    createdAt,
    updatedAt: createdAt,
    ...patch,
  };
}

const repository = new InMemoryExportTaskRepository();
repository.insert(makeTask('task_test_ISSUE_009_001'));

const schedulerA = createExportTaskScheduler({
  repository,
  now: () => new Date('2026-05-15T21:31:00.000Z'),
  lockTtlMs: 60_000,
});
const schedulerB = createExportTaskScheduler({
  repository,
  now: () => new Date('2026-05-15T21:31:00.000Z'),
  lockTtlMs: 60_000,
});

const firstClaim = schedulerA.claimNextTask({ ownerId: 'scheduler-a' });
const duplicateClaim = schedulerB.claimNextTask({ ownerId: 'scheduler-b' });

assert.strictEqual(firstClaim.status, 200, 'first scheduler instance should claim pending task');
assert.strictEqual(firstClaim.body.taskId, 'task_test_ISSUE_009_001');
assert.strictEqual(firstClaim.body.status, 'EXECUTING', 'claimed task should transition to EXECUTING');
assert.strictEqual(firstClaim.body.lockOwnerId, 'scheduler-a', 'claim should persist lock owner');
assert.strictEqual(firstClaim.body.lockAcquiredAt, '2026-05-15T21:31:00.000Z', 'claim should persist acquisition time');
assert.strictEqual(firstClaim.body.lockExpiresAt, '2026-05-15T21:32:00.000Z', 'claim should persist lock expiry');
assert.strictEqual(firstClaim.body.lockVersion, 1, 'claim should increment lock version');
assert.strictEqual(duplicateClaim.status, 204, 'second scheduler must not claim same non-expired task');
assert.strictEqual(repository.get('task_test_ISSUE_009_001').lockOwnerId, 'scheduler-a');

const staleRepository = new InMemoryExportTaskRepository();
staleRepository.insert(makeTask('task_test_ISSUE_009_002', {
  status: 'EXECUTING',
  lockOwnerId: 'stale-scheduler',
  lockAcquiredAt: '2026-05-15T21:20:00.000Z',
  lockExpiresAt: '2026-05-15T21:25:00.000Z',
  lockVersion: 2,
}));

const staleLockScheduler = createExportTaskScheduler({
  repository: staleRepository,
  now: () => new Date('2026-05-15T21:33:00.000Z'),
  lockTtlMs: 120_000,
});
const reclaimed = staleLockScheduler.claimNextTask({ ownerId: 'scheduler-c' });
assert.strictEqual(reclaimed.status, 200, 'expired EXECUTING lock should be claimable');
assert.strictEqual(reclaimed.body.taskId, 'task_test_ISSUE_009_002');
assert.strictEqual(reclaimed.body.status, 'EXECUTING');
assert.strictEqual(reclaimed.body.lockOwnerId, 'scheduler-c');
assert.strictEqual(reclaimed.body.lockExpiresAt, '2026-05-15T21:35:00.000Z');
assert.strictEqual(reclaimed.body.lockVersion, 3, 'reclaim should increment existing lock version');

const pollRepository = new InMemoryExportTaskRepository();
pollRepository.insert(makeTask('task_test_ISSUE_009_003', { createdAt: '2026-05-15T21:34:00.000Z', updatedAt: '2026-05-15T21:34:00.000Z' }));
pollRepository.insert(makeTask('task_test_ISSUE_009_004', { createdAt: '2026-05-15T21:35:00.000Z', updatedAt: '2026-05-15T21:35:00.000Z' }));

const pollScheduler = createExportTaskScheduler({
  repository: pollRepository,
  now: () => new Date('2026-05-15T21:36:00.000Z'),
  lockTtlMs: 60_000,
  batchSize: 2,
});
const pollResponse = pollScheduler.poll({ ownerId: 'scheduler-d' });
assert.strictEqual(pollResponse.status, 200);
assert.deepStrictEqual(
  pollResponse.body.claimed.map((task) => task.taskId),
  ['task_test_ISSUE_009_003', 'task_test_ISSUE_009_004'],
  'poll should claim only actually available pending tasks up to batch size'
);
assert.strictEqual(pollScheduler.poll({ ownerId: 'scheduler-d' }).body.claimed.length, 0, 'empty queue should end safely');

const service = createExportTaskService({
  now: () => new Date('2026-05-15T21:40:00.000Z'),
  idFactory: () => 'task_test_ISSUE_009_service_001',
  lockTtlMs: 60_000,
});
service.createTask({
  taskCode: 'purchase-order-export',
  format: 'XLSX',
  queryParams: {},
  callerContext: {
    callerService: 'purchase-service',
    operationSource: 'purchase-order-list',
    operatorId: 'u-10001',
    tenantId: 'tenant-a',
    traceId: 'trace-issue-009-service',
  },
});
const serviceClaim = service.claimNextTask({ ownerId: 'scheduler-service' });
assert.strictEqual(serviceClaim.status, 200, 'service should expose scheduler claim capability');
assert.strictEqual(service.getTaskDetail('task_test_ISSUE_009_service_001').body.status, 'EXECUTING');
assert.deepStrictEqual(
  service.taskLog.listByTaskId('task_test_ISSUE_009_service_001').map((entry) => entry.action),
  ['CREATE', 'EXECUTE'],
  'scheduler claim should write EXECUTE lifecycle log through existing logging foundation'
);
assert.strictEqual(service.taskLog.listByTaskId('task_test_ISSUE_009_service_001')[1].details.lockOwnerId, 'scheduler-service');

console.log('export scheduler lock checks passed');
