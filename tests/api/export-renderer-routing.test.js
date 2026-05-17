const assert = require('assert');

const {
  createExportTaskService,
  createExportTaskExecutor,
  ExportTaskError,
} = require('../../src/export/task-service');

const fixedNow = () => new Date('2026-05-17T00:30:00.000+08:00');

function renderMetadata(format = 'PDF') {
  return {
    taskCode: 'purchase-order-render',
    schemaVersion: 'purchase-order-render.v1',
    supportedFormats: ['WORD', 'PDF', 'CUSTOM'],
    fields: [],
    cursor: { type: 'OPAQUE_TOKEN', pageSizeMax: 1000 },
    limits: { maxQueryParamBytes: 65536 },
    render: { supported: true, templateRequired: false },
    selectedFormat: format,
  };
}

function createRenderService(taskId) {
  const service = createExportTaskService({
    now: fixedNow,
    idFactory: () => taskId,
  });
  service.registerTaskCode({
    taskCode: 'purchase-order-render',
    enabled: true,
    providerVersion: 'export-provider.v1',
    supportedFormats: ['WORD', 'PDF', 'CUSTOM'],
    limits: { maxQueryParamBytes: 65536, subsystemConcurrencyLimit: 1 },
    config: { subsystem: 'purchase' },
  });
  return service;
}

function createExecutingRenderTask(service, format = 'PDF') {
  service.createTask({
    taskCode: 'purchase-order-render',
    format,
    queryParams: {
      orderNo: 'PO-001',
      templateCode: 'po-summary',
      renderOptions: { locale: 'zh-CN' },
    },
    callerContext: { operatorId: 'u-19001', callerService: 'purchase-web', traceId: 'trace-019' },
  });
  const claim = service.claimNextTask({ ownerId: 'worker-issue-019' });
  assert.strictEqual(claim.status, 200);
  return claim.body.taskId;
}

(async () => {
  const successService = createRenderService('task_issue_019_pdf_success');
  const successTaskId = createExecutingRenderTask(successService, 'PDF');
  const calls = [];
  const executor = createExportTaskExecutor({
    service: successService,
    providerClient: {
      async metadata(request) {
        calls.push({ api: 'metadata', request });
        return renderMetadata('PDF');
      },
      async count() {
        calls.push({ api: 'count' });
        throw new Error('count must not be called for render path');
      },
      async query() {
        calls.push({ api: 'query' });
        throw new Error('query must not be called for render path');
      },
      async render(request) {
        calls.push({ api: 'render', request });
        return {
          contentType: 'application/pdf',
          fileName: 'purchase-order-summary.pdf',
          contentBase64: Buffer.from('rendered pdf').toString('base64'),
          checksum: 'sha256:test',
        };
      },
    },
    now: fixedNow,
  });

  const rendered = await executor.executeTask(successTaskId);
  assert.strictEqual(rendered.status, 200);
  assert.strictEqual(rendered.body.status, 'COMPLETED');
  assert.deepStrictEqual(calls.map((call) => call.api), ['metadata', 'render'], 'WORD/PDF/CUSTOM should route metadata -> render only');
  assert.ok(calls.every((call) => call.request.contractVersion === 'export-provider.v1'));
  assert.strictEqual(calls[1].request.templateCode, 'po-summary');
  assert.deepStrictEqual(calls[1].request.renderOptions, { locale: 'zh-CN' });
  assert.strictEqual(rendered.body.file.fileStrategy, 'PROVIDER_RENDER');
  assert.strictEqual(rendered.body.file.type, 'application/pdf');
  assert.strictEqual(rendered.body.file.contentSource, 'contentBase64');
  assert.strictEqual(successService.getTaskDetail(successTaskId, {}).body.progressPercent, 100);

  const gapService = createRenderService('task_issue_019_provider_gap');
  const gapTaskId = createExecutingRenderTask(gapService, 'WORD');
  const gapExecutor = createExportTaskExecutor({
    service: gapService,
    providerClient: {
      async metadata() {
        return { ...renderMetadata('WORD'), supportedFormats: ['PDF'], render: null };
      },
      async render() {
        throw new Error('render must not be called when metadata has no capability');
      },
    },
    now: fixedNow,
  });
  const gapFailed = await gapExecutor.executeTask(gapTaskId);
  assert.strictEqual(gapFailed.status, 422);
  assert.strictEqual(gapFailed.body.errorCode, 'PROVIDER_RENDER_UNSUPPORTED');
  assert.strictEqual(gapService.getTaskDetail(gapTaskId, {}).body.status, 'FAILED');
  assert.notStrictEqual(gapService.getTaskDetail(gapTaskId, {}).body.status, 'provider_gap', 'provider_gap must not become public task status');
  const gapFailLog = gapService.listTaskLogs(gapTaskId, {}).body.items.find((entry) => entry.action === 'FAIL');
  assert.strictEqual(gapFailLog.details.analysisTag, 'provider_gap');
  assert.strictEqual(gapFailLog.details.errorCode, 'PROVIDER_RENDER_UNSUPPORTED');

  const failureService = createRenderService('task_issue_019_renderer_failure');
  const failureTaskId = createExecutingRenderTask(failureService, 'CUSTOM');
  const renderRequests = [];
  const failureExecutor = createExportTaskExecutor({
    service: failureService,
    providerClient: {
      async metadata() {
        return renderMetadata('CUSTOM');
      },
      async render(request) {
        renderRequests.push(request);
        throw new ExportTaskError('PROVIDER_RENDER_FAILED', 500, 'renderer failed token=raw-secret', {
          retryable: true,
          analysisTag: 'renderer_failure',
          authorization: 'Bearer raw-secret',
        });
      },
    },
    now: fixedNow,
  });
  const renderFailed = await failureExecutor.executeTask(failureTaskId);
  assert.strictEqual(renderFailed.status, 500);
  assert.strictEqual(renderFailed.body.errorCode, 'PROVIDER_RENDER_FAILED');
  assert.strictEqual(renderFailed.body.message, 'renderer failed token=[REDACTED]');
  assert.strictEqual(renderRequests.length, 2, 'render should follow contract retry attempts');
  assert.ok(renderRequests.every((request) => request.requestId === renderRequests[0].requestId), 'render retries keep same requestId');
  const detail = failureService.getTaskDetail(failureTaskId, {}).body;
  assert.strictEqual(detail.status, 'FAILED');
  assert.notStrictEqual(detail.status, 'renderer_failure', 'renderer_failure must not become public task status');
  const retryLogs = failureService.listTaskLogs(failureTaskId, {}).body.items.filter((entry) => entry.action === 'RETRY');
  assert.strictEqual(retryLogs.length, 1);
  assert.strictEqual(retryLogs[0].details.phase, 'render');
  assert.strictEqual(retryLogs[0].details.authorization, '[REDACTED]');
  const failLog = failureService.listTaskLogs(failureTaskId, {}).body.items.find((entry) => entry.action === 'FAIL');
  assert.strictEqual(failLog.details.analysisTag, 'renderer_failure');
  assert.strictEqual(failLog.details.authorization, '[REDACTED]');

  console.log('export renderer routing checks passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
