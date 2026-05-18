const assert = require('assert');
const {
  InMemoryExportTaskRepository,
  createExportTaskService,
  handleGetExportTaskRequest,
} = require('../../src/export/task-service');

const fixedNow = () => new Date('2026-05-16T03:36:00.000+08:00');

function createSeededService(options = {}) {
  const repository = new InMemoryExportTaskRepository();
  const service = createExportTaskService({
    repository,
    now: fixedNow,
    idFactory: () => 'task_test_ISSUE_005_pending',
    ...options,
  });
  service.createTask({
    taskCode: 'purchase-order-export',
    format: 'XLSX',
    queryParams: { signedDateStart: '2026-05-01' },
    callerContext: {
      callerService: 'purchase-service',
      operationSource: 'purchase-order-list',
      operatorId: 'u-10001',
      tenantId: 'tenant-a',
      roles: ['PURCHASE_EXPORTER'],
      dataScopes: ['buyer:100'],
      traceId: 'trace-issue-005',
    },
  });
  return service;
}

const service = createSeededService();

const pendingDetail = service.getTaskDetail('task_test_ISSUE_005_pending');
assert.deepStrictEqual(
  pendingDetail,
  {
    status: 200,
    body: {
      taskId: 'task_test_ISSUE_005_pending',
      status: 'PENDING',
      totalCount: null,
      processedCount: 0,
      progressPercent: 0,
      errorMessage: null,
    },
  },
  'GET task detail should return status, counts, progress and errorMessage for PENDING tasks'
);

service.repository.update('task_test_ISSUE_005_pending', {
  status: 'EXECUTING',
  totalCount: 100,
  processedCount: 35,
  progressPercent: 35,
  updatedAt: fixedNow().toISOString(),
});
assert.deepStrictEqual(
  service.getTaskDetail('task_test_ISSUE_005_pending').body,
  {
    taskId: 'task_test_ISSUE_005_pending',
    status: 'EXECUTING',
    totalCount: 100,
    processedCount: 35,
    progressPercent: 35,
    errorMessage: null,
  },
  'processing task should expose current progress'
);

service.repository.update('task_test_ISSUE_005_pending', {
  status: 'FAILED',
  totalCount: 100,
  processedCount: 35,
  progressPercent: 35,
  errorMessage: 'provider query failed after retries',
});
assert.deepStrictEqual(
  service.getTaskDetail('task_test_ISSUE_005_pending').body,
  {
    taskId: 'task_test_ISSUE_005_pending',
    status: 'FAILED',
    totalCount: 100,
    processedCount: 35,
    progressPercent: 35,
    errorMessage: 'provider query failed after retries',
  },
  'failed task should expose traceable errorMessage'
);

service.repository.update('task_test_ISSUE_005_pending', {
  status: 'CANCELED',
  totalCount: 100,
  processedCount: 35,
  progressPercent: 35,
  errorMessage: 'canceled by caller',
});
assert.strictEqual(
  service.getTaskDetail('task_test_ISSUE_005_pending').body.status,
  'CANCELED',
  'canceled task should expose formal CANCELED state, not internal cancel_requested'
);

const noAuthHeaderService = createSeededService({ idFactory: () => 'task_without_service_auth' });
assert.strictEqual(
  noAuthHeaderService.getTaskDetail('task_without_service_auth').status,
  200,
  'export service should not require its own auth header/session to query detail'
);
assert.strictEqual(
  noAuthHeaderService.getTaskDetail('task_without_service_auth', {
    callerContext: {
      roles: ['UNKNOWN_ROLE'],
      tenantId: 'unknown-tenant',
      dataScopes: ['unknown-scope'],
    },
  }).status,
  200,
  'roles/tenantId/dataScopes are caller context and must not trigger built-in export-service authz rejection'
);

assert.deepStrictEqual(
  handleGetExportTaskRequest(service, {
    method: 'GET',
    path: '/api/export/tasks/missing-task',
  }),
  {
    status: 404,
    body: {
      errorCode: 'TASK_NOT_FOUND',
      message: 'task not found',
    },
  },
  'unknown taskId should return 404 without leaking task data'
);

const deniedService = createSeededService({
  idFactory: () => 'task_access_denied_001',
  accessPolicy: (task, callerContext) => ({
    allowed: callerContext?.operatorId === 'u-allowed',
    message: 'caller is not allowed to view task',
  }),
});
assert.deepStrictEqual(
  handleGetExportTaskRequest(deniedService, {
    method: 'GET',
    path: '/api/export/tasks/task_access_denied_001',
    callerContext: { operatorId: 'u-denied' },
  }),
  {
    status: 403,
    body: {
      errorCode: 'TASK_ACCESS_DENIED',
      message: 'caller is not allowed to view task',
    },
  },
  'external caller/provider policy denial should return 403 without task detail'
);
assert.strictEqual(
  handleGetExportTaskRequest(deniedService, {
    method: 'GET',
    path: '/api/export/tasks/task_access_denied_001',
    callerContext: { operatorId: 'u-allowed' },
  }).status,
  200,
  'allowed external access decision should return task detail'
);

assert.strictEqual(
  handleGetExportTaskRequest(service, {
    method: 'GET',
    path: '/api/export/tasks/task_test_ISSUE_005_pending',
  }).status,
  200,
  'GET /api/export/tasks/{taskId} route should return detail'
);
assert.strictEqual(
  handleGetExportTaskRequest(service, {
    method: 'GET',
    path: '/api/export/tasks/task_test_ISSUE_005_pending/download',
  }).status,
  404,
  'detail route should not claim download subresource'
);

console.log('export task detail API checks passed');
