const fs = require('fs');
const path = require('path');
const assert = require('assert');

const contractPath = path.resolve(__dirname, '../../docs/contracts/provider-contract-v1.md');
const contract = fs.readFileSync(contractPath, 'utf8');

function mustContain(text) {
  assert.ok(contract.includes(text), `contract should contain: ${text}`);
}

mustContain('Version: `export-provider.v1`');
mustContain('metadata -> count -> query');
mustContain('metadata -> render');
mustContain('GAP-006 | 已关闭');
mustContain('GAP-007 | 已关闭');
mustContain('provider_gap` / `renderer_failure` / `cancel_requested` 仅作内部测试/分析标签');

const requiredProviderErrors = [
  'INVALID_REQUEST',
  'UNAUTHORIZED_CONTEXT',
  'TASK_DISABLED',
  'SCHEMA_MISMATCH',
  'DATA_TOO_LARGE',
  'QUERY_TIMEOUT',
  'PROVIDER_UNAVAILABLE',
  'QUERY_FAILED',
  'RENDER_UNSUPPORTED',
  'RENDER_FAILED',
  'PROVIDER_UNKNOWN_ERROR',
];

for (const errorCode of requiredProviderErrors) {
  mustContain(errorCode);
}

const purchaseOrderFields = ['orderNo', 'supplierName', 'buyerName', 'orderAmount', 'goodsName', 'signedDate'];
for (const field of purchaseOrderFields) {
  mustContain(`"fieldKey":"${field}"`);
}

console.log('provider-contract-v1 checks passed');
