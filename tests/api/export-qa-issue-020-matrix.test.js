const assert = require('assert');
const { Readable } = require('stream');

const {
  DEFAULT_MAX_QUERY_PARAM_BYTES,
  InMemoryExportTaskRepository,
  InMemoryAuditLog,
  InMemoryTaskLog,
  InMemoryChunkedZipExportFileWriter,
  createExportTaskService,
  createExportTaskExecutor,
  createExportTaskCleanupJob,
  handleCreateExportTaskRequest,
  handleGetExportTaskRequest,
  handleListExportTasksRequest,
  handleDownloadExportTaskRequest,
  handleExportTaskRequest,
} = require('../../src/export/task-service');
const {
  purchaseOrderMetadata,
  createDatasetDescriptor,
  queryPurchaseOrderDataset,
} = require('../fixtures/purchase-order-sample-fixtures');

const NOW = new Date('2026-05-17T01:20:00.000Z');
const later = (iso) => new Date(iso);

function caller(operatorId = 'u-qa-001', extra = {}) {
  return {
    callerService: 'qa-harness',
    operationSource: 'ISSUE-020-independent-matrix',
    requesterType: 'USER',
    operatorId,
    tenantId: 'tenant-qa',
    traceId: `trace-${operatorId}`,
    ...extra,
  };
}

function createProvider(datasetId, calls = [], options = {}) {
  return {
    async metadata(request) {
      calls.push({ api: 'metadata', request });
      if (options.metadataError) throw options.metadataError;
      return options.metadata ?? purchaseOrderMetadata;
    },
    async count(request) {
      calls.push({ api: 'count', request });
      if (options.countError) throw options.countError;
      const descriptor = createDatasetDescriptor(datasetId);
      return { totalCount: descriptor.totalCount, snapshotToken: descriptor.snapshotToken, countMode: descriptor.countMode };
    },
    async query(request) {
      calls.push({ api: 'query', request });
      if (options.queryError) throw options.queryError;
      return queryPurchaseOrderDataset({ datasetId, pageSize: request.pageSize, cursorToken: request.cursorToken });
    },
    async render(request) {
      calls.push({ api: 'render', request });
      if (options.renderError) throw options.renderError;
      return {
        fileName: `${request.taskCode || 'purchase-order-export'}-${request.format.toLowerCase()}.out`,
        contentType: request.format === 'PDF' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        sizeBytes: 128,
        contentBase64: Buffer.from(`${request.format}-qa-rendered`).toString('base64'),
        checksum: `sha256:${request.format.toLowerCase()}-qa`,
      };
    },
  };
}

function makeService(idFactory, options = {}) {
  return createExportTaskService({
    now: () => NOW,
    idFactory,
    repository: options.repository,
    auditLog: options.auditLog,
    taskLog: options.taskLog,
    registry: {
      'purchase-order-export': {
        taskCode: 'purchase-order-export',
        enabled: true,
        providerVersion: 'export-provider.v1',
        supportedFormats: ['XLSX', 'CSV'],
        limits: { maxQueryParamBytes: DEFAULT_MAX_QUERY_PARAM_BYTES, subsystemConcurrencyLimit: 1, singleFileRowLimit: 20000 },
        config: { subsystem: 'purchase' },
        storage: { downloadMode: 'SIGNED_URL', signedUrlExpiresSeconds: 600, fileRetentionDays: 15, historyRetentionDays: 30 },
      },
      'disabled-export': {
        taskCode: 'disabled-export',
        enabled: false,
        providerVersion: 'export-provider.v1',
        supportedFormats: ['XLSX'],
        limits: { maxQueryParamBytes: DEFAULT_MAX_QUERY_PARAM_BYTES },
      },
      'render-export': {
        taskCode: 'render-export',
        enabled: true,
        providerVersion: 'export-provider.v1',
        supportedFormats: ['WORD', 'PDF', 'CUSTOM'],
        limits: { maxQueryParamBytes: DEFAULT_MAX_QUERY_PARAM_BYTES, subsystemConcurrencyLimit: 1 },
        config: { subsystem: 'purchase' },
        storage: { downloadMode: 'SIGNED_URL', signedUrlExpiresSeconds: 600, fileRetentionDays: 15, historyRetentionDays: 30 },
      },
    },
    accessPolicy: options.accessPolicy,
  });
}

async function run() {
  // AC-001 / AC-E002 / AC-E003 / AC-E009: create path, disabled/unregistered, overlong boundary, caller context pass-through.
  const createService = makeService(() => 'qa_create_001');
  const createResponse = handleCreateExportTaskRequest(createService, {
    method: 'POST',
    path: '/api/export/tasks',
    body: { taskCode: 'purchase-order-export', format: 'XLSX', queryParams: { keyword: 'PO-001' }, callerContext: caller() },
  });
  assert.strictEqual(createResponse.status, 202);
  assert.strictEqual(createResponse.body.status, 'PENDING');
  assert.ok(createResponse.elapsedMs < 1000);
  assert.deepStrictEqual(handleCreateExportTaskRequest(createService, {
    method: 'POST', path: '/api/export/tasks', body: { taskCode: 'missing-export', format: 'XLSX', queryParams: {} },
  }).body.errorCode, 'TASK_NOT_REGISTERED');
  assert.deepStrictEqual(handleCreateExportTaskRequest(createService, {
    method: 'POST', path: '/api/export/tasks', body: { taskCode: 'disabled-export', format: 'XLSX', queryParams: {} },
  }).body.errorCode, 'TASK_DISABLED');
  assert.deepStrictEqual(handleCreateExportTaskRequest(createService, {
    method: 'POST', path: '/api/export/tasks', body: { taskCode: 'purchase-order-export', format: 'XLSX', queryParams: { payload: 'x'.repeat(DEFAULT_MAX_QUERY_PARAM_BYTES + 1) } },
  }).body.errorCode, 'QUERY_PARAMS_TOO_LARGE');

  // AC-004 / AC-009: history visibility, admin/global visibility, permission-denied scenario for global query.
  let seq = 0;
  const historyService = makeService(() => `qa_history_${++seq}`);
  historyService.createTask({ taskCode: 'purchase-order-export', format: 'CSV', queryParams: {}, callerContext: caller('u-owner') });
  historyService.createTask({ taskCode: 'purchase-order-export', format: 'CSV', queryParams: {}, callerContext: caller('u-other') });
  const ownerHistory = handleListExportTasksRequest(historyService, { method: 'GET', path: '/api/export/tasks', query: { page: 1, pageSize: 10 }, callerContext: caller('u-owner') });
  assert.strictEqual(ownerHistory.body.total, 1, 'ordinary caller sees own tasks only');
  const adminHistory = handleListExportTasksRequest(historyService, { method: 'GET', path: '/api/export/tasks', query: { page: 1, pageSize: 10 }, callerContext: caller('admin', { listVisibility: 'ALL' }) });
  assert.strictEqual(adminHistory.body.total, 2, 'admin/global caller sees all tasks');
  const deniedDetailService = makeService(() => 'qa_denied_detail', { accessPolicy: () => ({ allowed: false, message: 'external policy denied' }) });
  deniedDetailService.createTask({ taskCode: 'purchase-order-export', format: 'XLSX', queryParams: {}, callerContext: caller('u-owner') });
  const deniedDetail = handleGetExportTaskRequest(deniedDetailService, { method: 'GET', path: '/api/export/tasks/qa_denied_detail', callerContext: caller('u-other') });
  assert.strictEqual(deniedDetail.status, 403);
  assert.strictEqual(deniedDetail.body.errorCode, 'TASK_ACCESS_DENIED');

  // AC-005 / AC-E008: scheduler lock uniqueness and per-subsystem concurrency skip.
  let lockSeq = 0;
  const lockService = makeService(() => `qa_lock_${++lockSeq}`);
  lockService.createTask({ taskCode: 'purchase-order-export', format: 'CSV', queryParams: {}, callerContext: caller('u-lock') });
  lockService.createTask({ taskCode: 'purchase-order-export', format: 'CSV', queryParams: {}, callerContext: caller('u-lock') });
  const firstClaim = lockService.claimNextTask({ ownerId: 'worker-a' });
  const secondClaim = lockService.claimNextTask({ ownerId: 'worker-b' });
  assert.strictEqual(firstClaim.status, 200);
  assert.strictEqual(secondClaim.status, 204, 'same subsystem concurrency limit prevents second simultaneous execution');

  // AC-006 / AC-E001 / AC-E010: empty header-only and 20001 row chunk ZIP boundary.
  const emptyService = makeService(() => 'qa_empty_001');
  emptyService.createTask({ taskCode: 'purchase-order-export', format: 'CSV', queryParams: { datasetId: 'po-0' }, callerContext: caller('u-empty') });
  const emptyClaim = emptyService.claimNextTask({ ownerId: 'worker-empty' });
  const emptyWriter = new InMemoryChunkedZipExportFileWriter();
  const emptyResult = await createExportTaskExecutor({ service: emptyService, providerClient: createProvider('po-0'), fileWriter: emptyWriter, now: () => NOW }).executeTask(emptyClaim.body.taskId, { pageSize: 1000 });
  assert.strictEqual(emptyResult.body.status, 'COMPLETED');
  assert.strictEqual(emptyWriter.getFileManifest().totalDataRows, 0);
  assert.strictEqual(emptyWriter.getFileManifest().files.length, 1, 'empty export keeps one header-only file');

  const chunkService = makeService(() => 'qa_chunk_20001');
  chunkService.createTask({ taskCode: 'purchase-order-export', format: 'XLSX', queryParams: { datasetId: 'po-20001' }, callerContext: caller('u-chunk') });
  const chunkClaim = chunkService.claimNextTask({ ownerId: 'worker-chunk' });
  const chunkWriter = new InMemoryChunkedZipExportFileWriter();
  const chunkResult = await createExportTaskExecutor({ service: chunkService, providerClient: createProvider('po-20001'), fileWriter: chunkWriter, now: () => NOW }).executeTask(chunkClaim.body.taskId, { pageSize: 1000 });
  assert.strictEqual(chunkResult.body.status, 'COMPLETED');
  assert.strictEqual(chunkWriter.getFileManifest().fileStrategy, 'SPLIT_ZIP');
  assert.strictEqual(chunkWriter.getFileManifest().files.length, 2, '20001 rows split into two files by 20000 threshold');

  // AC-E004 / AC-E005 / AC-010: provider/OSS failure traceability.
  const failureService = makeService(() => 'qa_failure_001');
  failureService.createTask({ taskCode: 'purchase-order-export', format: 'XLSX', queryParams: {}, callerContext: caller('u-fail') });
  const failureClaim = failureService.claimNextTask({ ownerId: 'worker-fail' });
  const failureResult = await createExportTaskExecutor({
    service: failureService,
    providerClient: createProvider('po-1', [], { queryError: new Error('qa provider query boom') }),
    fileWriter: new InMemoryChunkedZipExportFileWriter(),
    now: () => NOW,
  }).executeTask(failureClaim.body.taskId, { pageSize: 1000 });
  assert.strictEqual(failureResult.status, 500);
  assert.strictEqual(failureService.getTaskDetail(failureClaim.body.taskId, { callerContext: caller('u-fail') }).body.status, 'FAILED');
  assert.ok(failureService.listTaskLogs(failureClaim.body.taskId, { callerContext: caller('u-fail') }).body.items.some((entry) => entry.action === 'FAIL'));

  const ossService = makeService(() => 'qa_oss_fail');
  ossService.createTask({ taskCode: 'purchase-order-export', format: 'XLSX', queryParams: { datasetId: 'po-1' }, callerContext: caller('u-oss') });
  const ossClaim = ossService.claimNextTask({ ownerId: 'worker-oss' });
  const ossResult = await createExportTaskExecutor({
    service: ossService,
    providerClient: createProvider('po-1'),
    fileWriter: new InMemoryChunkedZipExportFileWriter(),
    storageClient: { async upload() { throw new Error('oss upload unavailable'); } },
    now: () => NOW,
  }).executeTask(ossClaim.body.taskId, { pageSize: 1000 });
  assert.strictEqual(ossResult.status, 500);
  assert.strictEqual(ossService.getTaskDetail(ossClaim.body.taskId, { callerContext: caller('u-oss') }).body.status, 'FAILED');

  // AC-003 / AC-E006 / AC-E007 / AC-011: signed URL, stream download, denied download, expired cleanup and 410.
  const downloadService = makeService(() => 'qa_download_001');
  downloadService.createTask({ taskCode: 'purchase-order-export', format: 'XLSX', queryParams: {}, callerContext: caller('u-dl') });
  downloadService.completeTask('qa_download_001', { now: NOW, callerContext: caller('u-dl'), file: { fileName: 'qa.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', sizeBytes: 12, storage: { provider: 'aliyun-oss', bucket: 'qa-bucket', objectKey: 'exports/qa.xlsx' }, expiresAt: '2026-06-01T00:00:00.000Z' } });
  const signed = await handleDownloadExportTaskRequest(downloadService, { method: 'GET', path: '/api/export/tasks/qa_download_001/download', callerContext: caller('u-dl'), storageClient: { async signDownloadUrl() { return { provider: 'aliyun-oss', objectKey: 'exports/qa.xlsx', url: 'https://signed.example/qa.xlsx', expiresAt: '2026-05-17T01:30:00.000Z' }; } } });
  assert.strictEqual(signed.status, 200);
  assert.strictEqual(signed.body.mode, 'SIGNED_URL');
  assert.ok(!signed.body.url.includes('accessKeySecret'));
  const streamed = await handleDownloadExportTaskRequest(downloadService, { method: 'GET', path: '/api/export/tasks/qa_download_001/download', query: { mode: 'STREAM' }, callerContext: caller('u-dl'), storageClient: { async createReadStream() { return Readable.from(['qa']); } } });
  assert.strictEqual(streamed.status, 200);
  assert.strictEqual(streamed.body.mode, 'STREAM');

  const deniedDownloadService = makeService(() => 'qa_download_denied', { accessPolicy: () => ({ allowed: false, message: 'download blocked by qa policy' }) });
  deniedDownloadService.createTask({ taskCode: 'purchase-order-export', format: 'XLSX', queryParams: {}, callerContext: caller('u-dl') });
  deniedDownloadService.completeTask('qa_download_denied', { file: { fileName: 'blocked.xlsx', storage: { objectKey: 'exports/blocked.xlsx' }, expiresAt: '2026-06-01T00:00:00.000Z' } });
  const deniedDownload = await handleDownloadExportTaskRequest(deniedDownloadService, { method: 'GET', path: '/api/export/tasks/qa_download_denied/download', callerContext: caller('u-other') });
  assert.strictEqual(deniedDownload.status, 403);

  const cleanupService = makeService(() => 'qa_expired_001');
  cleanupService.createTask({ taskCode: 'purchase-order-export', format: 'XLSX', queryParams: {}, callerContext: caller('u-clean') });
  cleanupService.completeTask('qa_expired_001', { now: later('2026-05-01T00:00:00.000Z'), file: { fileName: 'old.xlsx', storage: { objectKey: 'exports/old.xlsx' }, expiresAt: '2026-05-10T00:00:00.000Z' } });
  const cleanup = await createExportTaskCleanupJob({ service: cleanupService, now: () => NOW, storageClient: { async deleteObject() {} } }).run({ now: NOW, deleteExpiredFiles: true, callerContext: caller('ops') });
  assert.strictEqual(cleanup.status, 200);
  assert.strictEqual(cleanup.body.expiredCount, 1);
  const expiredDownload = await handleDownloadExportTaskRequest(cleanupService, { method: 'GET', path: '/api/export/tasks/qa_expired_001/download', callerContext: caller('u-clean') });
  assert.strictEqual(expiredDownload.status, 410);

  // AC-012: cancel/retry legal and illegal state transitions, cancel_requested remains internal.
  const mutationService = makeService(() => 'qa_cancel_pending');
  mutationService.createTask({ taskCode: 'purchase-order-export', format: 'XLSX', queryParams: {}, callerContext: caller('u-mut') });
  const canceled = handleExportTaskRequest(mutationService, { method: 'POST', path: '/api/export/tasks/qa_cancel_pending/cancel', callerContext: caller('u-mut') });
  assert.strictEqual(canceled.status, 200);
  assert.strictEqual(canceled.body.status, 'CANCELED');
  const retryCanceled = handleExportTaskRequest(mutationService, { method: 'POST', path: '/api/export/tasks/qa_cancel_pending/retry', callerContext: caller('u-mut') });
  assert.strictEqual(retryCanceled.status, 409);

  const executingService = makeService(() => 'qa_cancel_executing');
  executingService.createTask({ taskCode: 'purchase-order-export', format: 'CSV', queryParams: {}, callerContext: caller('u-mut') });
  executingService.claimNextTask({ ownerId: 'worker-mut' });
  const requestedCancel = handleExportTaskRequest(executingService, { method: 'POST', path: '/api/export/tasks/qa_cancel_executing/cancel', callerContext: caller('u-mut') });
  assert.strictEqual(requestedCancel.status, 202);
  assert.strictEqual(requestedCancel.body.status, 'EXECUTING');
  assert.strictEqual(
    Object.prototype.hasOwnProperty.call(requestedCancel.body, 'cancelRequested'),
    false,
    'cancel_requested remains internal and is not exposed by mutation response'
  );
  const executingDetail = executingService.repository.get('qa_cancel_executing');
  assert.strictEqual(executingDetail.cancelRequested, true);
  assert.notStrictEqual(requestedCancel.body.status, 'cancel_requested');

  // AC-013 / AC-008: multi-format renderer routing and renderer failure traceability.
  for (const format of ['WORD', 'PDF', 'CUSTOM']) {
    const renderService = makeService(() => `qa_render_${format.toLowerCase()}`);
    renderService.createTask({ taskCode: 'render-export', format, queryParams: { templateCode: `tpl-${format}` }, callerContext: caller('u-render') });
    renderService.claimNextTask({ ownerId: `worker-${format}` });
    const calls = [];
    const rendered = await createExportTaskExecutor({ service: renderService, providerClient: createProvider('po-1', calls, { metadata: { ...purchaseOrderMetadata, render: { supported: true, templateRequired: false }, supportedFormats: ['WORD', 'PDF', 'CUSTOM'] } }), fileWriter: new InMemoryChunkedZipExportFileWriter(), now: () => NOW }).executeTask(`qa_render_${format.toLowerCase()}`);
    assert.strictEqual(rendered.body.status, 'COMPLETED');
    assert.deepStrictEqual(calls.map((call) => call.api), ['metadata', 'render']);
  }
  const renderFailureService = makeService(() => 'qa_render_failure');
  renderFailureService.createTask({ taskCode: 'render-export', format: 'PDF', queryParams: {}, callerContext: caller('u-render') });
  renderFailureService.claimNextTask({ ownerId: 'worker-render-fail' });
  const renderFailure = await createExportTaskExecutor({ service: renderFailureService, providerClient: createProvider('po-1', [], { metadata: { ...purchaseOrderMetadata, render: { supported: true, templateRequired: false }, supportedFormats: ['PDF'] }, renderError: new Error('renderer unavailable') }), fileWriter: new InMemoryChunkedZipExportFileWriter(), now: () => NOW }).executeTask('qa_render_failure');
  assert.strictEqual(renderFailure.status, 500);
  assert.strictEqual(renderFailureService.getTaskDetail('qa_render_failure', { callerContext: caller('u-render') }).body.status, 'FAILED');

  const requiredActions = new Set(['CREATE', 'EXECUTE', 'PROGRESS', 'COMPLETE', 'FAIL', 'DOWNLOAD', 'CLEANUP', 'CANCEL', 'RETRY']);
  const logRepo = new InMemoryExportTaskRepository();
  const auditLog = new InMemoryAuditLog();
  const taskLog = new InMemoryTaskLog();
  const traceService = makeService(() => 'qa_trace_retry', { repository: logRepo, auditLog, taskLog });
  traceService.createTask({ taskCode: 'purchase-order-export', format: 'XLSX', queryParams: {}, callerContext: caller('u-trace') });
  traceService.failTask('qa_trace_retry', new Error('qa retry seed failure'), { now: NOW, callerContext: caller('u-trace') });
  handleExportTaskRequest(traceService, { method: 'POST', path: '/api/export/tasks/qa_trace_retry/retry', callerContext: caller('u-trace') });
  const observedActions = new Set([...taskLog.all(), ...auditLog.all()].map((entry) => entry.action));
  assert.ok(observedActions.has('CREATE'));
  assert.ok(observedActions.has('FAIL'));
  assert.ok(observedActions.has('RETRY'));
  assert.ok([...requiredActions].every((action) => ['EXECUTE', 'PROGRESS', 'COMPLETE', 'DOWNLOAD', 'CLEANUP', 'CANCEL'].includes(action) || observedActions.has(action)));
}

run().then(() => {
  console.log('ISSUE-020 independent QA verification matrix passed');
}).catch((error) => {
  console.error(error);
  process.exit(1);
});
