const assert = require('assert');

const {
  createExportTaskService,
  createExportTaskExecutor,
  createChunkedZipExportFileWriter,
  DEFAULT_SINGLE_FILE_ROW_LIMIT,
} = require('../../src/export/task-service');
const {
  purchaseOrderMetadata,
  createDatasetDescriptor,
  queryPurchaseOrderDataset,
} = require('../fixtures/purchase-order-sample-fixtures');

function createPurchaseOrderProvider(datasetId, calls = []) {
  return {
    async metadata(request) {
      calls.push({ api: 'metadata', request });
      return purchaseOrderMetadata;
    },
    async count(request) {
      calls.push({ api: 'count', request });
      const descriptor = createDatasetDescriptor(datasetId);
      return {
        countMode: descriptor.countMode,
        totalCount: descriptor.totalCount,
        snapshotToken: descriptor.snapshotToken,
      };
    },
    async query(request) {
      calls.push({ api: 'query', request });
      return queryPurchaseOrderDataset({
        datasetId,
        pageSize: request.pageSize,
        cursorToken: request.cursorToken,
      });
    },
  };
}

async function executeDataset(datasetId, taskId, options = {}) {
  const now = new Date('2026-05-16T00:00:00.000Z');
  const service = createExportTaskService({
    now: () => now,
    idFactory: () => taskId,
  });
  service.createTask({
    taskCode: 'purchase-order-export',
    format: options.format ?? 'XLSX',
    queryParams: { datasetId },
    callerContext: { operatorId: 'u-012', callerService: 'purchase-web' },
  });
  const claim = service.claimNextTask({ ownerId: 'worker-issue-012' });
  const calls = [];
  const writer = createChunkedZipExportFileWriter({
    singleFileRowLimit: options.singleFileRowLimit ?? DEFAULT_SINGLE_FILE_ROW_LIMIT,
    baseFileName: taskId,
    format: options.format ?? 'XLSX',
  });
  const executor = createExportTaskExecutor({
    service,
    providerClient: createPurchaseOrderProvider(datasetId, calls),
    fileWriter: writer,
    now: () => now,
  });
  const result = await executor.executeTask(claim.body.taskId, { pageSize: options.pageSize ?? 1000 });
  return { service, result, writer, calls, taskId: claim.body.taskId };
}

(async () => {
  const single = await executeDataset('po-20000', 'task_issue_012_single_file');
  assert.strictEqual(single.result.status, 200);
  assert.strictEqual(single.result.body.status, 'COMPLETED');
  assert.strictEqual(single.result.body.totalCount, 20000);
  assert.strictEqual(single.result.body.processedCount, 20000);
  assert.strictEqual(single.writer.parts.length, 1, '<=20000 rows should remain a single file');
  assert.strictEqual(single.writer.parts[0].dataRowCount, 20000);
  assert.strictEqual(single.writer.parts[0].rows.length, 20001, 'single file includes header plus data rows');
  assert.strictEqual(single.result.body.file.fileStrategy, 'SINGLE_FILE');
  assert.strictEqual(single.result.body.file.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.strictEqual(single.result.body.file.singleFileRowLimit, DEFAULT_SINGLE_FILE_ROW_LIMIT);

  const split = await executeDataset('po-20001', 'task_issue_012_split_zip');
  assert.strictEqual(split.result.status, 200);
  assert.strictEqual(split.result.body.status, 'COMPLETED');
  assert.strictEqual(split.result.body.totalCount, 20001);
  assert.strictEqual(split.result.body.processedCount, 20001);
  assert.strictEqual(split.writer.parts.length, 2, '>20000 rows should split into two files');
  assert.strictEqual(split.writer.parts[0].dataRowCount, 20000);
  assert.strictEqual(split.writer.parts[1].dataRowCount, 1);
  assert.deepStrictEqual(split.writer.parts[0].rows[0], purchaseOrderMetadata.fields.map((field) => field.header));
  assert.deepStrictEqual(split.writer.parts[1].rows[0], purchaseOrderMetadata.fields.map((field) => field.header), 'each split file keeps header');
  assert.strictEqual(split.result.body.file.fileStrategy, 'SPLIT_ZIP');
  assert.strictEqual(split.result.body.file.type, 'application/zip');
  assert.strictEqual(split.result.body.file.partCount, 2);
  assert.strictEqual(split.result.body.file.zipEntryCount, 2);
  assert.ok(split.result.body.file.fileName.endsWith('.zip'));
  assert.strictEqual(split.writer.getPackageBuffer().readUInt32LE(0), 0x04034b50, 'ZIP package starts with local file header');
  assert.ok(split.writer.getPackageBuffer().includes(Buffer.from('task_issue_012_split_zip-part-001.xlsx')));
  assert.ok(split.writer.getPackageBuffer().includes(Buffer.from('task_issue_012_split_zip-part-002.xlsx')));
  assert.strictEqual(split.calls.filter((call) => call.api === 'query').length, 21, 'split still uses cursor pagination');

  const empty = await executeDataset('po-0', 'task_issue_012_empty_header_only', { format: 'CSV' });
  assert.strictEqual(empty.result.status, 200);
  assert.strictEqual(empty.result.body.status, 'COMPLETED');
  assert.strictEqual(empty.result.body.totalCount, 0);
  assert.strictEqual(empty.result.body.processedCount, 0);
  assert.strictEqual(empty.writer.parts.length, 1, 'empty export still creates one header-only file');
  assert.strictEqual(empty.writer.parts[0].dataRowCount, 0);
  assert.deepStrictEqual(empty.writer.parts[0].rows, [purchaseOrderMetadata.fields.map((field) => field.header)]);
  assert.strictEqual(empty.result.body.file.fileStrategy, 'HEADER_ONLY');
  assert.strictEqual(empty.result.body.file.type, 'text/csv');
  assert.strictEqual(empty.calls.filter((call) => call.api === 'query').length, 1, 'empty provider query completes first page without data');

  console.log('export chunk zip checks passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
