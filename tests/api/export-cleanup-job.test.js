const assert = require('assert');

const {
  DEFAULT_FILE_RETENTION_DAYS,
  DEFAULT_HISTORY_RETENTION_DAYS,
  InMemoryExportRegistryRepository,
  InMemoryExportTaskRepository,
  createExportTaskCleanupJob,
  createExportTaskService,
  handleDownloadExportTaskRequest,
} = require('../../src/export/task-service');

function createService(options = {}) {
  const repository = new InMemoryExportTaskRepository();
  const registryRepository = new InMemoryExportRegistryRepository({
    'purchase-order-export': {
      taskCode: 'purchase-order-export',
      enabled: true,
      providerVersion: 'export-provider.v1',
      supportedFormats: ['XLSX'],
      limits: { maxQueryParamBytes: 64 * 1024, subsystemConcurrencyLimit: 1, singleFileRowLimit: 20000 },
      config: { subsystem: 'purchase' },
      storage: {
        provider: 'aliyun-oss',
        signedUrlExpiresSeconds: 300,
        fileRetentionDays: options.fileRetentionDays ?? DEFAULT_FILE_RETENTION_DAYS,
        historyRetentionDays: options.historyRetentionDays ?? DEFAULT_HISTORY_RETENTION_DAYS,
        downloadMode: 'SIGNED_URL',
        streamMaxBytes: 10 * 1024 * 1024,
      },
    },
  });
  const service = createExportTaskService({
    repository,
    registryRepository,
    now: () => new Date(options.now ?? '2026-05-16T08:00:00.000+08:00'),
    idFactory: () => options.taskId ?? 'task_issue_016_expired',
  });
  return service;
}

function createCompletedTask(service, taskId, { completedAt, fileExpiresAt, objectKey } = {}) {
  service.createTask({
    taskCode: 'purchase-order-export',
    format: 'XLSX',
    queryParams: { datasetId: 'po-cleanup' },
    callerContext: {
      callerService: 'purchase-service',
      operationSource: 'cleanup-test',
      operatorId: 'u-016',
      tenantId: 'tenant-a',
      traceId: `trace-${taskId}`,
    },
  });
  service.repository.update(taskId, {
    status: 'COMPLETED',
    totalCount: 1,
    processedCount: 1,
    progressPercent: 100,
    completedAt,
    updatedAt: completedAt,
    file: {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: `${taskId}.xlsx`,
      fileStrategy: 'SINGLE_FILE',
      sizeBytes: 1024,
      ...(fileExpiresAt ? { expiresAt: fileExpiresAt } : {}),
      storage: {
        provider: 'aliyun-oss',
        bucket: 'export-results',
        objectKey,
        sizeBytes: 1024,
      },
    },
  });
}

(async () => {
  const service = createService({ taskId: 'task_issue_016_expired' });
  createCompletedTask(service, 'task_issue_016_expired', {
    completedAt: '2026-04-30T00:00:00.000Z',
    fileExpiresAt: '2026-05-15T00:00:00.000Z',
    objectKey: 'exports/task_issue_016_expired/result.xlsx',
  });

  const deletedObjects = [];
  const cleanup = createExportTaskCleanupJob({
    service,
    storageClient: {
      async deleteObject({ objectKey }) {
        deletedObjects.push(objectKey);
      },
    },
    now: () => new Date('2026-05-16T00:00:00.000Z'),
    deleteExpiredFiles: true,
  });
  const response = await cleanup.run({ callerContext: { callerService: 'cleanup-job', operatorId: 'system-cleanup', traceId: 'trace-cleanup-016' } });
  assert.strictEqual(response.status, 200);
  assert.strictEqual(response.body.checkedCount, 1, 'cleanup job should scan repository batch');
  assert.strictEqual(response.body.expiredCount, 1, 'expired completed file should be marked');
  assert.strictEqual(response.body.deletedFileCount, 1, 'configured cleanup should delete expired object');
  assert.deepStrictEqual(deletedObjects, ['exports/task_issue_016_expired/result.xlsx']);

  const expiredTask = service.repository.get('task_issue_016_expired');
  assert.strictEqual(expiredTask.status, 'EXPIRED');
  assert.strictEqual(expiredTask.file.deletedAt, '2026-05-16T00:00:00.000Z');
  assert.strictEqual(expiredTask.file.expiredAt, '2026-05-16T00:00:00.000Z');
  const cleanupLog = service.taskLog.listByTaskId('task_issue_016_expired').find((entry) => entry.action === 'CLEANUP');
  assert.ok(cleanupLog, 'cleanup should write a CLEANUP task log');
  assert.strictEqual(cleanupLog.details.result, 'EXPIRED');
  assert.strictEqual(cleanupLog.details.fileDeleted, true);
  assert.strictEqual(cleanupLog.callerService, 'cleanup-job');

  assert.deepStrictEqual(
    await handleDownloadExportTaskRequest(service, {
      method: 'GET',
      path: '/api/export/tasks/task_issue_016_expired/download',
    }),
    {
      status: 410,
      body: {
        errorCode: 'FILE_EXPIRED',
        message: 'download file has expired',
      },
    },
    'marked expired task should return invalid download result'
  );

  const defaultRetention = createService({ taskId: 'task_issue_016_default_retention' });
  createCompletedTask(defaultRetention, 'task_issue_016_default_retention', {
    completedAt: '2026-05-01T00:00:00.000Z',
    objectKey: 'exports/task_issue_016_default_retention/result.xlsx',
  });
  const defaultRetentionResponse = await defaultRetention.cleanupExpiredTasks({ now: new Date('2026-05-16T00:00:00.000Z') });
  assert.strictEqual(defaultRetentionResponse.body.expiredCount, 1, 'missing file.expiresAt should use default 15-day file retention config');
  assert.strictEqual(defaultRetention.repository.get('task_issue_016_default_retention').status, 'EXPIRED');

  const historyRetention = createService({ taskId: 'task_issue_016_history' });
  createCompletedTask(historyRetention, 'task_issue_016_history', {
    completedAt: '2026-04-01T00:00:00.000Z',
    objectKey: 'exports/task_issue_016_history/result.xlsx',
  });
  const historyResponse = await historyRetention.cleanupExpiredTasks({
    now: new Date('2026-05-16T00:00:00.000Z'),
    deleteExpiredHistory: true,
  });
  assert.strictEqual(historyResponse.body.deletedHistoryCount, 1, 'history older than default 30 days can be purged when configured');
  assert.strictEqual(historyRetention.repository.get('task_issue_016_history'), undefined);

  const empty = createService({ taskId: 'task_issue_016_active' });
  createCompletedTask(empty, 'task_issue_016_active', {
    completedAt: '2026-05-10T00:00:00.000Z',
    fileExpiresAt: '2026-05-25T00:00:00.000Z',
    objectKey: 'exports/task_issue_016_active/result.xlsx',
  });
  const emptyResponse = await empty.cleanupExpiredTasks({ now: new Date('2026-05-16T00:00:00.000Z') });
  assert.strictEqual(emptyResponse.status, 200);
  assert.strictEqual(emptyResponse.body.expiredCount, 0, 'empty cleanup should be safe and explicit');
  assert.strictEqual(emptyResponse.body.deletedFileCount, 0);
  assert.strictEqual(empty.repository.get('task_issue_016_active').status, 'COMPLETED');

  console.log('export cleanup job checks passed');
})();
