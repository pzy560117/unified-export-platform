const assert = require('assert');
const {
  DEFAULT_MAX_QUERY_PARAM_BYTES,
  createExportTaskService,
  handleRegistryRequest,
} = require('../../src/export/task-service');

const fixedNow = () => new Date('2026-05-16T04:30:00.000+08:00');
const service = createExportTaskService({
  registry: {},
  now: fixedNow,
  idFactory: () => 'task_registry_enabled_001',
});

const createRegistryResponse = service.registerTaskCode({
  taskCode: 'sales-order-export',
  enabled: true,
  providerVersion: 'export-provider.v1',
  supportedFormats: ['XLSX', 'CSV'],
  limits: { maxQueryParamBytes: DEFAULT_MAX_QUERY_PARAM_BYTES },
  config: {
    subsystem: 'sales',
    route: '/providers/sales-order/export',
    concurrencyLimit: 2,
  },
});
assert.strictEqual(createRegistryResponse.status, 201, 'registry create should return 201');
assert.strictEqual(createRegistryResponse.body.taskCode, 'sales-order-export', 'registry should persist taskCode');
assert.strictEqual(createRegistryResponse.body.enabled, true, 'registry should persist enabled status');
assert.deepStrictEqual(createRegistryResponse.body.config, {
  subsystem: 'sales',
  route: '/providers/sales-order/export',
  concurrencyLimit: 2,
});

assert.deepStrictEqual(
  service.listRegistryEntries().body.items.map((entry) => entry.taskCode),
  ['sales-order-export'],
  'registry query should list registered taskCodes'
);
assert.strictEqual(
  service.getRegistryTask('sales-order-export').body.providerVersion,
  'export-provider.v1',
  'registry query should return provider contract version'
);

assert.deepStrictEqual(
  handleRegistryRequest(service, {
    method: 'POST',
    path: '/api/export/registries',
    body: {
      taskCode: 'inventory-export',
      enabled: false,
      providerVersion: 'export-provider.v1',
      supportedFormats: ['XLSX'],
      config: { subsystem: 'inventory' },
    },
  }).body.taskCode,
  'inventory-export',
  'POST /api/export/registries should create a registry entry'
);
assert.deepStrictEqual(
  handleRegistryRequest(service, {
    method: 'GET',
    path: '/api/export/registries/inventory-export',
  }).body.config,
  { subsystem: 'inventory' },
  'GET /api/export/registries/{taskCode} should query one entry'
);

assert.deepStrictEqual(
  handleRegistryRequest(service, {
    method: 'POST',
    path: '/api/export/registries',
    body: {
      taskCode: 'sales-order-export',
      enabled: true,
      providerVersion: 'export-provider.v1',
      supportedFormats: ['XLSX'],
    },
  }),
  {
    status: 409,
    body: {
      errorCode: 'TASK_CODE_CONFLICT',
      message: 'taskCode already exists',
    },
  },
  'taskCode should be unique'
);

assert.strictEqual(
  service.createTask({
    taskCode: 'sales-order-export',
    format: 'CSV',
    queryParams: {},
  }).status,
  202,
  'registered and enabled taskCode should be allowed to create tasks'
);

const disabled = service.setRegistryEnabled('sales-order-export', false);
assert.strictEqual(disabled.body.enabled, false, 'disable should switch enabled to false');
assert.deepStrictEqual(
  service.getRegistryTask('sales-order-export').body.enabled,
  false,
  'registry query should reflect disabled status'
);
assert.deepStrictEqual(
  handleRegistryRequest(service, {
    method: 'PATCH',
    path: '/api/export/registries/sales-order-export/enabled',
    body: { enabled: true },
  }).body.enabled,
  true,
  'PATCH enabled route should switch taskCode back on'
);

service.setRegistryEnabled('sales-order-export', false);
assert.throws(
  () => service.createTask({
    taskCode: 'sales-order-export',
    format: 'XLSX',
    queryParams: {},
  }),
  (error) => error.code === 'TASK_DISABLED' && error.status === 409,
  'disabled taskCode should return TASK_DISABLED and block task creation'
);
assert.strictEqual(service.repository.count(), 1, 'disabled create should not persist invalid task');

const configSynced = service.syncRegistryConfig('sales-order-export', {
  route: '/providers/sales-order/export/v2',
  concurrencyLimit: 4,
});
assert.deepStrictEqual(
  configSynced.body.config,
  {
    subsystem: 'sales',
    route: '/providers/sales-order/export/v2',
    concurrencyLimit: 4,
  },
  'config sync should merge and persist provider runtime config'
);
assert.deepStrictEqual(
  handleRegistryRequest(service, {
    method: 'PATCH',
    path: '/api/export/registries/sales-order-export/config',
    body: { config: { fileRetentionDays: 15 } },
  }).body.config,
  {
    subsystem: 'sales',
    route: '/providers/sales-order/export/v2',
    concurrencyLimit: 4,
    fileRetentionDays: 15,
  },
  'PATCH config route should keep registry/config read-write consistency'
);

console.log('export registry/config API checks passed');
