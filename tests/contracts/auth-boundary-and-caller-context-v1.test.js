const fs = require('fs');
const path = require('path');
const assert = require('assert');

const contractPath = path.resolve(__dirname, '../../docs/contracts/auth-boundary-and-caller-context-v1.md');
const readmePath = path.resolve(__dirname, '../../docs/contracts/README.md');
const contract = fs.readFileSync(contractPath, 'utf8');
const readme = fs.readFileSync(readmePath, 'utf8');

function mustContain(text) {
  assert.ok(contract.includes(text), `auth boundary contract should contain: ${text}`);
}

function mustNotContain(text) {
  assert.ok(!contract.includes(text), `auth boundary contract should not contain: ${text}`);
}

function createExportTask(input) {
  // Given 调用方已在自身服务完成认证或选择不传上下文
  // When 调用导出服务创建任务
  // Then 导出服务只校验任务注册/参数形态，不要求自身认证凭据
  assert.ok(input.taskCode, 'taskCode is required');
  assert.ok(input.format, 'format is required');
  assert.ok(Object.prototype.hasOwnProperty.call(input, 'queryParams'), 'queryParams is required');

  const audit = {
    action: 'CREATE',
    taskCode: input.taskCode,
    callerService: input.callerContext?.callerService ?? 'unknown',
    operationSource: input.callerContext?.operationSource ?? 'unknown',
    operatorId: input.callerContext?.operatorId ?? 'unknown',
    tenantId: input.callerContext?.tenantId ?? 'unknown',
    traceId: input.callerContext?.traceId ?? 'unknown',
  };

  return {
    status: 202,
    taskId: 'task-test-001',
    audit,
    providerPayload: {
      taskCode: input.taskCode,
      queryParams: input.queryParams,
      callerContext: input.callerContext,
    },
  };
}

mustContain('Version: `auth-boundary-and-caller-context.v1`');
mustContain('导出服务不要求自身认证头');
mustContain('认证由调用方/其他服务自行提供');
mustContain('`callerContext` 是可选对象');
mustContain('缺失时，导出服务不得因“未提供自身认证凭据”拒绝请求');
mustContain('`callerService`');
mustContain('`operationSource`');
mustContain('`operatorId`');
mustContain('`tenantId`');
mustContain('`roles`');
mustContain('`dataScopes`');
mustContain('不得作为导出服务内置鉴权依据');
mustContain('不得根据内置 `role`、`org`、`dataScope` 规则拒绝');
mustContain('模拟 `callerContext`');
mustContain('跳过导出服务自身认证校验');
mustContain('审计日志不得记录密钥、token、cookie、私钥或完整敏感凭据');
mustContain('AUTH-001 | 已关闭');

mustNotContain('导出服务必须验证用户 token');
mustNotContain('导出服务必须校验 session');
mustNotContain('导出服务根据角色拒绝');
mustNotContain('导出服务根据组织拒绝');
mustNotContain('导出服务根据数据范围拒绝');

assert.ok(
  readme.includes('auth-boundary-and-caller-context-v1.md'),
  'contracts README should link auth boundary contract'
);

const withoutCallerContext = createExportTask({
  taskCode: 'purchase-order-export',
  format: 'XLSX',
  queryParams: {},
});
assert.strictEqual(withoutCallerContext.status, 202, 'callerContext should be optional');
assert.strictEqual(withoutCallerContext.audit.callerService, 'unknown', 'missing callerService should audit as unknown');
assert.strictEqual(withoutCallerContext.providerPayload.callerContext, undefined, 'missing callerContext should remain absent');

const withCallerContext = createExportTask({
  taskCode: 'purchase-order-export',
  format: 'XLSX',
  queryParams: { signedDateStart: '2026-05-01' },
  callerContext: {
    callerService: 'purchase-service',
    operationSource: 'purchase-order-list',
    requesterType: 'USER',
    operatorId: 'u-10001',
    operatorName: 'Alice',
    tenantId: 'tenant-a',
    roles: ['PURCHASE_EXPORTER'],
    dataScopes: ['buyer:100'],
    traceId: 'trace-001',
  },
});
assert.strictEqual(withCallerContext.status, 202, 'callerContext should not trigger export-service auth checks');
assert.strictEqual(withCallerContext.audit.callerService, 'purchase-service', 'callerService should be auditable');
assert.strictEqual(withCallerContext.audit.operationSource, 'purchase-order-list', 'operationSource should be auditable');
assert.strictEqual(withCallerContext.audit.operatorId, 'u-10001', 'operatorId should be auditable');
assert.deepStrictEqual(
  withCallerContext.providerPayload.callerContext.roles,
  ['PURCHASE_EXPORTER'],
  'roles should be pass-through context, not service-local authorization rules'
);
assert.deepStrictEqual(
  withCallerContext.providerPayload.callerContext.dataScopes,
  ['buyer:100'],
  'dataScopes should be pass-through context, not service-local authorization rules'
);

const unknownRoleAndScope = createExportTask({
  taskCode: 'purchase-order-export',
  format: 'XLSX',
  queryParams: {},
  callerContext: {
    callerService: 'external-service',
    roles: ['UNKNOWN_ROLE'],
    tenantId: 'unknown-tenant',
    dataScopes: ['unknown-scope'],
  },
});
assert.strictEqual(
  unknownRoleAndScope.status,
  202,
  'export service must not require role/org/dataScope service-local permission decisions'
);

console.log('auth-boundary-and-caller-context-v1 checks passed');
