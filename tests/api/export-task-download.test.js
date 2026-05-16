const assert = require('assert');
const { Readable } = require('stream');

const {
  DEFAULT_FILE_RETENTION_DAYS,
  InMemoryExportRegistryRepository,
  InMemoryExportTaskRepository,
  createExportTaskService,
  handleDownloadExportTaskRequest,
  handleExportTaskRequest,
} = require('../../src/export/task-service');

function createCompletedService(options = {}) {
  const fixedNow = () => new Date(options.now ?? '2026-05-16T08:00:00.000+08:00');
  const repository = new InMemoryExportTaskRepository();
  const registryRepository = options.registryRepository ?? new InMemoryExportRegistryRepository({
    'purchase-order-export': {
      taskCode: 'purchase-order-export',
      enabled: true,
      providerVersion: 'export-provider.v1',
      supportedFormats: ['XLSX', 'CSV'],
      limits: { maxQueryParamBytes: 64 * 1024, subsystemConcurrencyLimit: 1, singleFileRowLimit: 20000 },
      config: { subsystem: 'purchase' },
      storage: options.storageConfig ?? {
        provider: 'aliyun-oss',
        signedUrlExpiresSeconds: 300,
        fileRetentionDays: DEFAULT_FILE_RETENTION_DAYS,
        downloadMode: 'SIGNED_URL',
        streamMaxBytes: 10 * 1024 * 1024,
      },
    },
  });
  const service = createExportTaskService({
    repository,
    registryRepository,
    now: fixedNow,
    idFactory: () => options.taskId ?? 'task_issue_014_completed',
    accessPolicy: options.accessPolicy,
  });
  service.createTask({
    taskCode: 'purchase-order-export',
    format: 'XLSX',
    queryParams: { datasetId: 'po-20000' },
    callerContext: {
      callerService: 'purchase-service',
      operationSource: 'purchase-order-list',
      operatorId: 'u-014',
      tenantId: 'tenant-a',
      traceId: 'trace-issue-014',
    },
  });
  service.repository.update(options.taskId ?? 'task_issue_014_completed', {
    status: options.status ?? 'COMPLETED',
    totalCount: 1,
    processedCount: 1,
    progressPercent: 100,
    completedAt: fixedNow().toISOString(),
    file: options.file ?? {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: 'purchase-order-export.xlsx',
      fileStrategy: 'SINGLE_FILE',
      sizeBytes: 2048,
      expiresAt: options.fileExpiresAt ?? '2026-05-31T00:00:00.000Z',
      storage: {
        provider: 'aliyun-oss',
        bucket: 'export-results',
        objectKey: 'exports/task_issue_014_completed/result.xlsx',
        sizeBytes: 2048,
      },
    },
  });
  return service;
}

function streamToString(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    stream.on('error', reject);
    stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

(async () => {
  const signedUrlCalls = [];
  const service = createCompletedService();
  const signedResponse = await handleDownloadExportTaskRequest(service, {
    method: 'GET',
    path: '/api/export/tasks/task_issue_014_completed/download',
    callerContext: { operatorId: 'u-014', callerService: 'purchase-service', traceId: 'trace-download' },
    storageClient: {
      async signDownloadUrl({ file, expiresSeconds }) {
        signedUrlCalls.push({ file, expiresSeconds });
        return {
          provider: 'aliyun-oss',
          objectKey: file.storage.objectKey,
          expiresAt: '2026-05-16T00:05:00.000Z',
          url: 'https://export-results.oss-cn-hangzhou.aliyuncs.com/exports/task_issue_014_completed/result.xlsx?OSSAccessKeyId=temporary&Expires=1778889900&Signature=signed',
        };
      },
    },
  });
  assert.strictEqual(signedResponse.status, 200);
  assert.strictEqual(signedResponse.body.mode, 'SIGNED_URL', 'default branch should return signed URL');
  assert.strictEqual(signedResponse.body.provider, 'aliyun-oss');
  assert.ok(signedResponse.body.url.includes('Signature='), 'signed URL should include a signature query');
  assert.strictEqual(signedResponse.body.fileName, 'purchase-order-export.xlsx');
  assert.strictEqual(signedUrlCalls.length, 1, 'storage signer should be invoked once');
  assert.strictEqual(signedUrlCalls[0].expiresSeconds, 300, 'default signed URL TTL should come from storage config');
  assert.strictEqual(signedResponse.body.fileExpiresAt, '2026-05-31T00:00:00.000Z', 'response should expose file retention expiry separately from signed URL TTL');
  const downloadLogs = service.taskLog.listByTaskId('task_issue_014_completed').filter((entry) => entry.action === 'DOWNLOAD');
  assert.strictEqual(downloadLogs.length, 1, 'successful download should write DOWNLOAD log');
  assert.strictEqual(downloadLogs[0].details.mode, 'SIGNED_URL');
  assert.strictEqual(downloadLogs[0].details.objectKey, 'exports/task_issue_014_completed/result.xlsx');
  assert.ok(!downloadLogs[0].details.url, 'logs must not persist signed URL or raw file URL');
  assert.strictEqual(downloadLogs[0].operatorId, 'u-014', 'DOWNLOAD audit should record caller operator from current request context');
  assert.strictEqual(downloadLogs[0].callerService, 'purchase-service', 'DOWNLOAD audit should record caller service context');
  assert.strictEqual(downloadLogs[0].traceId, 'trace-download', 'DOWNLOAD audit should record request trace id');

  const ttlCappedCalls = [];
  const ttlCapped = createCompletedService({
    taskId: 'task_issue_015_ttl_capped',
    now: '2026-05-16T08:00:00.000+08:00',
    fileExpiresAt: '2026-05-16T00:02:30.000Z',
    storageConfig: {
      provider: 'aliyun-oss',
      signedUrlExpiresSeconds: 300,
      fileRetentionDays: 15,
      downloadMode: 'SIGNED_URL',
      streamMaxBytes: 10 * 1024 * 1024,
    },
  });
  const ttlCappedResponse = await handleDownloadExportTaskRequest(ttlCapped, {
    method: 'GET',
    path: '/api/export/tasks/task_issue_015_ttl_capped/download',
    query: { signedUrlExpiresSeconds: '300' },
    storageClient: {
      async signDownloadUrl({ expiresSeconds }) {
        ttlCappedCalls.push(expiresSeconds);
        return {
          provider: 'aliyun-oss',
          objectKey: 'exports/task_issue_015_ttl_capped/result.xlsx',
          expiresAt: '2026-05-16T00:02:30.000Z',
          url: 'https://export-results.oss-cn-hangzhou.aliyuncs.com/exports/task_issue_015_ttl_capped/result.xlsx?OSSAccessKeyId=temporary&Expires=1778889750&Signature=signed',
        };
      },
    },
  });
  assert.strictEqual(ttlCappedResponse.status, 200);
  assert.deepStrictEqual(ttlCappedCalls, [150], 'signed URL TTL should not exceed remaining file retention window');

  const expiredByTaskState = createCompletedService({ taskId: 'task_issue_015_expired_state', status: 'EXPIRED' });
  assert.deepStrictEqual(
    await handleDownloadExportTaskRequest(expiredByTaskState, {
      method: 'GET',
      path: '/api/export/tasks/task_issue_015_expired_state/download',
      callerContext: { operatorId: 'u-014', callerService: 'purchase-service', traceId: 'trace-expired-state' },
    }),
    {
      status: 410,
      body: {
        errorCode: 'FILE_EXPIRED',
        message: 'download file has expired',
      },
    },
    'expired task state should return 410-compatible response before file access'
  );
  const expiredStateLog = expiredByTaskState.taskLog.listByTaskId('task_issue_015_expired_state').filter((entry) => entry.action === 'DOWNLOAD')[0];
  assert.strictEqual(expiredStateLog.errorMessage, 'download file has expired', 'expired download should be audited with failure reason');
  assert.strictEqual(expiredStateLog.details.result, 'EXPIRED', 'expired download audit should classify result');

  const streamService = createCompletedService({ taskId: 'task_issue_014_stream' });
  const streamResponse = await handleExportTaskRequest(streamService, {
    method: 'GET',
    path: '/api/export/tasks/task_issue_014_stream/download',
    query: { mode: 'stream' },
    storageClient: {
      async createReadStream() {
        return Readable.from(['header\n', 'row-1\n']);
      },
    },
  });
  assert.strictEqual(streamResponse.status, 200);
  assert.strictEqual(streamResponse.body.mode, 'STREAM', 'explicit stream mode should return stream branch');
  assert.strictEqual(streamResponse.body.contentType, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.strictEqual(await streamToString(streamResponse.body.stream), 'header\nrow-1\n');
  assert.strictEqual(
    streamService.taskLog.listByTaskId('task_issue_014_stream').filter((entry) => entry.action === 'DOWNLOAD')[0].details.mode,
    'STREAM'
  );

  const notReady = createCompletedService({ taskId: 'task_issue_014_pending', status: 'EXECUTING' });
  assert.deepStrictEqual(
    await handleDownloadExportTaskRequest(notReady, {
      method: 'GET',
      path: '/api/export/tasks/task_issue_014_pending/download',
    }),
    {
      status: 409,
      body: {
        errorCode: 'TASK_NOT_DOWNLOADABLE',
        message: 'only completed tasks can be downloaded',
      },
    },
    'non-COMPLETED task should not be downloadable'
  );

  const expired = createCompletedService({
    taskId: 'task_issue_014_expired',
    file: {
      type: 'text/csv',
      fileName: 'expired.csv',
      sizeBytes: 10,
      expiresAt: '2026-05-15T23:59:59.000Z',
      storage: { provider: 'aliyun-oss', bucket: 'export-results', objectKey: 'exports/expired.csv' },
    },
  });
  assert.deepStrictEqual(
    await handleDownloadExportTaskRequest(expired, {
      method: 'GET',
      path: '/api/export/tasks/task_issue_014_expired/download',
    }),
    {
      status: 410,
      body: {
        errorCode: 'FILE_EXPIRED',
        message: 'download file has expired',
      },
    },
    'expired file should return 410-compatible response'
  );

  const denied = createCompletedService({
    taskId: 'task_issue_014_denied',
    accessPolicy: (task, callerContext) => ({
      allowed: callerContext?.operatorId === 'u-allowed',
      message: 'caller is not allowed to download task result',
    }),
  });
  assert.deepStrictEqual(
    await handleDownloadExportTaskRequest(denied, {
      method: 'GET',
      path: '/api/export/tasks/task_issue_014_denied/download',
      callerContext: { operatorId: 'u-denied' },
    }),
    {
      status: 403,
      body: {
        errorCode: 'TASK_ACCESS_DENIED',
        message: 'caller is not allowed to download task result',
      },
    },
    'external access policy denial should return 403 without file detail'
  );
  const deniedDownloadLogs = denied.taskLog.listByTaskId('task_issue_014_denied').filter((entry) => entry.action === 'DOWNLOAD');
  assert.strictEqual(deniedDownloadLogs.length, 1, 'denied download should be audited');
  assert.strictEqual(deniedDownloadLogs[0].errorMessage, 'caller is not allowed to download task result');
  assert.strictEqual(deniedDownloadLogs[0].details.result, 'DENIED');
  assert.ok(!deniedDownloadLogs[0].details.objectKey, 'denied audit should not leak object key');

  assert.deepStrictEqual(
    await handleDownloadExportTaskRequest(service, {
      method: 'GET',
      path: '/api/export/tasks/task_issue_014_completed',
    }),
    {
      status: 404,
      body: {
        errorCode: 'NOT_FOUND',
        message: 'route not found',
      },
    },
    'download handler should only claim /download subresource'
  );

  console.log('export task download checks passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
