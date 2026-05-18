const assert = require('assert');
const { Writable } = require('stream');

const {
  createExportTaskService,
  createExportTaskExecutor,
  InMemoryExportFileWriter,
  ExportTaskError,
} = require('../../src/export/task-service');
const {
  purchaseOrderMetadata,
  createDatasetDescriptor,
  queryPurchaseOrderDataset,
} = require('../fixtures/purchase-order-sample-fixtures');

class ArrayWriter extends Writable {
  constructor() {
    super({ objectMode: true });
    this.rows = [];
  }

  _write(row, _encoding, callback) {
    this.rows.push(row);
    callback();
  }
}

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

(async () => {
  const now = new Date('2026-05-16T00:00:00.000Z');
  const service = createExportTaskService({
    now: () => now,
    idFactory: () => 'task_issue_011_stream_success',
  });
  const created = service.createTask({
    taskCode: 'purchase-order-export',
    format: 'XLSX',
    queryParams: { signedDateFrom: '2026-05-01', datasetId: 'po-20001' },
    callerContext: { operatorId: 'u-001', callerService: 'purchase-web' },
  });
  assert.strictEqual(created.status, 202);
  const claim = service.claimNextTask({ ownerId: 'worker-a' });
  assert.strictEqual(claim.status, 200);

  const calls = [];
  const writer = new ArrayWriter();
  const executor = createExportTaskExecutor({
    service,
    providerClient: createPurchaseOrderProvider('po-20001', calls),
    fileWriter: writer,
    now: () => now,
  });

  const executed = await executor.executeTask(claim.body.taskId, { pageSize: 1000 });
  assert.strictEqual(executed.status, 200);
  assert.strictEqual(executed.body.status, 'COMPLETED');
  assert.strictEqual(executed.body.totalCount, 20001);
  assert.strictEqual(executed.body.processedCount, 20001);
  assert.strictEqual(executed.body.progressPercent, 100);
  assert.strictEqual(writer.rows.length, 20002, 'header plus rows should be written through stream writer');
  assert.deepStrictEqual(calls.map((call) => call.api).slice(0, 2), ['metadata', 'count']);
  assert.strictEqual(calls.filter((call) => call.api === 'query').length, 21, 'cursor pagination should fetch all pages');
  assert.strictEqual(calls.find((call) => call.api === 'query').request.cursorToken, null);
  assert.strictEqual(calls.find((call) => call.api === 'query' && call.request.cursorToken === 'after:20000').request.snapshotToken, 'po-snapshot-v1');
  assert.ok(calls.every((call) => call.request.contractVersion === 'export-provider.v1'));
  assert.deepStrictEqual(writer.rows[0], purchaseOrderMetadata.fields.map((field) => field.header), 'first stream row should be header');

  const logs = service.listTaskLogs(claim.body.taskId, {
    callerContext: { operatorId: 'u-001', callerService: 'purchase-web' },
  }).body.items;
  assert.ok(logs.some((entry) => entry.action === 'EXECUTE'));
  assert.ok(logs.some((entry) => entry.action === 'COMPLETE'), 'completion should be traceable');
  assert.ok(logs.some((entry) => entry.action === 'PROGRESS' && entry.details.processedCount === 20001), 'progress updates should be traceable');

  const emptyService = createExportTaskService({
    now: () => now,
    idFactory: () => 'task_issue_011_empty',
  });
  emptyService.createTask({ taskCode: 'purchase-order-export', format: 'CSV', queryParams: {} });
  const emptyClaim = emptyService.claimNextTask({ ownerId: 'worker-b' });
  const memoryWriter = new InMemoryExportFileWriter();
  const emptyExecutor = createExportTaskExecutor({
    service: emptyService,
    providerClient: createPurchaseOrderProvider('po-0'),
    fileWriter: memoryWriter,
    now: () => now,
  });
  const emptyResult = await emptyExecutor.executeTask(emptyClaim.body.taskId, { pageSize: 1000 });
  assert.strictEqual(emptyResult.body.status, 'COMPLETED');
  assert.deepStrictEqual(memoryWriter.rows, [purchaseOrderMetadata.fields.map((field) => field.header)], 'empty data writes header only for later ISSUE-012 handoff');

  const failedService = createExportTaskService({
    now: () => now,
    idFactory: () => 'task_issue_011_failure',
  });
  failedService.createTask({ taskCode: 'purchase-order-export', format: 'XLSX', queryParams: {} });
  const failedClaim = failedService.claimNextTask({ ownerId: 'worker-c' });
  const failedExecutor = createExportTaskExecutor({
    service: failedService,
    providerClient: {
      async metadata() {
        return purchaseOrderMetadata;
      },
      async count() {
        return { countMode: 'EXACT', totalCount: 2, snapshotToken: 'snap-fail' };
      },
      async query() {
        throw new ExportTaskError('PROVIDER_QUERY_FAILED', 500, 'provider query failed after retries');
      },
    },
    fileWriter: new InMemoryExportFileWriter(),
    now: () => now,
  });
  const failed = await failedExecutor.executeTask(failedClaim.body.taskId, { pageSize: 1000 });
  assert.strictEqual(failed.status, 500);
  assert.strictEqual(failed.body.errorCode, 'PROVIDER_QUERY_FAILED');
  const failedDetail = failedService.getTaskDetail(failedClaim.body.taskId, {}).body;
  assert.strictEqual(failedDetail.status, 'FAILED');
  assert.strictEqual(failedDetail.errorMessage, 'provider query failed after retries');
  assert.strictEqual(failedDetail.processedCount, 0, 'failed query must not invent processed rows');

  console.log('export provider execution checks passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
