const assert = require('assert');
const {
  ExportTaskError,
  InMemoryExportTaskRepository,
  createExportTaskService,
} = require('../../src/export/task-service');

const fixedNow = () => new Date('2026-05-16T11:20:00.000+08:00');
const callerContext = {
  callerService: 'purchase-service',
  operationSource: 'purchase-order-list',
  operatorId: 'u-10001',
  tenantId: 'tenant-a',
  roles: ['PURCHASE_EXPORTER'],
  dataScopes: ['buyer:100'],
  traceId: 'trace-issue-018',
};

function createService(idFactory = () => 'task_issue_018') {
  const repository = new InMemoryExportTaskRepository();
  return createExportTaskService({ repository, now: fixedNow, idFactory });
}

function createPendingTask(service, overrides = {}) {
  const response = service.createTask({
    taskCode: 'purchase-order-export',
    format: 'XLSX',
    queryParams: { signedDateStart: '2026-05-01' },
    callerContext,
  });
  if (Object.keys(overrides).length > 0) {
    service.repository.update(response.body.taskId, overrides);
  }
  return response.body.taskId;
}

function expectExportTaskError(fn, code, status) {
  assert.throws(
    fn,
    (error) => error instanceof ExportTaskError && error.code === code && error.status === status,
    `expected ${code} / ${status}`
  );
}

const pendingCancelService = createService(() => 'task_issue_018_pending_cancel');
const pendingCancelTaskId = createPendingTask(pendingCancelService);
const pendingCancel = pendingCancelService.cancelTask(pendingCancelTaskId, { callerContext, now: fixedNow() });
assert.strictEqual(pendingCancel.status, 200, 'PENDING cancel should complete synchronously');
assert.strictEqual(pendingCancel.body.status, 'CANCELED');
assert.strictEqual(
  Object.prototype.hasOwnProperty.call(pendingCancel.body, 'cancelRequested'),
  false,
  'cancel_requested must remain internal and should not be exposed after final cancel'
);
assert.strictEqual(
  pendingCancelService.getTaskDetail(pendingCancelTaskId).body.status,
  'CANCELED',
  'detail API should expose formal CANCELED state'
);
assert.ok(
  pendingCancelService.listTaskLogs(pendingCancelTaskId).body.items.some((entry) => entry.action === 'CANCEL' && entry.status === 'CANCELED'),
  'cancel should be traceable in task logs'
);

const failedCancelService = createService(() => 'task_issue_018_failed_cancel');
const failedCancelTaskId = createPendingTask(failedCancelService, {
  status: 'FAILED',
  errorCode: 'PROVIDER_QUERY_FAILED',
  errorMessage: 'provider failed',
});
assert.strictEqual(failedCancelService.cancelTask(failedCancelTaskId, { callerContext }).body.status, 'CANCELED', 'FAILED task should be cancelable');

const executingCancelService = createService(() => 'task_issue_018_executing_cancel');
const executingTaskId = createPendingTask(executingCancelService, {
  status: 'EXECUTING',
  lockOwnerId: 'worker-1',
  lockAcquiredAt: fixedNow().toISOString(),
  lockExpiresAt: new Date('2026-05-16T11:25:00.000+08:00').toISOString(),
});
const executingCancel = executingCancelService.cancelTask(executingTaskId, { callerContext });
assert.strictEqual(executingCancel.status, 202, 'EXECUTING cancel should request batch-boundary settlement');
assert.strictEqual(executingCancel.body.status, 'EXECUTING', 'EXECUTING cancel should not expose cancel_requested as status');
assert.strictEqual(
  Object.prototype.hasOwnProperty.call(executingCancel.body, 'cancelRequested'),
  false,
  'cancel_requested must remain internal and should not be exposed by mutation response'
);
const settledCancel = executingCancelService.settleCanceledExecutingTask(executingCancel.body, { callerContext, boundary: 'page' });
assert.strictEqual(settledCancel.status, 200);
assert.strictEqual(settledCancel.body.status, 'CANCELED', 'batch boundary settlement should formalize CANCELED');
assert.strictEqual(settledCancel.body.cancelRequested, false);

const failedRetryService = createService(() => 'task_issue_018_failed_retry');
const failedRetryTaskId = createPendingTask(failedRetryService, {
  status: 'FAILED',
  totalCount: 100,
  processedCount: 25,
  progressPercent: 25,
  errorCode: 'PROVIDER_QUERY_FAILED',
  errorMessage: 'provider failed',
});
const failedRetry = failedRetryService.retryTask(failedRetryTaskId, { callerContext });
assert.strictEqual(failedRetry.status, 200);
assert.strictEqual(failedRetry.body.status, 'PENDING', 'FAILED retry should enqueue the same task as PENDING');
assert.strictEqual(failedRetryService.getTaskDetail(failedRetryTaskId).body.errorMessage, null);
assert.strictEqual(failedRetryService.getTaskDetail(failedRetryTaskId).body.processedCount, 0);
assert.ok(
  failedRetryService.listTaskLogs(failedRetryTaskId).body.items.some((entry) => entry.action === 'RETRY' && entry.details.fromStatus === 'FAILED'),
  'retry should be traceable in task logs'
);

const pendingRetryService = createService(() => 'task_issue_018_pending_retry');
const pendingRetryTaskId = createPendingTask(pendingRetryService);
const pendingRetry = pendingRetryService.retryTask(pendingRetryTaskId, { callerContext });
assert.strictEqual(pendingRetry.status, 200);
assert.strictEqual(pendingRetry.body.status, 'PENDING', 'PENDING retry should remain queued');
assert.strictEqual(pendingRetryService.getTaskDetail(pendingRetryTaskId).body.status, 'PENDING');

const completedService = createService(() => 'task_issue_018_completed_illegal');
const completedTaskId = createPendingTask(completedService, { status: 'COMPLETED' });
expectExportTaskError(
  () => {
    const response = completedService.cancelTask(completedTaskId, { callerContext });
    if (response.status >= 400) {
      throw new ExportTaskError(response.body.errorCode, response.status, response.body.message, response.body);
    }
  },
  'INVALID_TASK_STATE',
  409
);
expectExportTaskError(
  () => {
    const response = completedService.retryTask(completedTaskId, { callerContext });
    if (response.status >= 400) {
      throw new ExportTaskError(response.body.errorCode, response.status, response.body.message, response.body);
    }
  },
  'INVALID_TASK_STATE',
  409
);

console.log('export cancel/retry state machine checks passed');
