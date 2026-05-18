const assert = require('assert');
const {
  InMemoryExportTaskRepository,
  createExportTaskService,
  handleExportTaskRequest,
  handleListExportTasksRequest,
} = require('../../src/export/task-service');

function createHistoryService() {
  const repository = new InMemoryExportTaskRepository();
  let currentNow = new Date('2026-05-16T04:00:00.000+08:00');
  let idSequence = 1;
  const service = createExportTaskService({
    repository,
    now: () => currentNow,
    idFactory: () => `task_history_${String(idSequence++).padStart(3, '0')}`,
  });

  function seedTask(operatorId, createdAt, patch = {}) {
    currentNow = new Date(createdAt);
    const created = service.createTask({
      taskCode: 'purchase-order-export',
      format: 'XLSX',
      queryParams: {},
      callerContext: {
        callerService: 'purchase-service',
        operationSource: 'purchase-order-list',
        operatorId,
        tenantId: 'tenant-a',
      },
    });
    if (Object.keys(patch).length > 0) {
      repository.update(created.body.taskId, {
        ...patch,
        updatedAt: currentNow.toISOString(),
      });
    }
    return created.body.taskId;
  }

  return { service, seedTask };
}

const { service, seedTask } = createHistoryService();
const userAOldTaskId = seedTask('u-10001', '2026-05-15T10:00:00.000+08:00', {
  status: 'COMPLETED',
  totalCount: 10,
  processedCount: 10,
  progressPercent: 100,
});
seedTask('u-20002', '2026-05-15T11:00:00.000+08:00', {
  status: 'FAILED',
  totalCount: 20,
  processedCount: 5,
  progressPercent: 25,
  errorMessage: 'provider query failed',
});
const userANewTaskId = seedTask('u-10001', '2026-05-15T12:00:00.000+08:00', {
  status: 'EXECUTING',
  totalCount: 100,
  processedCount: 40,
  progressPercent: 40,
});

assert.deepStrictEqual(
  service.listTasks({
    page: 1,
    pageSize: 1,
    callerContext: { operatorId: 'u-10001' },
  }).body,
  {
    items: [
      {
        taskId: userANewTaskId,
        taskCode: 'purchase-order-export',
        format: 'XLSX',
        status: 'EXECUTING',
        totalCount: 100,
        processedCount: 40,
        progressPercent: 40,
        errorMessage: null,
        createdAt: '2026-05-15T04:00:00.000Z',
        updatedAt: '2026-05-15T04:00:00.000Z',
      },
    ],
    page: 1,
    pageSize: 1,
    total: 2,
    hasMore: true,
  },
  'normal caller should see only own tasks with pagination metadata'
);

assert.deepStrictEqual(
  service.listTasks({
    page: 2,
    pageSize: 1,
    callerContext: { operatorId: 'u-10001' },
  }).body.items.map((item) => item.taskId),
  [userAOldTaskId],
  'second page should return the next visible own task'
);

assert.deepStrictEqual(
  service.listTasks({
    callerContext: { operatorId: 'u-no-task' },
  }).body,
  {
    items: [],
    page: 1,
    pageSize: 20,
    total: 0,
    hasMore: false,
  },
  'empty visible result should return an empty page instead of an error'
);

const adminList = service.listTasks({
  page: 1,
  pageSize: 10,
  callerContext: {
    operatorId: 'admin-001',
    listVisibility: 'ALL', // assumption: caller explicitly signals already-authorized global/admin visibility per ISSUE-002 boundary.
  },
});
assert.strictEqual(adminList.status, 200, 'admin/global caller should get list response');
assert.strictEqual(adminList.body.total, 3, 'admin/global caller should see all tasks');
assert.deepStrictEqual(
  adminList.body.items.map((item) => item.taskId),
  ['task_history_003', 'task_history_002', 'task_history_001'],
  'history should be ordered by createdAt desc'
);

assert.strictEqual(
  service.listTasks({
    callerContext: {
      operatorId: 'u-10001',
      roles: ['ADMIN'],
      tenantId: 'other-tenant',
      dataScopes: ['all'],
    },
  }).body.total,
  2,
  'roles/tenantId/dataScopes alone must not create built-in export-service admin filtering'
);

assert.deepStrictEqual(
  handleListExportTasksRequest(service, {
    method: 'GET',
    path: '/api/export/tasks',
    query: { page: '1', pageSize: '2' },
    callerContext: { listVisibility: 'ALL' },
  }).body.items.map((item) => item.taskId),
  ['task_history_003', 'task_history_002'],
  'GET /api/export/tasks route should support page/pageSize query values'
);

assert.strictEqual(
  handleExportTaskRequest(service, {
    method: 'GET',
    path: '/api/export/tasks',
    callerContext: { operatorId: 'u-10001' },
  }).status,
  200,
  'unified route should dispatch GET /api/export/tasks to history list'
);

assert.deepStrictEqual(
  handleListExportTasksRequest(service, {
    method: 'GET',
    path: '/api/export/tasks',
    query: { page: '0' },
    callerContext: { operatorId: 'u-10001' },
  }),
  {
    status: 400,
    body: {
      errorCode: 'INVALID_PAGE',
      message: 'page must be an integer between 1 and 1000000',
    },
  },
  'invalid page should return 400'
);

console.log('export task history list API checks passed');
