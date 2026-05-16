const assert = require('assert');
const {
  InMemoryTaskLog,
  createExportTaskService,
  handleTaskLogRequest,
} = require('../../src/export/task-service');

const fixedNow = () => new Date('2026-05-16T05:00:00.000+08:00');
const service = createExportTaskService({
  now: fixedNow,
  idFactory: () => 'task_test_ISSUE_008_001',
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
    traceId: 'trace-issue-008',
  },
});

assert.deepStrictEqual(
  service.taskLog.listByTaskId('task_test_ISSUE_008_001'),
  [
    {
      taskId: 'task_test_ISSUE_008_001',
      taskCode: 'purchase-order-export',
      action: 'CREATE',
      status: 'PENDING',
      message: 'export task created',
      errorMessage: null,
      callerService: 'purchase-service',
      operationSource: 'purchase-order-list',
      operatorId: 'u-10001',
      tenantId: 'tenant-a',
      traceId: 'trace-issue-008',
      createdAt: '2026-05-15T21:00:00.000Z',
      details: {},
    },
  ],
  'task creation should write a task log entry with key operator and time'
);

const lifecycleEvents = [
  ['EXECUTE', { status: 'EXECUTING', message: 'worker picked task' }],
  ['FAIL', { status: 'FAILED', errorMessage: 'provider query failed after retries' }],
  ['DOWNLOAD', { status: 'COMPLETED', message: 'signed url issued' }],
  ['CANCEL', { status: 'CANCELED', message: 'caller requested cancel' }],
  ['RETRY', { status: 'PENDING', message: 'retry enqueued' }],
];

for (const [action, patch] of lifecycleEvents) {
  const response = service.recordTaskEvent('task_test_ISSUE_008_001', {
    action,
    ...patch,
    callerContext: {
      callerService: 'purchase-service',
      operationSource: 'purchase-order-list',
      operatorId: 'u-10001',
      tenantId: 'tenant-a',
      traceId: `trace-issue-008-${action.toLowerCase()}`,
    },
    details: {
      batchNo: 1,
      accessToken: 'should-not-be-logged',
      nested: { cookie: 'should-not-be-logged', safe: 'ok' },
    },
  });
  assert.strictEqual(response.status, 201, `${action} event should be accepted`);
}

const taskLogEntries = service.taskLog.listByTaskId('task_test_ISSUE_008_001');
assert.deepStrictEqual(
  taskLogEntries.map((entry) => entry.action),
  ['CREATE', 'EXECUTE', 'FAIL', 'DOWNLOAD', 'CANCEL', 'RETRY'],
  'AC-010 lifecycle actions should be traceable in task log'
);
assert.strictEqual(taskLogEntries[2].errorMessage, 'provider query failed after retries', 'failure reason should be recorded');
assert.strictEqual(taskLogEntries[2].operatorId, 'u-10001', 'key operator should be recorded');
assert.strictEqual(taskLogEntries[2].createdAt, '2026-05-15T21:00:00.000Z', 'event time should be recorded');
assert.strictEqual(taskLogEntries[1].details.accessToken, '[REDACTED]', 'token-like metadata should be redacted');
assert.strictEqual(taskLogEntries[1].details.nested.cookie, '[REDACTED]', 'cookie-like nested metadata should be redacted');
assert.strictEqual(taskLogEntries[1].details.nested.safe, 'ok', 'safe metadata may be retained');

const auditEntries = service.auditLog.all();
assert.deepStrictEqual(
  auditEntries.map((entry) => entry.action),
  ['CREATE', 'EXECUTE', 'FAIL', 'DOWNLOAD', 'CANCEL', 'RETRY'],
  'audit log should include key lifecycle actions'
);
assert.strictEqual(auditEntries[2].errorMessage, 'provider query failed after retries', 'audit log should keep failure reason summary');

assert.deepStrictEqual(
  handleTaskLogRequest(service, {
    method: 'GET',
    path: '/api/export/tasks/task_test_ISSUE_008_001/logs',
  }).body.items.map((entry) => entry.action),
  ['CREATE', 'EXECUTE', 'FAIL', 'DOWNLOAD', 'CANCEL', 'RETRY'],
  'task log route should expose task-scoped trace entries'
);

assert.deepStrictEqual(
  handleTaskLogRequest(service, {
    method: 'POST',
    path: '/api/export/tasks/task_test_ISSUE_008_001/logs',
    body: { action: 'EXECUTE', status: 'EXECUTING' },
  }),
  {
    status: 404,
    body: {
      errorCode: 'NOT_FOUND',
      message: 'route not found',
    },
  },
  'task log route is read-only foundation and should not create new write API surface'
);

const standaloneTaskLog = new InMemoryTaskLog();
standaloneTaskLog.append({ taskId: 'task-2', taskCode: 'purchase-order-export', action: 'EXECUTE', createdAt: '2026-05-15T21:00:00.000Z' });
standaloneTaskLog.append({ taskId: 'task-1', taskCode: 'purchase-order-export', action: 'CREATE', createdAt: '2026-05-15T20:00:00.000Z' });
assert.deepStrictEqual(standaloneTaskLog.listByTaskId('task-1').map((entry) => entry.action), ['CREATE'], 'task log should support task-scoped lookup');

console.log('export task log and audit checks passed');
