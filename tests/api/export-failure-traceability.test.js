const assert = require('assert');

const {
  createExportTaskService,
  createExportTaskExecutor,
  InMemoryExportFileWriter,
  ExportTaskError,
} = require('../../src/export/task-service');
const {
  purchaseOrderMetadata,
  queryPurchaseOrderDataset,
} = require('../fixtures/purchase-order-sample-fixtures');

const fixedNow = () => new Date('2026-05-16T06:00:00.000+08:00');

function createExecutingTask(service, taskId = 'task_issue_013') {
  service.createTask({
    taskCode: 'purchase-order-export',
    format: 'XLSX',
    queryParams: { datasetId: 'po-1' },
    callerContext: {
      callerService: 'purchase-service',
      operationSource: 'purchase-order-list',
      operatorId: 'u-13001',
      tenantId: 'tenant-a',
      traceId: `trace-${taskId}`,
    },
  });
  const claim = service.claimNextTask({ ownerId: 'worker-issue-013' });
  assert.strictEqual(claim.status, 200);
  return claim.body.taskId;
}

(async () => {
  const retryService = createExportTaskService({
    now: fixedNow,
    idFactory: () => 'task_issue_013_provider_retry_failure',
  });
  const retryTaskId = createExecutingTask(retryService, 'provider_retry_failure');
  const queryRequests = [];
  const retryExecutor = createExportTaskExecutor({
    service: retryService,
    providerClient: {
      async metadata() {
        return purchaseOrderMetadata;
      },
      async count() {
        return { countMode: 'EXACT', totalCount: 1, snapshotToken: 'snap-issue-013' };
      },
      async query(request) {
        queryRequests.push(request);
        throw new ExportTaskError('PROVIDER_QUERY_FAILED', 500, 'provider query failed after retries token=raw-secret', {
          retryable: true,
          providerTraceId: 'provider-trace-013',
          authorization: 'Bearer raw-secret',
        });
      },
    },
    fileWriter: new InMemoryExportFileWriter(),
    now: fixedNow,
  });

  const retryFailed = await retryExecutor.executeTask(retryTaskId, { pageSize: 1000 });
  assert.strictEqual(retryFailed.status, 500);
  assert.strictEqual(retryFailed.body.errorCode, 'PROVIDER_QUERY_FAILED');
  assert.strictEqual(retryFailed.body.message, 'provider query failed after retries token=[REDACTED]');
  assert.strictEqual(queryRequests.length, 3, 'query should follow the configured retry attempts before final failure');
  assert.ok(queryRequests.every((request) => request.requestId === queryRequests[0].requestId), 'retry attempts must keep the same requestId');
  assert.ok(queryRequests.every((request) => request.cursorToken === null), 'retry attempts must keep the same cursorToken');
  assert.ok(queryRequests.every((request) => request.snapshotToken === 'snap-issue-013'), 'retry attempts must keep the same snapshotToken');

  const retryLogs = retryService.listTaskLogs(retryTaskId, {}).body.items;
  const retryEvents = retryLogs.filter((entry) => entry.action === 'RETRY');
  assert.strictEqual(retryEvents.length, 2, 'retry pre-records should be traceable before final failure');
  assert.deepStrictEqual(retryEvents.map((entry) => entry.details.attempt), [2, 3]);
  assert.strictEqual(retryEvents[0].details.authorization, '[REDACTED]', 'retry details should redact sensitive provider metadata');
  const failEvent = retryLogs.find((entry) => entry.action === 'FAIL');
  assert.strictEqual(failEvent.status, 'FAILED');
  assert.strictEqual(failEvent.errorMessage, 'provider query failed after retries token=[REDACTED]');
  assert.strictEqual(failEvent.details.errorCode, 'PROVIDER_QUERY_FAILED');
  assert.strictEqual(failEvent.details.authorization, '[REDACTED]', 'failure details should redact sensitive provider metadata');
  assert.strictEqual(retryService.getTaskDetail(retryTaskId, {}).body.status, 'FAILED');

  const uploadService = createExportTaskService({
    now: fixedNow,
    idFactory: () => 'task_issue_013_oss_upload_failure',
  });
  const uploadTaskId = createExecutingTask(uploadService, 'oss_upload_failure');
  const uploadExecutor = createExportTaskExecutor({
    service: uploadService,
    providerClient: {
      async metadata() {
        return purchaseOrderMetadata;
      },
      async count() {
        return { countMode: 'EXACT', totalCount: 1, snapshotToken: 'snap-upload' };
      },
      async query(request) {
        return queryPurchaseOrderDataset({ datasetId: 'po-1', pageSize: request.pageSize, cursorToken: request.cursorToken });
      },
    },
    fileWriter: new InMemoryExportFileWriter(),
    storageClient: {
      async upload() {
        throw new ExportTaskError('OSS_UPLOAD_FAILED', 500, 'oss upload failed secret=oss-secret', {
          bucket: 'export-bucket',
          accessToken: 'oss-token',
        });
      },
    },
    now: fixedNow,
  });

  const uploadFailed = await uploadExecutor.executeTask(uploadTaskId, { pageSize: 1000 });
  assert.strictEqual(uploadFailed.status, 500);
  assert.strictEqual(uploadFailed.body.errorCode, 'OSS_UPLOAD_FAILED');
  assert.strictEqual(uploadFailed.body.message, 'oss upload failed secret=[REDACTED]');
  const uploadDetail = uploadService.getTaskDetail(uploadTaskId, {}).body;
  assert.strictEqual(uploadDetail.status, 'FAILED');
  assert.strictEqual(uploadDetail.errorMessage, 'oss upload failed secret=[REDACTED]');
  const uploadFailEvent = uploadService.listTaskLogs(uploadTaskId, {}).body.items.find((entry) => entry.action === 'FAIL');
  assert.strictEqual(uploadFailEvent.details.errorCode, 'OSS_UPLOAD_FAILED');
  assert.strictEqual(uploadFailEvent.details.failedPhase, 'oss-upload');
  assert.strictEqual(uploadFailEvent.details.accessToken, '[REDACTED]', 'OSS upload failure details should redact credentials');

  console.log('export failure traceability checks passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
