const assert = require('assert');
const {
  InMemoryExportRegistryRepository,
  InMemoryExportTaskRepository,
  createExportTaskScheduler,
  createExportTaskService,
  countActiveTasksBySubsystem,
} = require('../../src/export/task-service');

const createdAt = '2026-05-16T05:00:00.000Z';

function makeTask(taskId, taskCode, patch = {}) {
  return {
    taskId,
    taskCode,
    format: 'XLSX',
    queryParams: {},
    callerContext: {
      callerService: 'export-test',
      operationSource: 'issue-010',
      operatorId: 'u-issue-010',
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

const registryRepository = new InMemoryExportRegistryRepository({
  'purchase-order-export': {
    taskCode: 'purchase-order-export',
    enabled: true,
    providerVersion: 'export-provider.v1',
    supportedFormats: ['XLSX'],
    limits: { maxQueryParamBytes: 65536, subsystemConcurrencyLimit: 1 },
    config: { subsystem: 'purchase' },
  },
  'purchase-invoice-export': {
    taskCode: 'purchase-invoice-export',
    enabled: true,
    providerVersion: 'export-provider.v1',
    supportedFormats: ['XLSX'],
    limits: { maxQueryParamBytes: 65536, subsystemConcurrencyLimit: 1 },
    config: { subsystem: 'purchase' },
  },
  'sales-order-export': {
    taskCode: 'sales-order-export',
    enabled: true,
    providerVersion: 'export-provider.v1',
    supportedFormats: ['XLSX'],
    limits: { maxQueryParamBytes: 65536, subsystemConcurrencyLimit: 2 },
    config: { subsystem: 'sales' },
  },
});

const repository = new InMemoryExportTaskRepository();
repository.insert(makeTask('task_test_ISSUE_010_001', 'purchase-order-export', {
  status: 'EXECUTING',
  lockOwnerId: 'scheduler-existing',
  lockAcquiredAt: '2026-05-16T05:00:00.000Z',
  lockExpiresAt: '2026-05-16T05:10:00.000Z',
  lockVersion: 1,
}));
repository.insert(makeTask('task_test_ISSUE_010_002', 'purchase-invoice-export', {
  createdAt: '2026-05-16T05:01:00.000Z',
  updatedAt: '2026-05-16T05:01:00.000Z',
}));
repository.insert(makeTask('task_test_ISSUE_010_003', 'sales-order-export', {
  createdAt: '2026-05-16T05:02:00.000Z',
  updatedAt: '2026-05-16T05:02:00.000Z',
}));

const scheduler = createExportTaskScheduler({
  repository,
  registryRepository,
  now: () => new Date('2026-05-16T05:03:00.000Z'),
  lockTtlMs: 60_000,
});
const claim = scheduler.claimNextTask({ ownerId: 'scheduler-issue-010' });
assert.strictEqual(claim.status, 200, 'scheduler should skip saturated subsystem and claim another subsystem task');
assert.strictEqual(claim.body.taskId, 'task_test_ISSUE_010_003', 'sales task should be claimed after purchase subsystem is saturated');
assert.deepStrictEqual(claim.skippedBySubsystemConcurrency, [{
  taskId: 'task_test_ISSUE_010_002',
  taskCode: 'purchase-invoice-export',
  subsystem: 'purchase',
  activeCount: 1,
  limit: 1,
  reason: 'SUBSYSTEM_CONCURRENCY_LIMIT_REACHED',
}]);
assert.strictEqual(repository.get('task_test_ISSUE_010_002').status, 'PENDING', 'skipped task should wait in PENDING');
assert.strictEqual(repository.get('task_test_ISSUE_010_003').status, 'EXECUTING', 'available subsystem task should be claimed');
assert.strictEqual(
  countActiveTasksBySubsystem(repository, registryRepository, 'purchase', '2026-05-16T05:03:00.000Z'),
  1,
  'active execution count should ignore PENDING skipped tasks'
);

const saturatedOnlyRepository = new InMemoryExportTaskRepository();
saturatedOnlyRepository.insert(makeTask('task_test_ISSUE_010_004', 'purchase-order-export', {
  status: 'EXECUTING',
  lockOwnerId: 'scheduler-existing',
  lockAcquiredAt: '2026-05-16T05:00:00.000Z',
  lockExpiresAt: '2026-05-16T05:10:00.000Z',
  lockVersion: 1,
}));
saturatedOnlyRepository.insert(makeTask('task_test_ISSUE_010_005', 'purchase-invoice-export', {
  createdAt: '2026-05-16T05:01:00.000Z',
  updatedAt: '2026-05-16T05:01:00.000Z',
}));
const saturatedScheduler = createExportTaskScheduler({
  repository: saturatedOnlyRepository,
  registryRepository,
  now: () => new Date('2026-05-16T05:03:00.000Z'),
  lockTtlMs: 60_000,
});
const waitResponse = saturatedScheduler.claimNextTask({ ownerId: 'scheduler-wait' });
assert.strictEqual(waitResponse.status, 204, 'scheduler should wait when all candidates are subsystem-limited');
assert.strictEqual(saturatedOnlyRepository.get('task_test_ISSUE_010_005').status, 'PENDING', 'limited task must remain pending for later poll');
assert.strictEqual(waitResponse.skippedBySubsystemConcurrency[0].reason, 'SUBSYSTEM_CONCURRENCY_LIMIT_REACHED');

const service = createExportTaskService({
  registry: {},
  now: () => new Date('2026-05-16T05:20:00.000Z'),
  idFactory: () => 'task_test_ISSUE_010_service_001',
});
service.registerTaskCode({
  taskCode: 'inventory-export',
  enabled: true,
  providerVersion: 'export-provider.v1',
  supportedFormats: ['XLSX'],
  limits: { maxQueryParamBytes: 65536, subsystemConcurrencyLimit: 3 },
  config: { subsystem: 'inventory' },
});
assert.strictEqual(service.getRegistryTask('inventory-export').body.limits.subsystemConcurrencyLimit, 3, 'registry should persist per-subsystem limit');
service.createTask({ taskCode: 'inventory-export', format: 'XLSX', queryParams: {} });
const serviceClaim = service.claimNextTask({ ownerId: 'scheduler-service-issue-010' });
assert.strictEqual(serviceClaim.status, 200, 'service scheduler should use registry concurrency config');
assert.strictEqual(serviceClaim.body.taskId, 'task_test_ISSUE_010_service_001');

assert.throws(
  () => service.registerTaskCode({
    taskCode: 'bad-limit-export',
    enabled: true,
    providerVersion: 'export-provider.v1',
    supportedFormats: ['XLSX'],
    limits: { maxQueryParamBytes: 65536, subsystemConcurrencyLimit: 0 },
    config: { subsystem: 'bad' },
  }),
  (error) => error.code === 'INVALID_LIMITS' && error.status === 400,
  'subsystemConcurrencyLimit must be positive when configured'
);

console.log('export subsystem concurrency checks passed');
