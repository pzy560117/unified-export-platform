const assert = require('assert');

const {
  createExportTaskService,
  createExportTaskExecutor,
  InMemoryExportFileWriter,
  ExportTaskError,
  handleExportTaskRequest,
} = require('../../src/export/task-service');
const {
  purchaseOrderMetadata,
  queryPurchaseOrderDataset,
} = require('../fixtures/purchase-order-sample-fixtures');

const fixedNow = () => new Date('2026-05-16T18:00:00.000+08:00');

const callerContext = {
  callerService: 'purchase-service',
  operationSource: 'purchase-order-list',
  operatorId: 'u-18001',
  tenantId: 'tenant-a',
  traceId: 'trace-issue-018',
};

function createService(taskIds) {
  const ids = [...taskIds];
  return createExportTaskService({
    now: fixedNow,
    idFactory: () => ids.shift(),
  });
}

function createTask(service, patch = {}) {
  const created = service.createTask({
    taskCode: 'purchase-order-export',
    format: 'XLSX',
    queryParams: patch.queryParams ?? {},
    callerContext,
  });
  assert.strictEqual(created.status, 202);
  return created.body.taskId;
}

(async () => {
  const cancelService = createService(['task_issue_018_cancel_pending', 'task_issue_018_cancel_failed']);
  const pendingTaskId = createTask(cancelService);
  const canceledPending = cancelService.cancelTask(pendingTaskId, { callerContext });
  assert.strictEqual(canceledPending.status, 200, 'PENDING task should cancel immediately');
  assert.strictEqual(canceledPending.body.status, 'CANCELED');
  assert.strictEqual(cancelService.getTaskDetail(pendingTaskId, { callerContext }).body.status, 'CANCELED');
  assert.deepStrictEqual(
    cancelService.listTaskLogs(pendingTaskId, { callerContext }).body.items.map((entry) => entry.action),
    ['CREATE', 'CANCEL'],
    'cancel should be traceable'
  );

  const failedTaskId = createTask(cancelService);
  cancelService.failTask(failedTaskId, new ExportTaskError('PROVIDER_QUERY_FAILED', 500, 'query failed'), { now: fixedNow(), callerContext });
  const canceledFailed = handleExportTaskRequest(cancelService, {
    method: 'POST',
    path: `/api/export/tasks/${failedTaskId}/cancel`,
    callerContext,
  });
  assert.strictEqual(canceledFailed.status, 200, 'FAILED task should cancel through API handler');
  assert.strictEqual(canceledFailed.body.status, 'CANCELED');

  const retryService = createService(['task_issue_018_retry_failed']);
  const retryTaskId = createTask(retryService);
  retryService.failTask(retryTaskId, new ExportTaskError('OSS_UPLOAD_FAILED', 500, 'oss upload failed'), { now: fixedNow(), callerContext });
  const retried = handleExportTaskRequest(retryService, {
    method: 'POST',
    path: `/api/export/tasks/${retryTaskId}/retry`,
    callerContext,
  });
  assert.strictEqual(retried.status, 200, 'FAILED task should retry as the same task returning to PENDING');
  assert.strictEqual(retried.body.status, 'PENDING');
  const retryDetail = retryService.getTaskDetail(retryTaskId, { callerContext }).body;
  assert.strictEqual(retryDetail.status, 'PENDING');
  assert.strictEqual(retryDetail.errorMessage, null, 'retry should clear previous error message');
  assert.strictEqual(retryDetail.processedCount, 0, 'retry should reset processed progress');
  assert.deepStrictEqual(
    retryService.listTaskLogs(retryTaskId, { callerContext }).body.items.map((entry) => entry.action),
    ['CREATE', 'FAIL', 'RETRY'],
    'manual retry should be traceable'
  );
  const claimAfterRetry = retryService.claimNextTask({ ownerId: 'worker-issue-018' });
  assert.strictEqual(claimAfterRetry.status, 200, 'retried task should be schedulable again');
  assert.strictEqual(claimAfterRetry.body.taskId, retryTaskId);

  const invalidCancel = retryService.cancelTask(retryTaskId, { callerContext });
  assert.strictEqual(invalidCancel.status, 202, 'EXECUTING cancellation should request batch-boundary closure');
  assert.strictEqual(invalidCancel.body.status, 'EXECUTING', 'cancel_requested must not become an external status');
  assert.strictEqual(
    Object.prototype.hasOwnProperty.call(invalidCancel.body, 'cancelRequested'),
    false,
    'cancel_requested must remain internal and should not be exposed by mutation response'
  );
  assert.strictEqual(retryService.getTaskDetail(retryTaskId, { callerContext }).body.status, 'EXECUTING');
  assert.strictEqual(handleExportTaskRequest(retryService, {
    method: 'POST',
    path: `/api/export/tasks/${retryTaskId}/retry`,
    callerContext,
  }).status, 409, 'EXECUTING task must not retry directly');

  const completedService = createService(['task_issue_018_completed']);
  const completedTaskId = createTask(completedService);
  completedService.completeTask(completedTaskId, { now: fixedNow(), callerContext });
  const completedRetry = completedService.retryTask(completedTaskId, { callerContext });
  assert.strictEqual(completedRetry.status, 409, 'COMPLETED must not retry as same task');
  assert.strictEqual(completedRetry.body.errorCode, 'INVALID_TASK_STATE');
  assert.strictEqual(completedService.cancelTask(completedTaskId, { callerContext }).status, 409, 'COMPLETED must not cancel');

  const executingService = createService(['task_issue_018_cancel_requested']);
  const executingTaskId = createTask(executingService, { queryParams: { datasetId: 'po-20001' } });
  assert.strictEqual(executingService.claimNextTask({ ownerId: 'worker-issue-018' }).status, 200);
  const requested = executingService.cancelTask(executingTaskId, { callerContext });
  assert.strictEqual(requested.status, 202);
  assert.strictEqual(requested.body.status, 'EXECUTING');
  assert.strictEqual(
    Object.prototype.hasOwnProperty.call(requested.body, 'cancelRequested'),
    false,
    'cancel_requested must remain internal and should not be exposed by mutation response'
  );

  const executor = createExportTaskExecutor({
    service: executingService,
    providerClient: {
      async metadata() {
        return purchaseOrderMetadata;
      },
      async count() {
        return { countMode: 'EXACT', totalCount: 2, snapshotToken: 'snap-issue-018' };
      },
      async query(request) {
        return queryPurchaseOrderDataset({ datasetId: 'po-20001', pageSize: request.pageSize, cursorToken: request.cursorToken });
      },
    },
    fileWriter: new InMemoryExportFileWriter(),
    now: fixedNow,
  });
  const executionResult = await executor.executeTask(executingTaskId, { pageSize: 1 });
  assert.strictEqual(executionResult.status, 200, 'EXECUTING cancel request should close at a batch boundary');
  assert.strictEqual(executionResult.body.status, 'CANCELED');
  assert.strictEqual(executingService.getTaskDetail(executingTaskId, { callerContext }).body.status, 'CANCELED');
  const executingActions = executingService.listTaskLogs(executingTaskId, { callerContext }).body.items.map((entry) => entry.action);
  assert.ok(executingActions.includes('CANCEL'), 'executing cancel request and closure should be logged as cancel lifecycle events');

  console.log('export task cancel/retry state machine checks passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
