const assert = require('assert');
const {
  DEFAULT_MAX_QUERY_PARAM_BYTES,
  ExportTaskError,
  InMemoryAuditLog,
  InMemoryExportTaskRepository,
  createExportTaskService,
  handleCreateExportTaskRequest,
} = require('../../src/export/task-service');

function expectExportTaskError(fn, code, status) {
  assert.throws(
    fn,
    (error) => error instanceof ExportTaskError && error.code === code && error.status === status,
    `expected ${code} / ${status}`
  );
}

const fixedNow = () => new Date('2026-05-16T03:12:00.000+08:00');
const registry = {
  'purchase-order-export': {
    taskCode: 'purchase-order-export',
    enabled: true,
    providerVersion: 'export-provider.v1',
    supportedFormats: ['XLSX', 'CSV'],
    limits: { maxQueryParamBytes: DEFAULT_MAX_QUERY_PARAM_BYTES },
  },
  'disabled-export': {
    taskCode: 'disabled-export',
    enabled: false,
    providerVersion: 'export-provider.v1',
    supportedFormats: ['XLSX'],
    limits: { maxQueryParamBytes: DEFAULT_MAX_QUERY_PARAM_BYTES },
  },
};

const repository = new InMemoryExportTaskRepository();
const auditLog = new InMemoryAuditLog();
const service = createExportTaskService({
  registry,
  repository,
  auditLog,
  now: fixedNow,
  idFactory: () => 'task_test_ISSUE_004_001',
});

const response = service.createTask({
  taskCode: 'purchase-order-export',
  format: 'XLSX',
  queryParams: { signedDateStart: '2026-05-01', signedDateEnd: '2026-05-31' },
  callerContext: {
    callerService: 'purchase-service',
    operationSource: 'purchase-order-list',
    requesterType: 'USER',
    operatorId: 'u-10001',
    operatorName: 'Alice',
    tenantId: 'tenant-a',
    roles: ['PURCHASE_EXPORTER'],
    dataScopes: ['buyer:100'],
    traceId: 'trace-issue-004',
  },
});

assert.strictEqual(response.status, 202, 'POST /api/export/tasks should accept async creation');
assert.strictEqual(response.body.taskId, 'task_test_ISSUE_004_001', 'response should include taskId');
assert.strictEqual(response.body.status, 'PENDING', 'response should include PENDING status');
assert.ok(response.elapsedMs < 1000, 'task creation should return within 1 second');

const created = repository.get('task_test_ISSUE_004_001');
assert.ok(created, 'task should be persisted');
assert.strictEqual(created.status, 'PENDING', 'task should be persisted as PENDING');
assert.strictEqual(created.taskCode, 'purchase-order-export', 'taskCode should be persisted');
assert.deepStrictEqual(created.queryParams, { signedDateStart: '2026-05-01', signedDateEnd: '2026-05-31' });
assert.strictEqual(created.callerContext.operatorId, 'u-10001', 'callerContext should be accepted for audit/pass-through');
assert.deepStrictEqual(created.callerContext.roles, ['PURCHASE_EXPORTER'], 'roles are pass-through context');
assert.deepStrictEqual(created.callerContext.dataScopes, ['buyer:100'], 'dataScopes are pass-through context');

const auditEntries = auditLog.all();
assert.strictEqual(auditEntries.length, 1, 'creation should write one audit entry');
assert.deepStrictEqual(
  auditEntries[0],
  {
    taskId: 'task_test_ISSUE_004_001',
    taskCode: 'purchase-order-export',
    action: 'CREATE',
    callerService: 'purchase-service',
    operationSource: 'purchase-order-list',
    operatorId: 'u-10001',
    tenantId: 'tenant-a',
    traceId: 'trace-issue-004',
    createdAt: '2026-05-15T19:12:00.000Z',
  },
  'audit should capture caller context summary'
);

const noAuthHeaderService = createExportTaskService({
  registry,
  now: fixedNow,
  idFactory: () => 'task_without_auth_context',
});
const noAuthHeaderResponse = noAuthHeaderService.createTask({
  taskCode: 'purchase-order-export',
  format: 'CSV',
  queryParams: {},
});
assert.strictEqual(noAuthHeaderResponse.status, 202, 'export service should not require its own auth header/session');
assert.strictEqual(
  noAuthHeaderService.auditLog.all()[0].callerService,
  'unknown',
  'missing callerContext should be audited safely as unknown'
);

const roleScopeService = createExportTaskService({
  registry,
  now: fixedNow,
  idFactory: () => 'task_unknown_role_scope_allowed',
});
assert.strictEqual(
  roleScopeService.createTask({
    taskCode: 'purchase-order-export',
    format: 'XLSX',
    queryParams: {},
    callerContext: {
      roles: ['UNKNOWN_ROLE'],
      tenantId: 'unknown-tenant',
      dataScopes: ['unknown-scope'],
    },
  }).status,
  202,
  'export service must not do service-local role/org/dataScope authorization'
);

expectExportTaskError(
  () => service.createTask({ taskCode: 'missing-export', format: 'XLSX', queryParams: {} }),
  'TASK_NOT_REGISTERED',
  400
);
assert.strictEqual(repository.count(), 1, 'unregistered taskCode should not create invalid task');

expectExportTaskError(
  () => service.createTask({ taskCode: 'disabled-export', format: 'XLSX', queryParams: {} }),
  'TASK_DISABLED',
  409
);
assert.strictEqual(repository.count(), 1, 'disabled taskCode should not create invalid task');

expectExportTaskError(
  () => service.createTask({
    taskCode: 'purchase-order-export',
    format: 'XLSX',
    queryParams: { payload: 'x'.repeat(DEFAULT_MAX_QUERY_PARAM_BYTES + 1) },
  }),
  'QUERY_PARAMS_TOO_LARGE',
  400
);
assert.strictEqual(repository.count(), 1, 'overlong queryParams should not create invalid task');

const httpService = createExportTaskService({
  registry,
  now: fixedNow,
  idFactory: () => 'task_http_route_001',
});
const httpResponse = handleCreateExportTaskRequest(httpService, {
  method: 'POST',
  path: '/api/export/tasks',
  body: {
    taskCode: 'purchase-order-export',
    format: 'XLSX',
    queryParams: {},
  },
});
assert.strictEqual(httpResponse.status, 202, 'POST /api/export/tasks route should create a task');
assert.strictEqual(httpResponse.body.taskId, 'task_http_route_001', 'HTTP route should return taskId');
assert.deepStrictEqual(
  handleCreateExportTaskRequest(httpService, {
    method: 'POST',
    path: '/api/export/tasks',
    body: { taskCode: 'missing-export', queryParams: {} },
  }),
  {
    status: 400,
    body: {
      errorCode: 'TASK_NOT_REGISTERED',
      message: 'taskCode is not registered',
    },
  },
  'HTTP route should map validation errors without creating a task'
);

console.log('export task create API checks passed');
