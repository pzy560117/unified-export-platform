const fs = require('fs');
const path = require('path');
const assert = require('assert');

const sampleDocPath = path.resolve(__dirname, '../../docs/samples/purchase-order-export-sample-v1.md');
const sampleDoc = fs.readFileSync(sampleDocPath, 'utf8');
const {
  PURCHASE_ORDER_TASK_CODE,
  SINGLE_FILE_ROW_LIMIT,
  LARGE_EXPORT_REVIEW_THRESHOLD,
  purchaseOrderFields,
  purchaseOrderMetadata,
  datasetSizes,
  createDatasetDescriptor,
  generatePurchaseOrderRow,
  queryPurchaseOrderDataset,
} = require('../fixtures/purchase-order-sample-fixtures');

function mustContain(text) {
  assert.ok(sampleDoc.includes(text), `sample doc should contain: ${text}`);
}

assert.strictEqual(PURCHASE_ORDER_TASK_CODE, 'purchase-order-export');
assert.strictEqual(purchaseOrderMetadata.cursor.type, 'STABLE_FIELD');
assert.strictEqual(purchaseOrderMetadata.cursor.fieldKey, 'orderNo');
assert.strictEqual(purchaseOrderMetadata.cursor.pageSizeMax, 1000);
assert.strictEqual(SINGLE_FILE_ROW_LIMIT, 20000);
assert.strictEqual(LARGE_EXPORT_REVIEW_THRESHOLD, 100000);

const expectedFieldOrder = [
  'orderNo',
  'supplierName',
  'buyerName',
  'orderAmount',
  'currency',
  'goodsName',
  'quantity',
  'unit',
  'signedDate',
  'orderStatus',
  'supplierContactPhoneMasked',
  'buyerContactPhoneMasked',
  'createdAt',
  'updatedAt',
];
assert.deepStrictEqual(purchaseOrderFields.map((field) => field.fieldKey), expectedFieldOrder);

const expectedHeaders = ['订单编号', '供应商', '采购商', '订单价格', '币种', '货物', '数量', '单位', '签订日期', '订单状态', '供应商联系电话', '采购商联系电话', '创建时间', '更新时间'];
assert.deepStrictEqual(purchaseOrderFields.map((field) => field.header), expectedHeaders);

for (const fieldKey of ['orderNo', 'supplierName', 'buyerName', 'orderAmount', 'goodsName', 'signedDate']) {
  const field = purchaseOrderFields.find((item) => item.fieldKey === fieldKey);
  assert.ok(field, `missing core field: ${fieldKey}`);
  assert.strictEqual(field.required, true, `${fieldKey} should be required`);
}

const sensitiveFields = purchaseOrderFields.filter((field) => field.sensitive);
assert.deepStrictEqual(sensitiveFields.map((field) => field.fieldKey), ['supplierContactPhoneMasked', 'buyerContactPhoneMasked']);
for (const field of sensitiveFields) {
  assert.strictEqual(field.masking, 'PHONE_MASK');
}
assert.ok(!purchaseOrderFields.some((field) => ['supplierContactPhone', 'buyerContactPhone', 'phone'].includes(field.fieldKey)));

assert.deepStrictEqual(datasetSizes, {
  'po-0': 0,
  'po-1': 1,
  'po-20000': 20000,
  'po-20001': 20001,
  'po-100000': 100000,
  'po-100001': 100001,
});

assert.strictEqual(createDatasetDescriptor('po-0').expectedFileStrategy, 'HEADER_ONLY');
assert.strictEqual(createDatasetDescriptor('po-1').expectedFileStrategy, 'SINGLE_FILE');
assert.strictEqual(createDatasetDescriptor('po-20000').expectedFileStrategy, 'SINGLE_FILE');
assert.strictEqual(createDatasetDescriptor('po-20001').expectedFileStrategy, 'SPLIT_ZIP');
assert.strictEqual(createDatasetDescriptor('po-100000').requiresLargeExportControl, false);
assert.strictEqual(createDatasetDescriptor('po-100001').requiresLargeExportControl, true);

const row = generatePurchaseOrderRow(1);
assert.strictEqual(row.orderNo, 'PO-000001');
assert.ok(/^138\*{4}\d{4}$/.test(row.supplierContactPhoneMasked));
assert.ok(/^139\*{4}\d{4}$/.test(row.buyerContactPhoneMasked));
assert.strictEqual(row.supplierContactPhone, undefined);
assert.strictEqual(row.buyerContactPhone, undefined);

const emptyPage = queryPurchaseOrderDataset({ datasetId: 'po-0', pageSize: 1000 });
assert.deepStrictEqual(emptyPage.rows, []);
assert.strictEqual(emptyPage.hasMore, false);
assert.strictEqual(emptyPage.nextCursorToken, undefined);
assert.strictEqual(emptyPage.processedCount, 0);

const firstPage = queryPurchaseOrderDataset({ datasetId: 'po-20001', pageSize: 1000 });
assert.strictEqual(firstPage.rows.length, 1000);
assert.strictEqual(firstPage.hasMore, true);
assert.strictEqual(firstPage.nextCursorToken, 'after:1000');
assert.strictEqual(firstPage.rows[0].orderNo, 'PO-000001');
assert.strictEqual(firstPage.rows[999].orderNo, 'PO-001000');

const lastPage = queryPurchaseOrderDataset({ datasetId: 'po-20001', pageSize: 1000, cursorToken: 'after:20000' });
assert.strictEqual(lastPage.rows.length, 1);
assert.strictEqual(lastPage.hasMore, false);
assert.strictEqual(lastPage.nextCursorToken, undefined);
assert.strictEqual(lastPage.rows[0].orderNo, 'PO-020001');

assert.throws(() => queryPurchaseOrderDataset({ datasetId: 'po-1', pageSize: 1001 }), /pageSize must be between/);

for (const requiredText of [
  'SAMPLE-001',
  'Status: closed for M1',
  '`signedDateFrom`',
  '`supplierKeyword`',
  '`orderNo`',
  '`supplierContactPhoneMasked`',
  '`buyerContactPhoneMasked`',
  '`cursor.fieldKey` | `orderNo`',
  '`po-0` | 0',
  '`po-1` | 1',
  '`po-20000` | 20000',
  '`po-20001` | 20001',
  '`po-100000` | 100000',
  '`po-100001` | 100001',
  '状态矩阵追溯入口',
  'SAMPLE-001 | 已关闭',
]) {
  mustContain(requiredText);
}

console.log('purchase-order sample checks passed');
