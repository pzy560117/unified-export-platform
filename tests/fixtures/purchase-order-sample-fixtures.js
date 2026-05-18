const assert = require('assert');

const PURCHASE_ORDER_TASK_CODE = 'purchase-order-export';
const PURCHASE_ORDER_SCHEMA_VERSION = 'purchase-order.v1';
const SNAPSHOT_TOKEN = 'po-snapshot-v1';
const SINGLE_FILE_ROW_LIMIT = 20000;
const LARGE_EXPORT_REVIEW_THRESHOLD = 100000;

const purchaseOrderQueryConditions = [
  { key: 'signedDateFrom', type: 'date', required: false },
  { key: 'signedDateTo', type: 'date', required: false },
  { key: 'supplierKeyword', type: 'string', required: false, maxLength: 100 },
  { key: 'buyerKeyword', type: 'string', required: false, maxLength: 100 },
  { key: 'goodsKeyword', type: 'string', required: false, maxLength: 100 },
  { key: 'orderStatus', type: 'string[]', required: false, allowedValues: ['DRAFT', 'SIGNED', 'FULFILLING', 'CLOSED', 'CANCELED'] },
  { key: 'minOrderAmount', type: 'decimal', required: false },
  { key: 'maxOrderAmount', type: 'decimal', required: false },
  { key: 'includeCanceled', type: 'boolean', required: false, default: false },
];

const purchaseOrderFields = [
  { fieldKey: 'orderNo', header: '订单编号', type: 'STRING', required: true, sensitive: false, masking: 'NONE' },
  { fieldKey: 'supplierName', header: '供应商', type: 'STRING', required: true, sensitive: false, masking: 'NONE' },
  { fieldKey: 'buyerName', header: '采购商', type: 'STRING', required: true, sensitive: false, masking: 'NONE' },
  { fieldKey: 'orderAmount', header: '订单价格', type: 'DECIMAL', required: true, sensitive: false, masking: 'NONE' },
  { fieldKey: 'currency', header: '币种', type: 'STRING', required: true, sensitive: false, masking: 'NONE' },
  { fieldKey: 'goodsName', header: '货物', type: 'STRING', required: true, sensitive: false, masking: 'NONE' },
  { fieldKey: 'quantity', header: '数量', type: 'DECIMAL', required: false, sensitive: false, masking: 'NONE' },
  { fieldKey: 'unit', header: '单位', type: 'STRING', required: false, sensitive: false, masking: 'NONE' },
  { fieldKey: 'signedDate', header: '签订日期', type: 'DATE', required: true, sensitive: false, masking: 'NONE' },
  { fieldKey: 'orderStatus', header: '订单状态', type: 'STRING', required: true, sensitive: false, masking: 'NONE' },
  { fieldKey: 'supplierContactPhoneMasked', header: '供应商联系电话', type: 'STRING', required: false, sensitive: true, masking: 'PHONE_MASK' },
  { fieldKey: 'buyerContactPhoneMasked', header: '采购商联系电话', type: 'STRING', required: false, sensitive: true, masking: 'PHONE_MASK' },
  { fieldKey: 'createdAt', header: '创建时间', type: 'DATETIME', required: false, sensitive: false, masking: 'NONE' },
  { fieldKey: 'updatedAt', header: '更新时间', type: 'DATETIME', required: false, sensitive: false, masking: 'NONE' },
];

const purchaseOrderMetadata = {
  taskCode: PURCHASE_ORDER_TASK_CODE,
  schemaVersion: PURCHASE_ORDER_SCHEMA_VERSION,
  supportedFormats: ['XLSX', 'CSV'],
  fields: purchaseOrderFields,
  cursor: { type: 'STABLE_FIELD', fieldKey: 'orderNo', pageSizeMax: 1000 },
  limits: {
    maxQueryParamBytes: 65536,
    maxRowsPerRequest: 1000,
    singleFileRowLimit: SINGLE_FILE_ROW_LIMIT,
    largeExportReviewThreshold: LARGE_EXPORT_REVIEW_THRESHOLD,
  },
  queryConditions: purchaseOrderQueryConditions,
};

const datasetSizes = Object.freeze({
  'po-0': 0,
  'po-1': 1,
  'po-20000': 20000,
  'po-20001': 20001,
  'po-100000': 100000,
  'po-100001': 100001,
});

function padOrderNo(index) {
  return `PO-${String(index).padStart(6, '0')}`;
}

function maskPhone(seed, prefix) {
  const tail = String(seed % 10000).padStart(4, '0');
  return `${prefix}****${tail}`;
}

function generatePurchaseOrderRow(index) {
  assert.ok(Number.isInteger(index) && index >= 1, 'index must be a positive integer');
  const day = ((index - 1) % 28) + 1;
  const month = (((index - 1) % 12) + 1).toString().padStart(2, '0');
  const statusValues = ['SIGNED', 'FULFILLING', 'CLOSED', 'DRAFT', 'CANCELED'];
  return {
    orderNo: padOrderNo(index),
    supplierName: `供应商-${((index - 1) % 50) + 1}`,
    buyerName: `采购商-${((index - 1) % 20) + 1}`,
    orderAmount: Number((1000 + index * 3.17).toFixed(2)),
    currency: 'CNY',
    goodsName: `货物-${((index - 1) % 100) + 1}`,
    quantity: Number((((index - 1) % 500) + 1.123).toFixed(3)),
    unit: index % 2 === 0 ? '件' : '吨',
    signedDate: `2026-${month}-${String(day).padStart(2, '0')}`,
    orderStatus: statusValues[(index - 1) % statusValues.length],
    supplierContactPhoneMasked: maskPhone(index, '138'),
    buyerContactPhoneMasked: maskPhone(index + 5000, '139'),
    createdAt: `2026-${month}-${String(day).padStart(2, '0')}T09:00:00+08:00`,
    updatedAt: `2026-${month}-${String(day).padStart(2, '0')}T18:00:00+08:00`,
  };
}

function createDatasetDescriptor(datasetId) {
  if (!Object.prototype.hasOwnProperty.call(datasetSizes, datasetId)) {
    throw new Error(`unknown purchase order dataset: ${datasetId}`);
  }
  const totalCount = datasetSizes[datasetId];
  return {
    datasetId,
    taskCode: PURCHASE_ORDER_TASK_CODE,
    totalCount,
    countMode: 'EXACT',
    snapshotToken: SNAPSHOT_TOKEN,
    singleFileRowLimit: SINGLE_FILE_ROW_LIMIT,
    largeExportReviewThreshold: LARGE_EXPORT_REVIEW_THRESHOLD,
    expectedFileStrategy: totalCount === 0 ? 'HEADER_ONLY' : totalCount <= SINGLE_FILE_ROW_LIMIT ? 'SINGLE_FILE' : 'SPLIT_ZIP',
    requiresLargeExportControl: totalCount > LARGE_EXPORT_REVIEW_THRESHOLD,
  };
}

function queryPurchaseOrderDataset({ datasetId, pageSize = 1000, cursorToken = null }) {
  const descriptor = createDatasetDescriptor(datasetId);
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > purchaseOrderMetadata.cursor.pageSizeMax) {
    throw new Error(`pageSize must be between 1 and ${purchaseOrderMetadata.cursor.pageSizeMax}`);
  }

  const startIndex = cursorToken ? Number(cursorToken.replace('after:', '')) + 1 : 1;
  if (!Number.isInteger(startIndex) || startIndex < 1) {
    throw new Error(`invalid cursorToken: ${cursorToken}`);
  }

  const endIndex = Math.min(descriptor.totalCount, startIndex + pageSize - 1);
  const rows = [];
  for (let index = startIndex; index <= endIndex; index += 1) {
    rows.push(generatePurchaseOrderRow(index));
  }

  const hasMore = endIndex < descriptor.totalCount;
  return {
    rows,
    hasMore,
    nextCursorToken: hasMore ? `after:${endIndex}` : undefined,
    processedCount: endIndex === 0 ? 0 : endIndex,
  };
}

module.exports = {
  PURCHASE_ORDER_TASK_CODE,
  PURCHASE_ORDER_SCHEMA_VERSION,
  SNAPSHOT_TOKEN,
  SINGLE_FILE_ROW_LIMIT,
  LARGE_EXPORT_REVIEW_THRESHOLD,
  purchaseOrderQueryConditions,
  purchaseOrderFields,
  purchaseOrderMetadata,
  datasetSizes,
  createDatasetDescriptor,
  generatePurchaseOrderRow,
  queryPurchaseOrderDataset,
};
