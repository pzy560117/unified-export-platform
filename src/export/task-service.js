const crypto = require('crypto');
const { Readable, Writable } = require('stream');
const {
  DEFAULT_OSS_SIGNED_URL_EXPIRES_SECONDS,
  DEFAULT_DOWNLOAD_STREAM_MAX_BYTES,
  DEFAULT_DOWNLOAD_MODE,
  DEFAULT_FILE_RETENTION_DAYS,
  DEFAULT_HISTORY_RETENTION_DAYS,
  DEFAULT_CLEANUP_BATCH_SIZE,
  DEFAULT_EXPORT_STORAGE_CONFIG,
} = require('./export-storage-config');

const DEFAULT_MAX_QUERY_PARAM_BYTES = 64 * 1024;
const DEFAULT_SINGLE_FILE_ROW_LIMIT = 20000;
const DEFAULT_OSS_CONFIG = DEFAULT_EXPORT_STORAGE_CONFIG;
const DEFAULT_REGISTRY = Object.freeze({
  'purchase-order-export': Object.freeze({
    taskCode: 'purchase-order-export',
    enabled: true,
    providerVersion: 'export-provider.v1',
    supportedFormats: Object.freeze(['XLSX', 'CSV']),
    limits: Object.freeze({
      maxQueryParamBytes: DEFAULT_MAX_QUERY_PARAM_BYTES,
      subsystemConcurrencyLimit: 1,
      singleFileRowLimit: DEFAULT_SINGLE_FILE_ROW_LIMIT,
    }),
    config: Object.freeze({ subsystem: 'purchase' }),
    storage: Object.freeze(DEFAULT_OSS_CONFIG),
  }),
});

class ExportTaskError extends Error {
  constructor(code, status, message, details = {}) {
    super(message);
    this.name = 'ExportTaskError';
    this.code = code;
    this.status = status;
    this.details = details && typeof details === 'object' && !Array.isArray(details) ? { ...details } : {};
  }
}

class InMemoryExportTaskRepository {
  constructor() {
    this.tasks = new Map();
  }

  insert(task) {
    if (this.tasks.has(task.taskId)) {
      throw new ExportTaskError('TASK_ID_CONFLICT', 500, 'generated taskId already exists');
    }
    this.tasks.set(task.taskId, Object.freeze({ ...task }));
    return this.tasks.get(task.taskId);
  }

  get(taskId) {
    return this.tasks.get(taskId);
  }

  update(taskId, patch) {
    const existing = this.get(taskId);
    if (!existing) {
      return undefined;
    }
    const updated = Object.freeze({ ...existing, ...patch });
    this.tasks.set(taskId, updated);
    return updated;
  }

  claimNextPendingTask({ ownerId, lockExpiresAt, now, limit = 100, canClaim } = {}) {
    const normalizedOwnerId = normalizeLockOwnerId(ownerId);
    const normalizedLockExpiresAt = normalizeIsoDateTime(lockExpiresAt, 'lockExpiresAt');
    const normalizedNow = normalizeIsoDateTime(now, 'now');
    const candidates = this.list({ page: 1, pageSize: limit }).sort((left, right) => {
      const createdDiff = Date.parse(left.createdAt) - Date.parse(right.createdAt);
      if (createdDiff !== 0) {
        return createdDiff;
      }
      return left.taskId.localeCompare(right.taskId);
    });

    for (const task of candidates) {
      const latest = this.get(task.taskId);
      if (!latest) {
        continue;
      }
      const isPending = latest.status === 'PENDING';
      const isExpiredExecuting = latest.status === 'EXECUTING' && isLockExpired(latest.lockExpiresAt, normalizedNow);
      if (!isPending && !isExpiredExecuting) {
        continue;
      }
      if (typeof canClaim === 'function' && canClaim(latest) !== true) {
        continue;
      }
      const updated = Object.freeze({
        ...latest,
        status: 'EXECUTING',
        lockOwnerId: normalizedOwnerId,
        lockAcquiredAt: normalizedNow,
        lockExpiresAt: normalizedLockExpiresAt,
        lockVersion: (latest.lockVersion ?? 0) + 1,
        updatedAt: normalizedNow,
      });
      this.tasks.set(latest.taskId, updated);
      return updated;
    }
    return null;
  }

  releaseExpiredLocks({ now } = {}) {
    const normalizedNow = normalizeIsoDateTime(now, 'now');
    const released = [];
    for (const task of this.tasks.values()) {
      if (task.status !== 'EXECUTING' || !isLockExpired(task.lockExpiresAt, normalizedNow)) {
        continue;
      }
      const updated = Object.freeze({
        ...task,
        status: 'PENDING',
        lockOwnerId: null,
        lockAcquiredAt: null,
        lockExpiresAt: null,
        updatedAt: normalizedNow,
      });
      this.tasks.set(task.taskId, updated);
      released.push(updated);
    }
    return released;
  }

  delete(taskId) {
    const existing = this.get(taskId);
    if (!existing) {
      return undefined;
    }
    this.tasks.delete(taskId);
    return existing;
  }

  list({ page = 1, pageSize = 20 } = {}) {
    const offset = (page - 1) * pageSize;
    return [...this.tasks.values()]
      .sort((left, right) => {
        const createdDiff = Date.parse(right.createdAt) - Date.parse(left.createdAt);
        if (createdDiff !== 0) {
          return createdDiff;
        }
        return right.taskId.localeCompare(left.taskId);
      })
      .slice(offset, offset + pageSize);
  }

  count() {
    return this.tasks.size;
  }
}

class InMemoryAuditLog {
  constructor() {
    this.entries = [];
  }

  append(entry) {
    const stored = Object.freeze({ ...entry });
    this.entries.push(stored);
    return stored;
  }

  all() {
    return [...this.entries];
  }
}

class InMemoryTaskLog {
  constructor() {
    this.entries = [];
  }

  append(entry) {
    const stored = Object.freeze({ ...entry });
    this.entries.push(stored);
    return stored;
  }

  listByTaskId(taskId) {
    const normalizedTaskId = normalizeTaskId(taskId);
    return this.entries.filter((entry) => entry.taskId === normalizedTaskId);
  }

  all() {
    return [...this.entries];
  }
}

function clonePlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return JSON.parse(JSON.stringify(value));
}

function normalizeStringConfig(value, fallback, fieldName) {
  const normalized = typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
  if (typeof normalized !== 'string' || normalized.trim() === '') {
    throw new ExportTaskError('INVALID_STORAGE_CONFIG', 500, `${fieldName} configuration is invalid`);
  }
  return normalized;
}

function normalizeOssObjectKeyPrefix(value, fallback = DEFAULT_OSS_CONFIG.objectKeyPrefix) {
  const prefix = normalizeStringConfig(value, fallback, 'objectKeyPrefix').replace(/^\/+|\/+$/g, '');
  if (prefix.includes('..')) {
    throw new ExportTaskError('INVALID_OSS_OBJECT_KEY_PREFIX', 500, 'OSS objectKeyPrefix configuration is invalid');
  }
  return prefix;
}

function normalizeCleanupConfig(input = {}) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  return {
    ...clonePlainObject(DEFAULT_OSS_CONFIG.cleanup),
    ...clonePlainObject(source),
    batchSize: normalizePositiveInteger(source.batchSize, DEFAULT_CLEANUP_BATCH_SIZE, 'cleanupBatchSize'),
    deleteExpiredFiles: source.deleteExpiredFiles === true,
    deleteExpiredHistory: source.deleteExpiredHistory === true,
    dryRun: source.dryRun === true,
  };
}

function normalizeStringList(value, fallback) {
  const source = Array.isArray(value) ? value : fallback;
  return source
    .filter((item) => typeof item === 'string' && item.trim() !== '')
    .map((item) => item.trim());
}

function normalizeCleanupPermission(input = {}) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const defaults = DEFAULT_OSS_CONFIG.cleanupPermission ?? {};
  return {
    ...clonePlainObject(defaults),
    ...clonePlainObject(source),
    enabled: source.enabled === true,
    allowedCallerServices: normalizeStringList(source.allowedCallerServices, defaults.allowedCallerServices ?? []),
    allowedOperatorIds: normalizeStringList(source.allowedOperatorIds, defaults.allowedOperatorIds ?? []),
  };
}

function assertCleanupPermission(storageConfig, callerContext = {}) {
  const permission = normalizeCleanupPermission(storageConfig.cleanupPermission);
  if (permission.enabled !== true) {
    return;
  }
  const callerServiceAllowed = permission.allowedCallerServices.length === 0 || permission.allowedCallerServices.includes(callerContext?.callerService);
  const operatorAllowed = permission.allowedOperatorIds.length === 0 || permission.allowedOperatorIds.includes(callerContext?.operatorId);
  if (!callerServiceAllowed || !operatorAllowed) {
    throw new ExportTaskError('CLEANUP_PERMISSION_DENIED', 403, 'caller is not allowed to run export cleanup');
  }
}

function freezeRegistryEntry(entry) {
  return Object.freeze({
    ...entry,
    supportedFormats: Object.freeze([...(entry.supportedFormats ?? [])]),
    limits: Object.freeze({ ...(entry.limits ?? {}) }),
    config: Object.freeze(clonePlainObject(entry.config)),
    storage: Object.freeze(clonePlainObject(entry.storage)),
  });
}

function normalizeStorageConfig(input = DEFAULT_OSS_CONFIG) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const signedUrlExpiresSeconds = normalizePositiveInteger(
    source.signedUrlExpiresSeconds,
    DEFAULT_OSS_SIGNED_URL_EXPIRES_SECONDS,
    'signedUrlExpiresSeconds'
  );
  const streamMaxBytes = normalizePositiveInteger(source.streamMaxBytes, DEFAULT_DOWNLOAD_STREAM_MAX_BYTES, 'streamMaxBytes');
  const fileRetentionDays = normalizePositiveInteger(source.fileRetentionDays, DEFAULT_FILE_RETENTION_DAYS, 'fileRetentionDays');
  const historyRetentionDays = normalizePositiveInteger(source.historyRetentionDays, DEFAULT_HISTORY_RETENTION_DAYS, 'historyRetentionDays');
  const downloadMode = typeof source.downloadMode === 'string' && source.downloadMode.trim() !== ''
    ? source.downloadMode.trim().toUpperCase()
    : DEFAULT_DOWNLOAD_MODE;
  if (!['SIGNED_URL', 'STREAM', 'AUTO'].includes(downloadMode)) {
    throw new ExportTaskError('INVALID_DOWNLOAD_MODE', 400, 'downloadMode must be SIGNED_URL, STREAM, or AUTO');
  }
  return {
    ...clonePlainObject(DEFAULT_OSS_CONFIG),
    ...clonePlainObject(source),
    provider: normalizeStringConfig(source.provider, DEFAULT_OSS_CONFIG.provider, 'provider'),
    bucket: normalizeOssBucket(source.bucket ?? source.ossBucket ?? DEFAULT_OSS_CONFIG.bucket),
    endpoint: normalizeStringConfig(source.endpoint, DEFAULT_OSS_CONFIG.endpoint, 'endpoint').replace(/^https?:\/\//, '').replace(/\/+$/, ''),
    urlScheme: source.urlScheme === 'http' ? 'http' : 'https',
    objectKeyPrefix: normalizeOssObjectKeyPrefix(source.objectKeyPrefix, DEFAULT_OSS_CONFIG.objectKeyPrefix),
    signedUrlExpiresSeconds,
    streamMaxBytes,
    fileRetentionDays,
    historyRetentionDays,
    downloadMode,
    cleanup: normalizeCleanupConfig(source.cleanup),
    cleanupPermission: normalizeCleanupPermission(source.cleanupPermission),
  };
}

function normalizeTaskCode(taskCode) {
  if (typeof taskCode !== 'string' || taskCode.trim() === '') {
    throw new ExportTaskError('INVALID_TASK_CODE', 400, 'taskCode is required');
  }
  return taskCode.trim();
}

function normalizeRegistryEntry(input, existing = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ExportTaskError('INVALID_REGISTRY_ENTRY', 400, 'registry entry must be an object');
  }

  const taskCode = normalizeTaskCode(input.taskCode ?? existing.taskCode);
  const providerVersion = input.providerVersion ?? existing.providerVersion ?? 'export-provider.v1';
  if (typeof providerVersion !== 'string' || providerVersion.trim() === '') {
    throw new ExportTaskError('INVALID_PROVIDER_VERSION', 400, 'providerVersion is required');
  }

  const supportedFormats = input.supportedFormats ?? existing.supportedFormats ?? ['XLSX'];
  if (!Array.isArray(supportedFormats) || supportedFormats.length === 0 || supportedFormats.some((format) => typeof format !== 'string' || format.trim() === '')) {
    throw new ExportTaskError('INVALID_SUPPORTED_FORMATS', 400, 'supportedFormats must be a non-empty string array');
  }

  const limits = {
    ...(existing.limits ?? {}),
    ...(input.limits ?? {}),
  };
  const maxQueryParamBytes = limits.maxQueryParamBytes ?? DEFAULT_MAX_QUERY_PARAM_BYTES;
  if (!Number.isInteger(maxQueryParamBytes) || maxQueryParamBytes <= 0) {
    throw new ExportTaskError('INVALID_LIMITS', 400, 'limits.maxQueryParamBytes must be a positive integer');
  }
  const subsystemConcurrencyLimit = limits.subsystemConcurrencyLimit ?? limits.concurrencyLimit ?? existing.config?.concurrencyLimit ?? input.config?.concurrencyLimit;
  if (subsystemConcurrencyLimit !== undefined && (!Number.isInteger(subsystemConcurrencyLimit) || subsystemConcurrencyLimit <= 0)) {
    throw new ExportTaskError('INVALID_LIMITS', 400, 'limits.subsystemConcurrencyLimit must be a positive integer');
  }
  const singleFileRowLimit = limits.singleFileRowLimit ?? DEFAULT_SINGLE_FILE_ROW_LIMIT;
  if (!Number.isInteger(singleFileRowLimit) || singleFileRowLimit <= 0) {
    throw new ExportTaskError('INVALID_LIMITS', 400, 'limits.singleFileRowLimit must be a positive integer');
  }

  const config = {
    ...clonePlainObject(existing.config),
    ...clonePlainObject(input.config),
  };
  const storage = normalizeStorageConfig(input.storage ?? existing.storage ?? config.storage ?? DEFAULT_OSS_CONFIG);
  const updatedAt = input.updatedAt ?? existing.updatedAt;
  const normalized = {
    taskCode,
    enabled: input.enabled ?? existing.enabled ?? true,
    providerVersion: providerVersion.trim(),
    supportedFormats: supportedFormats.map((format) => format.trim()),
    limits: {
      ...limits,
      maxQueryParamBytes,
      singleFileRowLimit,
      ...(subsystemConcurrencyLimit === undefined ? {} : { subsystemConcurrencyLimit }),
    },
    config,
    storage,
  };
  if (updatedAt !== undefined) {
    normalized.updatedAt = updatedAt;
  }

  return freezeRegistryEntry(normalized);
}

class InMemoryExportRegistryRepository {
  constructor(initialRegistry = DEFAULT_REGISTRY) {
    this.entries = new Map();
    Object.values(initialRegistry).forEach((entry) => {
      const normalized = normalizeRegistryEntry(entry);
      this.entries.set(normalized.taskCode, normalized);
    });
  }

  create(entry) {
    const normalized = normalizeRegistryEntry(entry);
    if (this.entries.has(normalized.taskCode)) {
      throw new ExportTaskError('TASK_CODE_CONFLICT', 409, 'taskCode already exists');
    }
    this.entries.set(normalized.taskCode, normalized);
    return normalized;
  }

  get(taskCode) {
    return this.entries.get(normalizeTaskCode(taskCode));
  }

  list() {
    return [...this.entries.values()].sort((left, right) => left.taskCode.localeCompare(right.taskCode));
  }

  setEnabled(taskCode, enabled) {
    if (typeof enabled !== 'boolean') {
      throw new ExportTaskError('INVALID_ENABLED', 400, 'enabled must be boolean');
    }
    const existing = this.get(taskCode);
    if (!existing) {
      throw new ExportTaskError('TASK_NOT_REGISTERED', 404, 'taskCode is not registered');
    }
    const updated = normalizeRegistryEntry({ ...existing, enabled });
    this.entries.set(updated.taskCode, updated);
    return updated;
  }

  syncConfig(taskCode, configPatch) {
    const existing = this.get(taskCode);
    if (!existing) {
      throw new ExportTaskError('TASK_NOT_REGISTERED', 404, 'taskCode is not registered');
    }
    if (!configPatch || typeof configPatch !== 'object' || Array.isArray(configPatch)) {
      throw new ExportTaskError('INVALID_CONFIG', 400, 'config must be an object');
    }
    const updated = normalizeRegistryEntry({ ...existing, config: { ...existing.config, ...configPatch } });
    this.entries.set(updated.taskCode, updated);
    return updated;
  }

  asObject() {
    return Object.fromEntries(this.entries.entries());
  }
}

function byteLengthOfJson(value) {
  return Buffer.byteLength(JSON.stringify(value ?? {}), 'utf8');
}

function normalizeCallerContext(callerContext) {
  if (callerContext === undefined) {
    return undefined;
  }
  if (callerContext === null || Array.isArray(callerContext) || typeof callerContext !== 'object') {
    throw new ExportTaskError('INVALID_CALLER_CONTEXT', 400, 'callerContext must be an object when provided');
  }
  return { ...callerContext };
}

function auditValue(value) {
  if (typeof value === 'string' && value.trim() !== '') {
    return value;
  }
  return 'unknown';
}

const SENSITIVE_LOG_KEY_PATTERN = /(token|secret|password|cookie|credential|privateKey|authorization)/i;
const SENSITIVE_LOG_VALUE_PATTERN = /(token|secret|password|cookie|credential|privateKey|authorization)\s*[:=]\s*[^\s,;]+/ig;
const TRACEABLE_TASK_ACTIONS = Object.freeze(['CREATE', 'EXECUTE', 'PROGRESS', 'COMPLETE', 'FAIL', 'DOWNLOAD', 'CANCEL', 'RETRY', 'CLEANUP']);
const RENDER_FORMATS = Object.freeze(['WORD', 'PDF', 'CUSTOM']);

function isRendererFormat(format) {
  return RENDER_FORMATS.includes(normalizeExportFormat(format));
}

function sanitizeErrorMessage(message, fallback = 'export task failed') {
  if (typeof message !== 'string' || message.trim() === '') {
    return fallback;
  }
  return message.replace(SENSITIVE_LOG_VALUE_PATTERN, (match) => {
    const separatorIndex = Math.max(match.indexOf(':'), match.indexOf('='));
    if (separatorIndex < 0) {
      return '[REDACTED]';
    }
    return `${match.slice(0, separatorIndex + 1)}[REDACTED]`;
  });
}

function normalizeRetryPolicy(retryPolicy = {}) {
  const defaults = {
    metadata: { maxAttempts: 2 },
    count: { maxAttempts: 2 },
    query: { maxAttempts: 3 },
    render: { maxAttempts: 2 },
  };
  return Object.fromEntries(Object.entries(defaults).map(([api, fallback]) => {
    const configured = retryPolicy?.[api] ?? {};
    return [api, {
      maxAttempts: normalizePositiveInteger(configured.maxAttempts, fallback.maxAttempts, `${api}MaxAttempts`),
    }];
  }));
}

function isRetryableProviderError(error) {
  if (error?.retryable === true || error?.details?.retryable === true) {
    return true;
  }
  if (error instanceof ExportTaskError) {
    return error.status >= 500 && error.status < 600;
  }
  return true;
}

function redactLogDetails(value) {
  if (Array.isArray(value)) {
    return value.map((item) => redactLogDetails(item));
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, nestedValue]) => [
      key,
      SENSITIVE_LOG_KEY_PATTERN.test(key) ? '[REDACTED]' : redactLogDetails(nestedValue),
    ])
  );
}

function normalizeTraceableTaskAction(action) {
  if (typeof action !== 'string' || action.trim() === '') {
    throw new ExportTaskError('INVALID_LOG_ACTION', 400, 'log action is required');
  }
  const normalized = action.trim().toUpperCase();
  if (!TRACEABLE_TASK_ACTIONS.includes(normalized)) {
    throw new ExportTaskError('INVALID_LOG_ACTION', 400, 'log action is not supported');
  }
  return normalized;
}

function createLogSummary({ task, action, status, message, errorMessage, callerContext, createdAt, details }) {
  return {
    taskId: task.taskId,
    taskCode: task.taskCode,
    action: normalizeTraceableTaskAction(action),
    status: status ?? task.status,
    message: typeof message === 'string' && message.trim() !== '' ? message : null,
    errorMessage: typeof errorMessage === 'string' && errorMessage.trim() !== '' ? errorMessage : null,
    callerService: auditValue(callerContext?.callerService),
    operationSource: auditValue(callerContext?.operationSource),
    operatorId: auditValue(callerContext?.operatorId),
    tenantId: auditValue(callerContext?.tenantId),
    traceId: auditValue(callerContext?.traceId),
    createdAt,
    details: redactLogDetails(clonePlainObject(details)),
  };
}

function normalizeTaskId(taskId) {
  if (typeof taskId !== 'string' || taskId.trim() === '') {
    throw new ExportTaskError('INVALID_TASK_ID', 400, 'taskId is required');
  }
  return taskId.trim();
}

function normalizeLockOwnerId(ownerId) {
  if (typeof ownerId !== 'string' || ownerId.trim() === '') {
    throw new ExportTaskError('INVALID_LOCK_OWNER', 400, 'lock ownerId is required');
  }
  return ownerId.trim();
}

function normalizeIsoDateTime(value, fieldName) {
  const source = value instanceof Date ? value.toISOString() : value;
  if (typeof source !== 'string' || Number.isNaN(Date.parse(source))) {
    throw new ExportTaskError(`INVALID_${fieldName.toUpperCase()}`, 400, `${fieldName} must be an ISO datetime`);
  }
  return new Date(source).toISOString();
}

function isLockExpired(lockExpiresAt, now) {
  if (typeof lockExpiresAt !== 'string' || Number.isNaN(Date.parse(lockExpiresAt))) {
    return true;
  }
  return Date.parse(lockExpiresAt) <= Date.parse(now);
}

const DEFAULT_SUBSYSTEM_CONCURRENCY_LIMIT = 1;

function normalizeSubsystem(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ExportTaskError('INVALID_SUBSYSTEM', 400, 'subsystem is required');
  }
  return value.trim();
}

function resolveTaskSubsystem(task, registryRepository) {
  const entry = registryRepository?.get(task.taskCode);
  return normalizeSubsystem(entry?.config?.subsystem ?? entry?.subsystem ?? task.taskCode);
}

function resolveSubsystemConcurrencyLimit(task, registryRepository) {
  const entry = registryRepository?.get(task.taskCode);
  const configured = entry?.limits?.subsystemConcurrencyLimit ?? entry?.config?.concurrencyLimit ?? entry?.config?.subsystemConcurrencyLimit;
  return normalizePositiveInteger(configured, DEFAULT_SUBSYSTEM_CONCURRENCY_LIMIT, 'subsystemConcurrencyLimit');
}

function countActiveTasksBySubsystem(repository, registryRepository, subsystem, now) {
  const normalizedSubsystem = normalizeSubsystem(subsystem);
  const tasks = repository.list({ page: 1, pageSize: Number.MAX_SAFE_INTEGER });
  return tasks.filter((task) => {
    if (task.status !== 'EXECUTING' || isLockExpired(task.lockExpiresAt, now)) {
      return false;
    }
    return resolveTaskSubsystem(task, registryRepository) === normalizedSubsystem;
  }).length;
}

function normalizePositiveInteger(value, fallback, fieldName) {
  const resolved = value ?? fallback;
  const normalized = typeof resolved === 'string' && resolved.trim() !== '' ? Number(resolved) : resolved;
  if (!Number.isInteger(normalized) || normalized <= 0) {
    throw new ExportTaskError(`INVALID_${fieldName.toUpperCase()}`, 400, `${fieldName} must be a positive integer`);
  }
  return normalized;
}

function toNonNegativeCount(value, fallback) {
  if (Number.isInteger(value) && value >= 0) {
    return value;
  }
  return fallback;
}

function deriveProgressPercent(totalCount, processedCount, storedPercent) {
  if (Number.isInteger(storedPercent) && storedPercent >= 0 && storedPercent <= 100) {
    return storedPercent;
  }
  if (Number.isInteger(totalCount) && totalCount > 0) {
    return Math.min(100, Math.floor((processedCount / totalCount) * 100));
  }
  return 0;
}


function normalizeProgressPatch({ totalCount, processedCount, progressPercent } = {}) {
  const normalized = {};
  if (totalCount !== undefined) {
    if (totalCount !== null && (!Number.isInteger(totalCount) || totalCount < 0)) {
      throw new ExportTaskError('INVALID_TOTAL_COUNT', 400, 'totalCount must be a non-negative integer or null');
    }
    normalized.totalCount = totalCount;
  }
  if (processedCount !== undefined) {
    if (!Number.isInteger(processedCount) || processedCount < 0) {
      throw new ExportTaskError('INVALID_PROCESSED_COUNT', 400, 'processedCount must be a non-negative integer');
    }
    normalized.processedCount = processedCount;
  }
  if (progressPercent !== undefined) {
    if (!Number.isInteger(progressPercent) || progressPercent < 0 || progressPercent > 100) {
      throw new ExportTaskError('INVALID_PROGRESS_PERCENT', 400, 'progressPercent must be an integer between 0 and 100');
    }
    normalized.progressPercent = progressPercent;
  }
  return normalized;
}

function calculateProgressPercent(totalCount, processedCount) {
  if (Number.isInteger(totalCount) && totalCount > 0) {
    return Math.min(99, Math.floor((processedCount / totalCount) * 100));
  }
  return processedCount > 0 ? 1 : 0;
}

function normalizeProviderPageSize(value, metadata) {
  const max = normalizePositiveInteger(metadata?.cursor?.pageSizeMax, 1000, 'pageSizeMax');
  return normalizePositiveInteger(value, Math.min(1000, max), 'pageSize') > max
    ? (() => { throw new ExportTaskError('PAGE_SIZE_EXCEEDS_PROVIDER_LIMIT', 400, 'pageSize exceeds provider cursor.pageSizeMax'); })()
    : normalizePositiveInteger(value, Math.min(1000, max), 'pageSize');
}

function createProviderRequest({ task, requestId, extra = {} }) {
  return {
    requestId,
    taskId: task.taskId,
    taskCode: task.taskCode,
    contractVersion: 'export-provider.v1',
    format: task.format,
    queryParams: clonePlainObject(task.queryParams),
    ...(task.callerContext ? { callerContext: clonePlainObject(task.callerContext) } : {}),
    ...extra,
  };
}

function assertProviderClient(providerClient) {
  if (!providerClient || typeof providerClient.metadata !== 'function') {
    throw new ExportTaskError('INVALID_PROVIDER_CLIENT', 500, 'provider client must implement metadata and count/query or render');
  }
}

function assertQueryProviderClient(providerClient) {
  if (typeof providerClient.count !== 'function' || typeof providerClient.query !== 'function') {
    throw new ExportTaskError('INVALID_PROVIDER_CLIENT', 500, 'provider client must implement count/query for tabular exports');
  }
}

function assertRenderProviderClient(providerClient) {
  if (typeof providerClient.render !== 'function') {
    throw new ExportTaskError('PROVIDER_RENDER_UNSUPPORTED', 422, 'provider render endpoint is required for WORD/PDF/CUSTOM exports', {
      analysisTag: 'provider_gap',
    });
  }
}

function assertRendererCapability(metadata, task) {
  const supportedFormats = Array.isArray(metadata?.supportedFormats)
    ? metadata.supportedFormats.map(normalizeExportFormat)
    : [];
  if (!supportedFormats.includes(normalizeExportFormat(task.format)) || !metadata?.render) {
    throw new ExportTaskError('PROVIDER_RENDER_UNSUPPORTED', 422, 'provider does not support requested render format', {
      analysisTag: 'provider_gap',
      format: normalizeExportFormat(task.format),
    });
  }
}

function createRenderFileManifest(renderResponse, task) {
  if (!renderResponse || typeof renderResponse !== 'object' || Array.isArray(renderResponse)) {
    throw new ExportTaskError('PROVIDER_RENDER_FAILED', 500, 'provider render response is invalid', {
      analysisTag: 'renderer_failure',
    });
  }
  const hasInlineContent = typeof renderResponse.contentBase64 === 'string' && renderResponse.contentBase64.trim() !== '';
  const hasTemporaryUrl = typeof renderResponse.temporaryUrl === 'string' && renderResponse.temporaryUrl.trim() !== '';
  if (!hasInlineContent && !hasTemporaryUrl) {
    throw new ExportTaskError('PROVIDER_RENDER_FAILED', 500, 'provider render must return contentBase64 or temporaryUrl', {
      analysisTag: 'renderer_failure',
    });
  }
  const contentType = typeof renderResponse.contentType === 'string' && renderResponse.contentType.trim() !== ''
    ? renderResponse.contentType.trim()
    : 'application/octet-stream';
  const fileName = sanitizeExportFileName(renderResponse.fileName ?? `${task.taskCode}-${task.taskId}.${normalizeExportFormat(task.format).toLowerCase()}`);
  const contentBytes = hasInlineContent ? Buffer.byteLength(renderResponse.contentBase64, 'base64') : null;
  return {
    type: contentType,
    fileName,
    format: normalizeExportFormat(task.format),
    fileStrategy: 'PROVIDER_RENDER',
    contentSource: hasInlineContent ? 'contentBase64' : 'temporaryUrl',
    ...(contentBytes !== null ? { sizeBytes: contentBytes } : {}),
    ...(hasTemporaryUrl ? { temporaryUrl: renderResponse.temporaryUrl.trim() } : {}),
    ...(typeof renderResponse.checksum === 'string' && renderResponse.checksum.trim() !== '' ? { checksum: renderResponse.checksum.trim() } : {}),
  };
}

class InMemoryExportFileWriter {
  constructor() {
    this.rows = [];
  }

  async writeHeader(fields) {
    this.rows.push(fields.map((field) => field.header));
  }

  async writeRows(rows) {
    this.rows.push(...rows);
  }

  async close() {}
}

class InMemoryChunkedZipExportFileWriter {
  constructor({ singleFileRowLimit = DEFAULT_SINGLE_FILE_ROW_LIMIT, baseFileName = 'export', format = 'XLSX' } = {}) {
    this.singleFileRowLimit = normalizePositiveInteger(singleFileRowLimit, DEFAULT_SINGLE_FILE_ROW_LIMIT, 'singleFileRowLimit');
    this.baseFileName = sanitizeExportFileName(baseFileName);
    this.format = normalizeExportFormat(format);
    this.header = [];
    this.parts = [];
    this.currentPart = null;
    this.dataRowCount = 0;
    this.closed = false;
    this.manifest = null;
  }

  async writeHeader(fields) {
    this.header = fields.map((field) => field.header);
    this.ensurePart();
  }

  async writeRows(rows) {
    for (const row of rows) {
      if (this.currentPart && this.currentPart.dataRowCount >= this.singleFileRowLimit) {
        this.currentPart = null;
      }
      const part = this.ensurePart();
      part.rows.push(row);
      part.dataRowCount += 1;
      this.dataRowCount += 1;
    }
  }

  ensurePart() {
    if (this.currentPart) {
      return this.currentPart;
    }
    const partNo = this.parts.length + 1;
    const part = {
      partNo,
      fileName: `${this.baseFileName}-part-${String(partNo).padStart(3, '0')}.${this.format.toLowerCase()}`,
      rows: [this.header],
      dataRowCount: 0,
    };
    this.parts.push(part);
    this.currentPart = part;
    return part;
  }

  async close() {
    if (this.closed) {
      return;
    }
    if (this.parts.length === 0) {
      this.ensurePart();
    }
    const fileStrategy = this.dataRowCount > this.singleFileRowLimit ? 'SPLIT_ZIP' : (this.dataRowCount === 0 ? 'HEADER_ONLY' : 'SINGLE_FILE');
    const fileEntries = this.parts.map((part) => ({
      fileName: part.fileName,
      content: Buffer.from(part.rows.map((row) => JSON.stringify(row)).join('\n'), 'utf8'),
    }));
    const packageBuffer = fileStrategy === 'SPLIT_ZIP'
      ? createStoredZipBuffer(fileEntries)
      : fileEntries[0].content;
    const files = this.parts.map((part, index) => ({
      partNo: part.partNo,
      fileName: part.fileName,
      rowCount: part.dataRowCount,
      totalRowsWithHeader: part.rows.length,
      sizeBytes: fileEntries[index].content.length,
    }));
    this.packageBuffer = packageBuffer;
    this.manifest = Object.freeze({
      type: fileStrategy === 'SPLIT_ZIP' ? 'application/zip' : exportMimeType(this.format),
      fileName: fileStrategy === 'SPLIT_ZIP' ? `${this.baseFileName}.zip` : files[0].fileName,
      format: this.format,
      fileStrategy,
      singleFileRowLimit: this.singleFileRowLimit,
      totalDataRows: this.dataRowCount,
      partCount: this.parts.length,
      sizeBytes: packageBuffer.length,
      zipEntryCount: fileStrategy === 'SPLIT_ZIP' ? fileEntries.length : 0,
      files,
    });
    this.closed = true;
  }

  getFileManifest() {
    return this.manifest ?? {
      type: exportMimeType(this.format),
      fileName: `${this.baseFileName}-part-001.${this.format.toLowerCase()}`,
      format: this.format,
      fileStrategy: 'HEADER_ONLY',
      singleFileRowLimit: this.singleFileRowLimit,
      totalDataRows: this.dataRowCount,
      partCount: this.parts.length,
      files: [],
    };
  }
  getPackageBuffer() {
    return this.packageBuffer ?? Buffer.alloc(0);
  }
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createStoredZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.fileName, 'utf8');
    const content = entry.content;
    const checksum = crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, content);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(content.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + content.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, end]);
}

function normalizeExportFormat(format) {
  if (typeof format !== 'string' || format.trim() === '') {
    return 'XLSX';
  }
  return format.trim().toUpperCase();
}

function sanitizeExportFileName(value) {
  const normalized = typeof value === 'string' && value.trim() !== '' ? value.trim() : 'export';
  return normalized.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'export';
}

function exportMimeType(format) {
  return normalizeExportFormat(format) === 'CSV'
    ? 'text/csv'
    : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
}

function createChunkedZipExportFileWriter(options = {}) {
  return new InMemoryChunkedZipExportFileWriter(options);
}

function createStreamExportFileWriter(writable) {
  if (!writable || typeof writable.write !== 'function') {
    throw new ExportTaskError('INVALID_FILE_WRITER', 500, 'writable stream is required');
  }
  function writeChunk(chunk) {
    return new Promise((resolve, reject) => {
      const onError = (error) => {
        writable.off?.('drain', onDrain);
        reject(error);
      };
      const onDrain = () => {
        writable.off?.('error', onError);
        resolve();
      };
      writable.once?.('error', onError);
      const accepted = writable.write(chunk);
      if (accepted) {
        writable.off?.('error', onError);
        resolve();
      } else {
        writable.once?.('drain', onDrain);
      }
    });
  }
  return {
    async writeHeader(fields) {
      await writeChunk(fields.map((field) => field.header));
    },
    async writeRows(rows) {
      for (const row of rows) {
        await writeChunk(row);
      }
    },
    async close() {
      if (typeof writable.end !== 'function' || writable.writableEnded) {
        return;
      }
      await new Promise((resolve, reject) => {
        writable.once('finish', resolve);
        writable.once('error', reject);
        writable.end();
      });
    },
  };
}

function normalizeOssObjectKey(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ExportTaskError('FILE_NOT_AVAILABLE', 409, 'download file object key is missing');
  }
  return value.trim().replace(/^\/+/, '');
}

function normalizeOssBucket(value, fallback = 'export-results') {
  const bucket = typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new ExportTaskError('INVALID_OSS_BUCKET', 500, 'OSS bucket configuration is invalid');
  }
  return bucket;
}

function resolveFileObjectKey(file) {
  return file?.storage?.objectKey ?? file?.storage?.ossKey ?? file?.objectKey ?? file?.ossKey ?? file?.storage?.key;
}

function createAliyunOssStorageClient(config = {}) {
  const normalized = normalizeStorageConfig(config);
  const bucket = normalized.bucket;
  const endpoint = normalized.endpoint;
  const urlScheme = normalized.urlScheme;
  const signingSecret = typeof config.signingSecret === 'string' && config.signingSecret !== '' ? config.signingSecret : 'test-only-signing-secret';

  return {
    async signDownloadUrl({ file, expiresSeconds = normalized.signedUrlExpiresSeconds, now = new Date() } = {}) {
      const objectKey = normalizeOssObjectKey(resolveFileObjectKey(file));
      const ttl = normalizePositiveInteger(expiresSeconds, normalized.signedUrlExpiresSeconds, 'signedUrlExpiresSeconds');
      const expiresAt = new Date(Date.parse(now instanceof Date ? now.toISOString() : now) + ttl * 1000).toISOString();
      const expires = Math.floor(Date.parse(expiresAt) / 1000);
      const signature = crypto
        .createHmac('sha256', signingSecret)
        .update(`${bucket}\n${objectKey}\n${expires}`)
        .digest('hex');
      return {
        provider: 'aliyun-oss',
        bucket,
        objectKey,
        expiresAt,
        url: `${urlScheme}://${bucket}.${endpoint}/${encodeURI(objectKey)}?OSSAccessKeyId=temporary&Expires=${expires}&Signature=${signature}`,
      };
    },
    async createReadStream({ file, content } = {}) {
      if (content !== undefined) {
        return Readable.from(Buffer.isBuffer(content) ? content : Buffer.from(String(content)));
      }
      if (Buffer.isBuffer(file?.storage?.content)) {
        return Readable.from(file.storage.content);
      }
      if (Buffer.isBuffer(file?.content)) {
        return Readable.from(file.content);
      }
      throw new ExportTaskError('STREAM_CONTENT_NOT_AVAILABLE', 409, 'stream download content is not available');
    },
  };
}

function resolveDownloadMode({ requestedMode, file, storageConfig }) {
  const normalizedStorage = normalizeStorageConfig(storageConfig);
  const mode = typeof requestedMode === 'string' && requestedMode.trim() !== ''
    ? requestedMode.trim().toUpperCase()
    : normalizedStorage.downloadMode;
  if (!['SIGNED_URL', 'STREAM', 'AUTO'].includes(mode)) {
    throw new ExportTaskError('INVALID_DOWNLOAD_MODE', 400, 'download mode must be SIGNED_URL, STREAM, or AUTO');
  }
  if (mode === 'AUTO') {
    const sizeBytes = file?.sizeBytes ?? file?.storage?.sizeBytes ?? Number.MAX_SAFE_INTEGER;
    return sizeBytes <= normalizedStorage.streamMaxBytes ? 'STREAM' : 'SIGNED_URL';
  }
  return mode;
}

function toEpochMs(value) {
  const source = value instanceof Date ? value.toISOString() : value;
  const parsed = Date.parse(source);
  return Number.isNaN(parsed) ? NaN : parsed;
}

function addDaysIso(base, days) {
  const normalizedBase = normalizeIsoDateTime(base, 'baseDate');
  const normalizedDays = normalizePositiveInteger(days, DEFAULT_FILE_RETENTION_DAYS, 'retentionDays');
  return new Date(Date.parse(normalizedBase) + normalizedDays * 24 * 60 * 60 * 1000).toISOString();
}

function resolveTaskStorageConfig(task, registryRepository) {
  const registryEntry = task?.taskCode && registryRepository?.get?.(task.taskCode);
  return normalizeStorageConfig(registryEntry?.storage ?? registryEntry?.config?.storage ?? DEFAULT_OSS_CONFIG);
}

function resolveTaskFileExpiresAt(task, registryRepository) {
  const explicitExpiresAt = task?.file?.expiresAt ?? task?.expiresAt ?? task?.retentionExpiresAt;
  if (explicitExpiresAt) {
    return normalizeIsoDateTime(explicitExpiresAt, 'expiresAt');
  }
  const storageConfig = resolveTaskStorageConfig(task, registryRepository);
  const completedAt = task?.completedAt ?? task?.updatedAt ?? task?.createdAt;
  if (!completedAt) {
    return null;
  }
  return addDaysIso(completedAt, storageConfig.fileRetentionDays);
}

function resolveTaskHistoryExpiresAt(task, registryRepository) {
  const storageConfig = resolveTaskStorageConfig(task, registryRepository);
  const base = task?.updatedAt ?? task?.completedAt ?? task?.failedAt ?? task?.createdAt;
  if (!base) {
    return null;
  }
  return addDaysIso(base, storageConfig.historyRetentionDays);
}

function resolveCleanupStorageConfig(registryRepository) {
  const entries = typeof registryRepository?.list === 'function' ? registryRepository.list() : [];
  const entry = entries.find((item) => item?.storage || item?.config?.storage) ?? entries[0];
  return normalizeStorageConfig(entry?.storage ?? entry?.config?.storage ?? DEFAULT_OSS_CONFIG);
}

function createCleanupSummary({ checkedCount, expiredCount, deletedFileCount, deletedHistoryCount, dryRun }) {
  return {
    checkedCount,
    expiredCount,
    deletedFileCount,
    deletedHistoryCount,
    dryRun: dryRun === true,
  };
}

function isFileExpired(file, now) {
  if (!file?.expiresAt) {
    return false;
  }
  return toEpochMs(file.expiresAt) <= toEpochMs(now);
}

function resolveDownloadExpiration(task, now) {
  const expiresAt = task?.file?.expiresAt ?? task?.expiresAt ?? task?.retentionExpiresAt ?? null;
  const expired = task?.status === 'EXPIRED' || (expiresAt ? toEpochMs(expiresAt) <= toEpochMs(now) : false);
  return { expiresAt, expired };
}

function capSignedUrlExpiresSecondsByRetention(requestedSeconds, expiresAt, now) {
  const ttl = normalizePositiveInteger(requestedSeconds, DEFAULT_OSS_SIGNED_URL_EXPIRES_SECONDS, 'signedUrlExpiresSeconds');
  if (!expiresAt) {
    return ttl;
  }
  const remainingSeconds = Math.floor((toEpochMs(expiresAt) - toEpochMs(now)) / 1000);
  if (!Number.isFinite(remainingSeconds) || remainingSeconds <= 0) {
    throw new ExportTaskError('FILE_EXPIRED', 410, 'download file has expired');
  }
  return Math.min(ttl, remainingSeconds);
}

function normalizeFileNameForDownload(file) {
  return sanitizeExportFileName(file?.fileName ?? 'export-result');
}

function normalizeFileTypeForDownload(file) {
  return typeof file?.type === 'string' && file.type.trim() !== '' ? file.type.trim() : 'application/octet-stream';
}

function normalizeFileWriter(fileWriter) {
  if (fileWriter instanceof Writable || (fileWriter && typeof fileWriter.write === 'function' && typeof fileWriter.writeHeader !== 'function')) {
    return createStreamExportFileWriter(fileWriter);
  }
  if (fileWriter && typeof fileWriter.writeHeader === 'function' && typeof fileWriter.writeRows === 'function') {
    return fileWriter;
  }
  return createChunkedZipExportFileWriter();
}

function resolveSingleFileRowLimit({ task, metadata, service, explicitLimit }) {
  const registryEntry = task?.taskCode && service?.registryRepository?.get?.(task.taskCode);
  return normalizePositiveInteger(
    explicitLimit ?? metadata?.limits?.singleFileRowLimit ?? registryEntry?.limits?.singleFileRowLimit,
    DEFAULT_SINGLE_FILE_ROW_LIMIT,
    'singleFileRowLimit'
  );
}

function normalizePagination(value, fallback, { min, max }, fieldName) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new ExportTaskError(`INVALID_${fieldName.toUpperCase()}`, 400, `${fieldName} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

function toTaskListItem(task) {
  return {
    ...toTaskDetailResponse(task),
    taskCode: task.taskCode,
    format: task.format,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function createTaskListResponse(tasks, page, pageSize, total) {
  return {
    items: tasks.map(toTaskListItem),
    page,
    pageSize,
    total,
    hasMore: page * pageSize < total,
  };
}

function canSeeTaskByCallerContext(task, callerContext) {
  if (!callerContext || typeof callerContext !== 'object') {
    return false;
  }
  if (callerContext.listVisibility === 'ALL' || callerContext.taskVisibility === 'ALL') {
    return true;
  }
  return Boolean(
    callerContext.operatorId &&
      task.callerContext?.operatorId &&
      task.callerContext.operatorId === callerContext.operatorId
  );
}

function toTaskDetailResponse(task) {
  const totalCount = task.totalCount === null || task.totalCount === undefined ? null : toNonNegativeCount(task.totalCount, null);
  const processedCount = toNonNegativeCount(task.processedCount, 0);
  return {
    taskId: task.taskId,
    status: task.status,
    totalCount,
    processedCount,
    progressPercent: deriveProgressPercent(totalCount, processedCount, task.progressPercent),
    errorMessage: typeof task.errorMessage === 'string' && task.errorMessage !== '' ? task.errorMessage : null,
  };
}

function toTaskMutationResponse(task, extra = {}) {
  return {
    taskId: task.taskId,
    status: task.status,
    ...extra,
  };
}

function invalidTaskStateResponse(action, task) {
  return {
    status: 409,
    body: {
      errorCode: 'INVALID_TASK_STATE',
      message: `task status ${task.status} cannot be ${action}`,
      taskId: task.taskId,
      status: task.status,
    },
  };
}

function isCancelRequested(task) {
  return task?.cancelRequested === true;
}

function createTaskId(now = new Date()) {
  const timestamp = now.toISOString().replace(/[-:.TZ]/g, '');
  return `task_${timestamp}_${crypto.randomBytes(8).toString('hex')}`;
}

function createExportTaskCleanupJob(options = {}) {
  const service = options.service;
  const repository = options.repository ?? service?.repository;
  const registryRepository = options.registryRepository ?? service?.registryRepository;
  const storageClient = options.storageClient;
  const now = options.now ?? (() => new Date());
  const operationStorageConfig = normalizeStorageConfig(options.storageConfig ?? resolveCleanupStorageConfig(registryRepository));
  const batchSize = normalizePositiveInteger(options.batchSize, operationStorageConfig.cleanup.batchSize, 'cleanupBatchSize');
  const defaultDeleteExpiredFiles = options.deleteExpiredFiles ?? operationStorageConfig.cleanup.deleteExpiredFiles;
  const defaultDeleteExpiredHistory = options.deleteExpiredHistory ?? operationStorageConfig.cleanup.deleteExpiredHistory;
  const defaultDryRun = options.dryRun ?? operationStorageConfig.cleanup.dryRun;
  if (!repository || typeof repository.list !== 'function' || typeof repository.update !== 'function') {
    throw new ExportTaskError('INVALID_CLEANUP_REPOSITORY', 500, 'cleanup repository must support list/update');
  }

  async function deleteFileIfConfigured(task, currentNow, deletedFileKeys, failedFileDeletes) {
    const objectKey = resolveFileObjectKey(task.file);
    if (!objectKey || typeof storageClient?.deleteObject !== 'function') {
      return false;
    }
    try {
      await storageClient.deleteObject({ task, file: task.file, objectKey, now: currentNow });
      deletedFileKeys.push(objectKey);
      return true;
    } catch (error) {
      failedFileDeletes.push({ objectKey, message: sanitizeErrorMessage(error?.message, 'delete expired file failed') });
      return false;
    }
  }

  async function run(runOptions = {}) {
    // Given 已完成任务的文件保留期、历史保留期由外置 storage 配置决定（默认文件 15 天、历史 30 天）
    // When Cleanup Job 周期扫描任务
    // Then 到期文件标记 EXPIRED、可选删除 OSS 对象并写 CLEANUP 日志；无到期任务也返回空清理摘要且不报错。
    const currentNow = normalizeIsoDateTime(runOptions.now ?? now(), 'now');
    const size = normalizePositiveInteger(runOptions.batchSize, batchSize, 'cleanupBatchSize');
    const dryRun = runOptions.dryRun ?? defaultDryRun;
    const deleteExpiredFiles = runOptions.deleteExpiredFiles ?? defaultDeleteExpiredFiles;
    const deleteExpiredHistory = runOptions.deleteExpiredHistory ?? defaultDeleteExpiredHistory;
    assertCleanupPermission(operationStorageConfig, runOptions.callerContext);
    const tasks = repository.list({ page: 1, pageSize: size });
    const expiredTasks = [];
    const historyDeletedTasks = [];
    const deletedFileKeys = [];
    const failedFileDeletes = [];

    for (const task of tasks) {
      const fileExpiresAt = resolveTaskFileExpiresAt(task, registryRepository);
      const historyExpiresAt = resolveTaskHistoryExpiresAt(task, registryRepository);
      const fileExpired = task.status === 'COMPLETED' && fileExpiresAt && toEpochMs(fileExpiresAt) <= toEpochMs(currentNow);
      const historyExpired = historyExpiresAt && toEpochMs(historyExpiresAt) <= toEpochMs(currentNow);

      if (historyExpired && deleteExpiredHistory && typeof repository.delete === 'function') {
        if (!dryRun) {
          repository.delete(task.taskId);
        }
        historyDeletedTasks.push({ taskId: task.taskId, historyExpiresAt });
        continue;
      }

      if (!fileExpired) {
        continue;
      }

      const objectKey = resolveFileObjectKey(task.file);
      let fileDeleted = Boolean(task.file?.deletedAt || task.fileDeletedAt);
      if (!dryRun && deleteExpiredFiles && !fileDeleted) {
        fileDeleted = await deleteFileIfConfigured(task, currentNow, deletedFileKeys, failedFileDeletes);
      }
      const patch = {
        status: 'EXPIRED',
        fileExpiresAt,
        expiredAt: task.expiredAt ?? currentNow,
        updatedAt: currentNow,
        file: task.file
          ? {
              ...task.file,
              expiresAt: task.file.expiresAt ?? fileExpiresAt,
              expiredAt: task.file.expiredAt ?? currentNow,
              ...(fileDeleted ? { deletedAt: task.file.deletedAt ?? currentNow } : {}),
            }
          : task.file,
        ...(fileDeleted ? { fileDeletedAt: task.fileDeletedAt ?? currentNow } : {}),
      };
      const updated = dryRun ? { ...task, ...patch } : repository.update(task.taskId, patch);
      const logDetails = {
        result: 'EXPIRED',
        fileExpiresAt,
        historyExpiresAt,
        objectKey: objectKey ?? null,
        deleteExpiredFiles: deleteExpiredFiles === true,
        fileDeleted,
        dryRun,
      };
      service?.recordTaskEvent?.(task.taskId, {
        action: 'CLEANUP',
        status: updated.status,
        message: fileDeleted ? 'expired export file marked and deleted' : 'expired export file marked',
        callerContext: runOptions.callerContext ?? task.callerContext,
        createdAt: currentNow,
        details: logDetails,
      });
      expiredTasks.push({ taskId: task.taskId, fileExpiresAt, objectKey: objectKey ?? null, fileDeleted });
    }

    return {
      status: 200,
      body: {
        ...createCleanupSummary({
          checkedCount: tasks.length,
          expiredCount: expiredTasks.length,
          deletedFileCount: deletedFileKeys.length,
          deletedHistoryCount: historyDeletedTasks.length,
          dryRun,
        }),
        expiredTasks,
        deletedFileKeys,
        historyDeletedTasks,
        failedFileDeletes,
      },
    };
  }

  return { run };
}

function createExportTaskService(options = {}) {
  const registryRepository = options.registryRepository ?? new InMemoryExportRegistryRepository(options.registry ?? DEFAULT_REGISTRY);
  const repository = options.repository ?? new InMemoryExportTaskRepository();
  const auditLog = options.auditLog ?? new InMemoryAuditLog();
  const taskLog = options.taskLog ?? new InMemoryTaskLog();
  const now = options.now ?? (() => new Date());
  const idFactory = options.idFactory ?? (() => createTaskId(now()));
  const accessPolicy = options.accessPolicy ?? (() => ({ allowed: true }));
  const scheduler = createExportTaskScheduler({
    service: { repository, recordTaskEvent },
    repository,
    registryRepository,
    now,
    lockTtlMs: options.lockTtlMs,
    batchSize: options.schedulerBatchSize,
  });

  function getRegistryEntry(taskCode) {
    const normalizedTaskCode = normalizeTaskCode(taskCode);
    const entry = registryRepository.get(normalizedTaskCode);
    if (!entry) {
      throw new ExportTaskError('TASK_NOT_REGISTERED', 400, 'taskCode is not registered');
    }
    if (entry.enabled !== true) {
      throw new ExportTaskError('TASK_DISABLED', 409, 'taskCode is disabled');
    }
    return entry;
  }

  function resolveAccessDecision(task, callerContext) {
    const decision = accessPolicy(task, callerContext) ?? { allowed: true };
    if (decision.allowed === false) {
      throw new ExportTaskError('TASK_ACCESS_DENIED', 403, decision.message || 'permission denied');
    }
  }

  function appendTraceLogs(task, event) {
    // Given 创建/执行/失败/下载/取消/重试等关键生命周期事件发生
    // When 写入追踪日志
    // Then audit log 和 task log 都保留 taskId、action、失败原因、关键操作人和时间，并对敏感详情做基础脱敏。
    const createdAt = event.createdAt ?? now().toISOString();
    const callerContext = normalizeCallerContext(event.callerContext);
    const summary = createLogSummary({
      task,
      action: event.action,
      status: event.status,
      message: event.message,
      errorMessage: event.errorMessage,
      callerContext,
      createdAt,
      details: event.details,
    });
    taskLog.append(summary);
    const { message, details, status, errorMessage, ...baseAuditEntry } = summary;
    auditLog.append({
      ...baseAuditEntry,
      ...(summary.action === 'CREATE' ? {} : { status }),
      ...(errorMessage ? { errorMessage } : {}),
    });
    return summary;
  }

  function createTask(request) {
    const startedAt = Date.now();

    // Given 调用方已在自身边界完成认证，并传入 taskCode / queryParams / callerContext
    // When 创建导出任务
    // Then 导出服务只做 taskCode 注册启用和参数长度校验，写入 PENDING 并审计来源，不做自身认证/角色/数据范围判断。
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw new ExportTaskError('INVALID_REQUEST', 400, 'request body must be an object');
    }

    const registryEntry = getRegistryEntry(request.taskCode);
    const queryParams = request.queryParams ?? {};
    if (queryParams === null || Array.isArray(queryParams) || typeof queryParams !== 'object') {
      throw new ExportTaskError('INVALID_QUERY_PARAMS', 400, 'queryParams must be an object');
    }

    const queryParamBytes = byteLengthOfJson(queryParams);
    const maxQueryParamBytes = registryEntry.limits?.maxQueryParamBytes ?? DEFAULT_MAX_QUERY_PARAM_BYTES;
    if (queryParamBytes > maxQueryParamBytes) {
      throw new ExportTaskError('QUERY_PARAMS_TOO_LARGE', 400, 'queryParams exceeds maxQueryParamBytes');
    }

    const format = normalizeExportFormat(request.format);
    if (Array.isArray(registryEntry.supportedFormats) && !registryEntry.supportedFormats.map(normalizeExportFormat).includes(format)) {
      throw new ExportTaskError('UNSUPPORTED_FORMAT', 400, 'format is not supported by taskCode');
    }

    const callerContext = normalizeCallerContext(request.callerContext);
    const createdAt = now().toISOString();
    const taskId = idFactory();
    const task = repository.insert({
      taskId,
      taskCode: request.taskCode,
      format,
      queryParams,
      callerContext,
      status: 'PENDING',
      totalCount: null,
      processedCount: 0,
      progressPercent: 0,
      errorMessage: null,
      createdAt,
      updatedAt: createdAt,
    });

    appendTraceLogs(task, {
      action: 'CREATE',
      status: task.status,
      message: 'export task created',
      callerContext,
      createdAt,
    });

    return {
      status: 202,
      body: {
        taskId,
        status: task.status,
      },
      elapsedMs: Date.now() - startedAt,
    };
  }
  function getTaskDetail(taskId, options = {}) {
    // Given 调用方已在自身边界完成认证，并请求某个 taskId 的详情/进度
    // When 任务存在且调用方/外部策略未拒绝访问
    // Then 导出服务返回状态、总数、已处理数、进度和错误信息，不要求自身 auth header/session/token。
    const normalizedTaskId = normalizeTaskId(taskId);
    const callerContext = normalizeCallerContext(options.callerContext);
    const task = repository.get(normalizedTaskId);

    if (!task) {
      throw new ExportTaskError('TASK_NOT_FOUND', 404, 'task not found');
    }

    // Given 权限判断由调用方/其他服务完成或以外部策略注入
    // When 外部策略明确拒绝查看任务
    // Then 返回 403 且不泄露任务详情；导出服务不内置 role/org/dataScope 鉴权规则。
    resolveAccessDecision(task, callerContext);

    return {
      status: 200,
      body: toTaskDetailResponse(task),
    };
  }

  function listTasks(options = {}) {
    // Given 调用方已在自身边界完成认证，并传入可审计 callerContext
    // When 查询历史任务列表
    // Then 导出服务只基于已传入上下文做最小任务归属过滤：普通上下文看本人任务，显式 ALL 可见性看全局；不新增 role/org/dataScope 权限中心。
    const callerContext = normalizeCallerContext(options.callerContext);
    const page = normalizePagination(options.page, 1, { min: 1, max: 1000000 }, 'page');
    const pageSize = normalizePagination(options.pageSize, 20, { min: 1, max: 100 }, 'pageSize');
    const sortedTasks = repository.list({ page: 1, pageSize: Number.MAX_SAFE_INTEGER });
    const visibleTasks = sortedTasks.filter((task) => canSeeTaskByCallerContext(task, callerContext));
    const total = visibleTasks.length;
    const offset = (page - 1) * pageSize;

    return {
      status: 200,
      body: createTaskListResponse(visibleTasks.slice(offset, offset + pageSize), page, pageSize, total),
    };
  }

  function registerTaskCode(entry) {
    // Given 子系统按 provider contract 提供新的导出 taskCode 注册信息
    // When registry 创建注册项
    // Then taskCode 必须唯一；注册后的配置立即作为 createTask 的校验真相源。
    return {
      status: 201,
      body: registryRepository.create(entry),
    };
  }

  function listRegistryEntries() {
    return {
      status: 200,
      body: {
        items: registryRepository.list(),
      },
    };
  }

  function getRegistryTask(taskCode) {
    const entry = registryRepository.get(taskCode);
    if (!entry) {
      throw new ExportTaskError('TASK_NOT_REGISTERED', 404, 'taskCode is not registered');
    }
    return {
      status: 200,
      body: entry,
    };
  }

  function setRegistryEnabled(taskCode, enabled) {
    // Given taskCode 已注册且调用方同步启停状态
    // When 将 enabled 切换为 false 或 true
    // Then createTask 立即按最新 enabled 状态允许创建或返回 TASK_DISABLED。
    return {
      status: 200,
      body: registryRepository.setEnabled(taskCode, enabled),
    };
  }

  function syncRegistryConfig(taskCode, config) {
    // Given 已注册 taskCode 需要同步运行配置
    // When 写入配置补丁
    // Then registry/config 查询结果与后续创建任务限制保持一致。
    return {
      status: 200,
      body: registryRepository.syncConfig(taskCode, config),
    };
  }

  function recordTaskEvent(taskId, event = {}) {
    const normalizedTaskId = normalizeTaskId(taskId);
    const task = repository.get(normalizedTaskId);
    if (!task) {
      throw new ExportTaskError('TASK_NOT_FOUND', 404, 'task not found');
    }
    const summary = appendTraceLogs(task, event);
    return {
      status: 201,
      body: summary,
    };
  }

  function listTaskLogs(taskId, options = {}) {
    const normalizedTaskId = normalizeTaskId(taskId);
    const task = repository.get(normalizedTaskId);
    if (!task) {
      throw new ExportTaskError('TASK_NOT_FOUND', 404, 'task not found');
    }
    const callerContext = normalizeCallerContext(options.callerContext);
    resolveAccessDecision(task, callerContext);
    return {
      status: 200,
      body: {
        items: taskLog.listByTaskId(normalizedTaskId),
      },
    };
  }

  async function downloadTaskResult(taskId, options = {}) {
    const normalizedTaskId = normalizeTaskId(taskId);
    const callerContext = normalizeCallerContext(options.callerContext);
    const task = repository.get(normalizedTaskId);
    if (!task) {
      throw new ExportTaskError('TASK_NOT_FOUND', 404, 'task not found');
    }
    // Given 调用方请求下载导出结果，认证/权限已由调用方边界处理并透传 callerContext
    // When 任务已 COMPLETED、文件/任务未过期且外部访问策略允许
    // Then 默认返回阿里云 OSS 签名 URL；必要时走 stream 分支，并记录成功/拒绝/过期下载审计且不暴露裸 OSS 地址。
    const currentNow = (options.now ?? now()).toISOString();
    try {
      resolveAccessDecision(task, callerContext);
    } catch (error) {
      if (error instanceof ExportTaskError && error.code === 'TASK_ACCESS_DENIED') {
        appendTraceLogs(task, {
          action: 'DOWNLOAD',
          status: task.status,
          message: 'download denied by caller access policy',
          errorMessage: error.message,
          callerContext: callerContext ?? task.callerContext,
          createdAt: currentNow,
          details: { result: 'DENIED' },
        });
      }
      throw error;
    }
    const expiration = resolveDownloadExpiration(task, currentNow);
    if (expiration.expired) {
      appendTraceLogs(task, {
        action: 'DOWNLOAD',
        status: task.status,
        message: 'download file expired',
        errorMessage: 'download file has expired',
        callerContext: callerContext ?? task.callerContext,
        createdAt: currentNow,
        details: { result: 'EXPIRED', fileExpiresAt: expiration.expiresAt },
      });
      throw new ExportTaskError('FILE_EXPIRED', 410, 'download file has expired');
    }
    if (task.status !== 'COMPLETED') {
      throw new ExportTaskError('TASK_NOT_DOWNLOADABLE', 409, 'only completed tasks can be downloaded');
    }
    if (!task.file || typeof task.file !== 'object') {
      throw new ExportTaskError('FILE_NOT_AVAILABLE', 409, 'download file is not available');
    }

    const registryEntry = registryRepository.get(task.taskCode);
    const storageConfig = normalizeStorageConfig(options.storageConfig ?? registryEntry?.storage ?? registryEntry?.config?.storage ?? DEFAULT_OSS_CONFIG);
    const mode = resolveDownloadMode({ requestedMode: options.mode, file: task.file, storageConfig });
    const storageClient = options.storageClient ?? createAliyunOssStorageClient(storageConfig);
    const expiresSeconds = capSignedUrlExpiresSecondsByRetention(
      options.signedUrlExpiresSeconds ?? storageConfig.signedUrlExpiresSeconds,
      expiration.expiresAt,
      currentNow
    );
    let body;
    let logDetails;

    if (mode === 'STREAM') {
      if (typeof storageClient.createReadStream !== 'function') {
        throw new ExportTaskError('STREAM_NOT_SUPPORTED', 409, 'storage client does not support stream download');
      }
      body = {
        mode: 'STREAM',
        fileName: normalizeFileNameForDownload(task.file),
        contentType: normalizeFileTypeForDownload(task.file),
        sizeBytes: task.file.sizeBytes ?? task.file.storage?.sizeBytes ?? null,
        stream: await storageClient.createReadStream({ task, file: task.file }),
      };
      logDetails = {
        mode: 'STREAM',
        fileName: body.fileName,
        contentType: body.contentType,
        sizeBytes: body.sizeBytes,
      };
    } else {
      if (typeof storageClient.signDownloadUrl !== 'function') {
        throw new ExportTaskError('SIGNED_URL_NOT_SUPPORTED', 409, 'storage client does not support signed URL download');
      }
      const signed = await storageClient.signDownloadUrl({ task, file: task.file, expiresSeconds, now: currentNow });
      body = {
        mode: 'SIGNED_URL',
        provider: signed.provider ?? 'aliyun-oss',
        fileName: normalizeFileNameForDownload(task.file),
        contentType: normalizeFileTypeForDownload(task.file),
        sizeBytes: task.file.sizeBytes ?? task.file.storage?.sizeBytes ?? null,
        expiresAt: signed.expiresAt,
        fileExpiresAt: expiration.expiresAt,
        url: signed.url,
      };
      logDetails = {
        mode: 'SIGNED_URL',
        provider: body.provider,
        fileName: body.fileName,
        contentType: body.contentType,
        sizeBytes: body.sizeBytes,
        signedUrlExpiresAt: body.expiresAt,
        fileExpiresAt: expiration.expiresAt,
        objectKey: signed.objectKey ?? resolveFileObjectKey(task.file) ?? null,
      };
    }

    appendTraceLogs(task, {
      action: 'DOWNLOAD',
      status: task.status,
      message: mode === 'STREAM' ? 'download stream opened' : 'download signed url issued',
      callerContext: callerContext ?? task.callerContext,
      createdAt: currentNow,
      details: logDetails,
    });

    return {
      status: 200,
      body,
    };
  }

  function updateTaskProgress(taskId, patch = {}, options = {}) {
    const normalizedTaskId = normalizeTaskId(taskId);
    const existing = repository.get(normalizedTaskId);
    if (!existing) {
      throw new ExportTaskError('TASK_NOT_FOUND', 404, 'task not found');
    }
    const currentTotal = patch.totalCount !== undefined ? patch.totalCount : existing.totalCount;
    const currentProcessed = patch.processedCount !== undefined ? patch.processedCount : existing.processedCount;
    const normalized = normalizeProgressPatch({
      ...patch,
      progressPercent: patch.progressPercent ?? calculateProgressPercent(currentTotal, currentProcessed),
    });
    const updatedAt = (options.now ?? now()).toISOString();
    const updated = repository.update(normalizedTaskId, {
      ...normalized,
      updatedAt,
    });
    appendTraceLogs(updated, {
      action: 'PROGRESS',
      status: updated.status,
      message: 'export task progress updated',
      callerContext: options.callerContext ?? updated.callerContext,
      createdAt: updatedAt,
      details: {
        totalCount: updated.totalCount,
        processedCount: updated.processedCount,
        progressPercent: updated.progressPercent,
      },
    });
    return {
      status: 200,
      body: updated,
    };
  }

  function completeTask(taskId, options = {}) {
    const normalizedTaskId = normalizeTaskId(taskId);
    const existing = repository.get(normalizedTaskId);
    if (!existing) {
      throw new ExportTaskError('TASK_NOT_FOUND', 404, 'task not found');
    }
    const completedAt = (options.now ?? now()).toISOString();
    const totalCount = options.totalCount ?? existing.totalCount ?? existing.processedCount ?? 0;
    const processedCount = options.processedCount ?? existing.processedCount ?? totalCount;
    const updated = repository.update(normalizedTaskId, {
      status: 'COMPLETED',
      totalCount,
      processedCount,
      progressPercent: 100,
      errorMessage: null,
      lockOwnerId: null,
      lockAcquiredAt: null,
      lockExpiresAt: null,
      updatedAt: completedAt,
      completedAt,
      file: options.file ?? existing.file ?? null,
    });
    appendTraceLogs(updated, {
      action: 'COMPLETE',
      status: updated.status,
      message: 'export task completed',
      callerContext: options.callerContext ?? updated.callerContext,
      createdAt: completedAt,
      details: {
        totalCount: updated.totalCount,
        processedCount: updated.processedCount,
        progressPercent: updated.progressPercent,
        file: updated.file,
      },
    });
    return {
      status: 200,
      body: updated,
    };
  }

  function failTask(taskId, error, options = {}) {
    const normalizedTaskId = normalizeTaskId(taskId);
    const existing = repository.get(normalizedTaskId);
    if (!existing) {
      throw new ExportTaskError('TASK_NOT_FOUND', 404, 'task not found');
    }
    const failedAt = (options.now ?? now()).toISOString();
    const errorMessage = sanitizeErrorMessage(error?.message, 'export task failed');
    const errorCode = error?.code || options.errorCode || 'PROVIDER_UNKNOWN_ERROR';
    const safeDetails = redactLogDetails({
      ...(error?.details && typeof error.details === 'object' ? error.details : {}),
      ...(options.details && typeof options.details === 'object' ? options.details : {}),
    });
    const updated = repository.update(normalizedTaskId, {
      status: 'FAILED',
      errorMessage,
      errorCode,
      cancelRequested: false,
      cancelRequestedAt: null,
      lockOwnerId: null,
      lockAcquiredAt: null,
      lockExpiresAt: null,
      updatedAt: failedAt,
      failedAt,
    });
    appendTraceLogs(updated, {
      action: 'FAIL',
      status: updated.status,
      message: 'export task failed',
      errorMessage,
      callerContext: options.callerContext ?? updated.callerContext,
      createdAt: failedAt,
      details: {
        errorCode,
        ...safeDetails,
      },
    });
    return {
      status: error instanceof ExportTaskError ? error.status : 500,
      body: {
        errorCode,
        message: errorMessage,
      },
    };
  }

  function cancelTask(taskId, options = {}) {
    const normalizedTaskId = normalizeTaskId(taskId);
    const existing = repository.get(normalizedTaskId);
    if (!existing) {
      throw new ExportTaskError('TASK_NOT_FOUND', 404, 'task not found');
    }
    const canceledAt = (options.now ?? now()).toISOString();
    const callerContext = options.callerContext ?? existing.callerContext;

    // Given 用户请求取消 PENDING/FAILED/EXECUTING 任务
    // When 任务尚未执行或已失败，则直接进入 CANCELED；执行中只写内部 cancel_requested 标记
    // Then 对外状态只返回正式状态值，非法状态返回 INVALID_TASK_STATE。
    if (existing.status === 'PENDING' || existing.status === 'FAILED') {
      const updated = repository.update(normalizedTaskId, {
        status: 'CANCELED',
        cancelRequested: false,
        cancelRequestedAt: null,
        lockOwnerId: null,
        lockAcquiredAt: null,
        lockExpiresAt: null,
        updatedAt: canceledAt,
        canceledAt,
      });
      appendTraceLogs(updated, {
        action: 'CANCEL',
        status: updated.status,
        message: 'export task canceled',
        callerContext,
        createdAt: canceledAt,
        details: {
          fromStatus: existing.status,
        },
      });
      return {
        status: 200,
        body: toTaskMutationResponse(updated),
      };
    }

    if (existing.status === 'EXECUTING') {
      if (isCancelRequested(existing)) {
        return {
          status: 202,
          body: toTaskMutationResponse(existing, { message: 'cancel requested and will close at batch boundary' }),
        };
      }
      const updated = repository.update(normalizedTaskId, {
        cancelRequested: true,
        cancelRequestedAt: canceledAt,
        updatedAt: canceledAt,
      });
      appendTraceLogs(updated, {
        action: 'CANCEL',
        status: updated.status,
        message: 'export task cancel requested and will close at batch boundary',
        callerContext,
        createdAt: canceledAt,
        details: {
          fromStatus: existing.status,
          result: 'REQUESTED',
          cancelRequested: true,
        },
      });
      return {
        status: 202,
        body: toTaskMutationResponse(updated, { message: 'cancel requested and will close at batch boundary' }),
      };
    }

    return invalidTaskStateResponse('canceled', existing);
  }

  function closeCanceledExecutingTask(taskId, options = {}) {
    const normalizedTaskId = normalizeTaskId(taskId);
    const existing = repository.get(normalizedTaskId);
    if (!existing) {
      throw new ExportTaskError('TASK_NOT_FOUND', 404, 'task not found');
    }
    if (existing.status !== 'EXECUTING' || !isCancelRequested(existing)) {
      return null;
    }
    const canceledAt = (options.now ?? now()).toISOString();
    const updated = repository.update(normalizedTaskId, {
      status: 'CANCELED',
      cancelRequested: false,
      cancelRequestedAt: null,
      lockOwnerId: null,
      lockAcquiredAt: null,
      lockExpiresAt: null,
      updatedAt: canceledAt,
      canceledAt,
    });
    appendTraceLogs(updated, {
      action: 'CANCEL',
      status: updated.status,
      message: 'export task canceled at execution batch boundary',
      callerContext: options.callerContext ?? updated.callerContext,
      createdAt: canceledAt,
      details: {
        fromStatus: existing.status,
        cancelRequestedAt: existing.cancelRequestedAt ?? null,
        batchBoundary: true,
      },
    });
    return {
      status: 200,
      body: updated,
    };
  }

  function settleCanceledExecutingTask(taskOrId, options = {}) {
    const taskId = typeof taskOrId === 'string' ? taskOrId : taskOrId?.taskId;
    return closeCanceledExecutingTask(taskId, options);
  }

  function retryTask(taskId, options = {}) {
    const normalizedTaskId = normalizeTaskId(taskId);
    const existing = repository.get(normalizedTaskId);
    if (!existing) {
      throw new ExportTaskError('TASK_NOT_FOUND', 404, 'task not found');
    }
    const retriedAt = (options.now ?? now()).toISOString();
    const callerContext = options.callerContext ?? existing.callerContext;

    // Given 用户请求重试 PENDING/FAILED 任务
    // When FAILED 任务按同一 taskId 回到 PENDING，PENDING 重试保持待执行幂等
    // Then 清理上一轮失败/锁/文件状态并记录 RETRY；COMPLETED/EXECUTING/CANCELED/EXPIRED 返回非法状态错误。
    if (existing.status !== 'PENDING' && existing.status !== 'FAILED') {
      return invalidTaskStateResponse('retried', existing);
    }
    const updated = repository.update(normalizedTaskId, {
      status: 'PENDING',
      totalCount: null,
      processedCount: 0,
      progressPercent: 0,
      errorMessage: null,
      errorCode: null,
      cancelRequested: false,
      cancelRequestedAt: null,
      lockOwnerId: null,
      lockAcquiredAt: null,
      lockExpiresAt: null,
      failedAt: null,
      completedAt: null,
      file: null,
      updatedAt: retriedAt,
      retriedAt,
    });
    appendTraceLogs(updated, {
      action: 'RETRY',
      status: updated.status,
      message: existing.status === 'PENDING' ? 'export task retry kept pending' : 'export task retried',
      callerContext,
      createdAt: retriedAt,
      details: {
        fromStatus: existing.status,
        previousErrorCode: existing.errorCode ?? null,
      },
    });
    return {
      status: 200,
      body: toTaskMutationResponse(updated),
    };
  }

  function claimNextTask(options = {}) {
    return scheduler.claimNextTask(options);
  }

  function pollPendingTasks(options = {}) {
    return scheduler.poll(options);
  }

  function cleanupExpiredTasks(options = {}) {
    const job = createExportTaskCleanupJob({
      service: { repository, registryRepository, recordTaskEvent },
      repository,
      registryRepository,
      storageClient: options.storageClient,
      now: options.now ? () => options.now : now,
      batchSize: options.batchSize,
      deleteExpiredFiles: options.deleteExpiredFiles,
      deleteExpiredHistory: options.deleteExpiredHistory,
    });
    return job.run(options);
  }

  return {
    createTask,
    getTaskDetail,
    listTasks,
    claimNextTask,
    pollPendingTasks,
    updateTaskProgress,
    completeTask,
    failTask,
    cancelTask,
    closeCanceledExecutingTask,
    settleCanceledExecutingTask,
    retryTask,
    downloadTaskResult,
    cleanupExpiredTasks,
    recordTaskEvent,
    listTaskLogs,
    registerTaskCode,
    listRegistryEntries,
    getRegistryTask,
    setRegistryEnabled,
    syncRegistryConfig,
    repository,
    auditLog,
    taskLog,
    registryRepository,
    get registry() {
      return registryRepository.asObject();
    },
  };
}

function createExportTaskScheduler(options = {}) {
  const service = options.service;
  const repository = options.repository ?? service?.repository;
  const registryRepository = options.registryRepository;
  if (!repository || typeof repository.claimNextPendingTask !== 'function') {
    throw new ExportTaskError('INVALID_SCHEDULER_REPOSITORY', 500, 'scheduler repository must support atomic claim');
  }
  const now = options.now ?? (() => new Date());
  const lockTtlMs = normalizePositiveInteger(options.lockTtlMs, 5 * 60 * 1000, 'lockTtlMs');
  const batchSize = normalizePositiveInteger(options.batchSize, 1, 'batchSize');

  function claimNextTask({ ownerId, callerContext, lockTtlMs: overrideLockTtlMs } = {}) {
    // Given 多个 scheduler 实例同时轮询 PENDING 任务，或 EXECUTING 任务锁已过期
    // When 通过仓储执行单条原子抢锁
    // Then 只有抢锁成功的实例把任务流转为 EXECUTING 并获得 lockOwnerId/lockExpiresAt，其它实例拿不到同一任务。
    const currentNow = now().toISOString();
    const ttlMs = normalizePositiveInteger(overrideLockTtlMs, lockTtlMs, 'lockTtlMs');
    const skippedBySubsystemConcurrency = [];
    const lockedTask = repository.claimNextPendingTask({
      ownerId,
      now: currentNow,
      lockExpiresAt: new Date(Date.parse(currentNow) + ttlMs).toISOString(),
      canClaim: (candidateTask) => {
        if (!registryRepository) {
          return true;
        }
        // Given registry/config 为每个 taskCode 声明所属 subsystem 和并发上限
        // When scheduler 准备抢占该 subsystem 的下一条任务
        // Then 先统计未过期 EXECUTING 数，达到上限时跳过本候选并等待后续轮询，避免打爆单个子系统。
        const subsystem = resolveTaskSubsystem(candidateTask, registryRepository);
        const limit = resolveSubsystemConcurrencyLimit(candidateTask, registryRepository);
        const activeCount = countActiveTasksBySubsystem(repository, registryRepository, subsystem, currentNow);
        if (activeCount >= limit) {
          skippedBySubsystemConcurrency.push({
            taskId: candidateTask.taskId,
            taskCode: candidateTask.taskCode,
            subsystem,
            activeCount,
            limit,
            reason: 'SUBSYSTEM_CONCURRENCY_LIMIT_REACHED',
          });
          return false;
        }
        return true;
      },
    });
    if (!lockedTask) {
      return {
        status: 204,
        body: null,
        skippedBySubsystemConcurrency,
      };
    }
    if (service?.recordTaskEvent) {
      service.recordTaskEvent(lockedTask.taskId, {
        action: 'EXECUTE',
        status: lockedTask.status,
        message: 'scheduler claimed task for execution',
        callerContext: callerContext ?? lockedTask.callerContext,
        createdAt: currentNow,
        details: {
          lockOwnerId: lockedTask.lockOwnerId,
          lockExpiresAt: lockedTask.lockExpiresAt,
          lockVersion: lockedTask.lockVersion,
        },
      });
    }
    return {
      status: 200,
      body: lockedTask,
      skippedBySubsystemConcurrency,
    };
  }

  function poll({ ownerId, callerContext, batchSize: overrideBatchSize, lockTtlMs: overrideLockTtlMs } = {}) {
    // Given scheduler 周期轮询 MySQL 待执行任务
    // When 本轮最多抢占 batchSize 条任务
    // Then 空队列安全结束；有任务时返回本实例实际抢锁成功的 EXECUTING 任务集合。
    const size = normalizePositiveInteger(overrideBatchSize, batchSize, 'batchSize');
    const claimed = [];
    const skippedBySubsystemConcurrency = [];
    for (let index = 0; index < size; index += 1) {
      const response = claimNextTask({ ownerId, callerContext, lockTtlMs: overrideLockTtlMs });
      skippedBySubsystemConcurrency.push(...(response.skippedBySubsystemConcurrency ?? []));
      if (response.status !== 200) {
        break;
      }
      claimed.push(response.body);
    }
    return {
      status: 200,
      body: {
        claimed,
        skippedBySubsystemConcurrency,
      },
    };
  }

  return {
    claimNextTask,
    poll,
  };
}


function createExportTaskExecutor(options = {}) {
  const service = options.service;
  const providerClient = options.providerClient;
  const fileWriter = normalizeFileWriter(options.fileWriter);
  const storageClient = options.storageClient;
  const retryPolicy = normalizeRetryPolicy(options.retryPolicy);
  const now = options.now ?? (() => new Date());
  const requestIdFactory = options.requestIdFactory ?? ((task, api, cursorToken = '') => `${task.taskId}:${api}:${cursorToken || 'first'}`);
  assertProviderClient(providerClient);
  if (!service?.repository || typeof service.updateTaskProgress !== 'function' || typeof service.completeTask !== 'function' || typeof service.failTask !== 'function') {
    throw new ExportTaskError('INVALID_EXECUTOR_SERVICE', 500, 'executor service must expose repository and task state helpers');
  }

  async function callProviderWithRetry({ api, task, request, invoke }) {
    const policy = retryPolicy[api];
    let lastError;
    for (let attempt = 1; attempt <= policy.maxAttempts; attempt += 1) {
      try {
        return await invoke(request);
      } catch (error) {
        lastError = error;
        if (error && typeof error === 'object') {
          error.phase = api;
        }
        if (attempt >= policy.maxAttempts || !isRetryableProviderError(error)) {
          throw error;
        }
        service.recordTaskEvent(task.taskId, {
          action: 'RETRY',
          status: 'EXECUTING',
          message: `retrying provider ${api}`,
          errorMessage: sanitizeErrorMessage(error?.message, 'provider call failed before retry'),
          callerContext: task.callerContext,
          createdAt: now().toISOString(),
          details: {
            phase: api,
            attempt: attempt + 1,
            maxAttempts: policy.maxAttempts,
            requestId: request.requestId,
            cursorToken: request.cursorToken ?? null,
            snapshotToken: request.snapshotToken ?? null,
            errorCode: error?.code ?? 'PROVIDER_UNKNOWN_ERROR',
            ...(error?.details && typeof error.details === 'object' ? error.details : {}),
          },
        });
      }
    }
    throw lastError;
  }

  async function executeTask(taskId, options = {}) {
    const normalizedTaskId = normalizeTaskId(taskId);
    const task = service.repository.get(normalizedTaskId);
    if (!task) {
      throw new ExportTaskError('TASK_NOT_FOUND', 404, 'task not found');
    }
    try {
      // Given scheduler has claimed an EXECUTING task and provider contract v1 is locked
      // When executing XLSX/CSV main path
      // Then call provider metadata -> count -> cursor query in order, stream rows without buffering full dataset, split files over the configured row limit into a ZIP manifest, and keep empty exports as a header-only file.
      const metadataRequest = createProviderRequest({
        task,
        requestId: requestIdFactory(task, 'metadata'),
      });
      const metadata = await callProviderWithRetry({
        api: 'metadata',
        task,
        request: metadataRequest,
        invoke: (request) => providerClient.metadata(request),
      });

      if (isRendererFormat(task.format)) {
        // Given Word/PDF/CUSTOM tasks use provider-owned complex templates
        // When the worker executes a render format
        // Then route metadata -> render only, record render failure with standard provider errors, and keep provider_gap/renderer_failure as internal analysis tags rather than public task states.
        assertRenderProviderClient(providerClient);
        assertRendererCapability(metadata, task);
        const renderRequest = createProviderRequest({
          task,
          requestId: requestIdFactory(task, 'render'),
          extra: {
            templateCode: options.templateCode ?? task.queryParams?.templateCode,
            renderOptions: clonePlainObject(options.renderOptions ?? task.queryParams?.renderOptions),
          },
        });
        const renderResponse = await callProviderWithRetry({
          api: 'render',
          task,
          request: renderRequest,
          invoke: (request) => providerClient.render(request),
        });
        const fileManifest = createRenderFileManifest(renderResponse, task);
        service.updateTaskProgress(normalizedTaskId, {
          totalCount: 1,
          processedCount: 1,
          progressPercent: 100,
        }, { now: now(), callerContext: task.callerContext });
        return service.completeTask(normalizedTaskId, {
          totalCount: 1,
          processedCount: 1,
          now: now(),
          callerContext: task.callerContext,
          file: fileManifest,
        });
      }

      assertQueryProviderClient(providerClient);
      const pageSize = normalizeProviderPageSize(options.pageSize, metadata);
      const singleFileRowLimit = resolveSingleFileRowLimit({ task, metadata, service, explicitLimit: options.singleFileRowLimit });
      if (typeof fileWriter.configure === 'function') {
        fileWriter.configure({
          singleFileRowLimit,
          format: task.format,
          baseFileName: `${task.taskCode}-${task.taskId}`,
        });
      }
      await fileWriter.writeHeader(metadata.fields ?? []);

      const countRequest = createProviderRequest({
        task,
        requestId: requestIdFactory(task, 'count'),
      });
      const countResponse = await callProviderWithRetry({
        api: 'count',
        task,
        request: countRequest,
        invoke: (request) => providerClient.count(request),
      });
      const totalCount = Number.isInteger(countResponse.totalCount) && countResponse.totalCount >= 0 ? countResponse.totalCount : null;
      service.updateTaskProgress(normalizedTaskId, {
        totalCount,
        processedCount: 0,
        progressPercent: 0,
      }, { now: now(), callerContext: task.callerContext });

      let cursorToken = null;
      let processedCount = 0;
      let hasMore = true;
      while (hasMore) {
        const queryRequest = createProviderRequest({
          task,
          requestId: requestIdFactory(task, 'query', cursorToken),
          extra: {
            pageSize,
            cursorToken,
            snapshotToken: countResponse.snapshotToken,
          },
        });
        const queryResponse = await callProviderWithRetry({
          api: 'query',
          task,
          request: queryRequest,
          invoke: (request) => providerClient.query(request),
        });
        const rows = Array.isArray(queryResponse.rows) ? queryResponse.rows : [];
        await fileWriter.writeRows(rows);
        processedCount = Number.isInteger(queryResponse.processedCount) && queryResponse.processedCount >= processedCount
          ? queryResponse.processedCount
          : processedCount + rows.length;
        hasMore = queryResponse.hasMore === true;
        cursorToken = hasMore ? queryResponse.nextCursorToken : null;
        if (hasMore && (typeof cursorToken !== 'string' || cursorToken.trim() === '')) {
          throw new ExportTaskError('PROVIDER_INVALID_CURSOR', 500, 'provider query must return nextCursorToken when hasMore=true');
        }
        service.updateTaskProgress(normalizedTaskId, {
          totalCount,
          processedCount,
          progressPercent: calculateProgressPercent(totalCount, processedCount),
        }, { now: now(), callerContext: task.callerContext });
        const cancelClosure = service.closeCanceledExecutingTask?.(normalizedTaskId, {
          now: now(),
          callerContext: task.callerContext,
        });
        if (cancelClosure) {
          await fileWriter.close?.();
          return cancelClosure;
        }
      }
      await fileWriter.close?.();
      const baseFileManifest = typeof fileWriter.getFileManifest === 'function'
        ? fileWriter.getFileManifest()
        : { writer: fileWriter.constructor?.name || 'ExportFileWriter' };
      let fileManifest = baseFileManifest;
      if (storageClient && typeof storageClient.upload === 'function') {
        const uploadResult = await storageClient.upload({
          task: { ...task, totalCount: totalCount ?? processedCount, processedCount },
          fileManifest: baseFileManifest,
          content: typeof fileWriter.getPackageBuffer === 'function' ? fileWriter.getPackageBuffer() : undefined,
        }).catch((error) => {
          if (error && typeof error === 'object') {
            error.phase = 'oss-upload';
          }
          throw error;
        });
        fileManifest = {
          ...baseFileManifest,
          storage: uploadResult ?? {},
        };
      }
      const completed = service.completeTask(normalizedTaskId, {
        totalCount: totalCount ?? processedCount,
        processedCount,
        now: now(),
        callerContext: task.callerContext,
        file: fileManifest,
      });
      return completed;
    } catch (error) {
      await fileWriter.close?.().catch?.(() => {});
      return service.failTask(normalizedTaskId, error, {
        now: now(),
        callerContext: task.callerContext,
        details: {
          failedPhase: error?.details?.phase ?? error?.phase,
        },
      });
    }
  }

  return {
    executeTask,
  };
}

function mapErrorToResponse(error) {
  if (error instanceof ExportTaskError) {
    return {
      status: error.status,
      body: {
        errorCode: error.code,
        message: error.message,
      },
    };
  }
  throw error;
}

function handleCreateExportTaskRequest(service, httpRequest) {
  if (httpRequest?.method !== 'POST' || httpRequest?.path !== '/api/export/tasks') {
    return {
      status: 404,
      body: {
        errorCode: 'NOT_FOUND',
        message: 'route not found',
      },
    };
  }

  try {
    return service.createTask(httpRequest.body);
  } catch (error) {
    return mapErrorToResponse(error);
  }
}

function handleListExportTasksRequest(service, httpRequest) {
  if (httpRequest?.method !== 'GET' || httpRequest?.path !== '/api/export/tasks') {
    return {
      status: 404,
      body: {
        errorCode: 'NOT_FOUND',
        message: 'route not found',
      },
    };
  }

  try {
    return service.listTasks({
      page: httpRequest.query?.page,
      pageSize: httpRequest.query?.pageSize,
      callerContext: httpRequest.callerContext,
    });
  } catch (error) {
    return mapErrorToResponse(error);
  }
}

function handleGetExportTaskRequest(service, httpRequest) {
  if (httpRequest?.method !== 'GET') {
    return {
      status: 404,
      body: {
        errorCode: 'NOT_FOUND',
        message: 'route not found',
      },
    };
  }

  const match = typeof httpRequest.path === 'string' && httpRequest.path.match(/^\/api\/export\/tasks\/([^/]+)$/);
  if (!match) {
    return {
      status: 404,
      body: {
        errorCode: 'NOT_FOUND',
        message: 'route not found',
      },
    };
  }

  try {
    return service.getTaskDetail(decodeURIComponent(match[1]), {
      callerContext: httpRequest.callerContext,
    });
  } catch (error) {
    return mapErrorToResponse(error);
  }
}

function handleDownloadExportTaskRequest(service, httpRequest) {
  if (httpRequest?.method !== 'GET') {
    return {
      status: 404,
      body: {
        errorCode: 'NOT_FOUND',
        message: 'route not found',
      },
    };
  }

  const match = typeof httpRequest.path === 'string' && httpRequest.path.match(/^\/api\/export\/tasks\/([^/]+)\/download$/);
  if (!match) {
    return {
      status: 404,
      body: {
        errorCode: 'NOT_FOUND',
        message: 'route not found',
      },
    };
  }

  try {
    return Promise.resolve(service.downloadTaskResult(decodeURIComponent(match[1]), {
      callerContext: httpRequest.callerContext,
      mode: httpRequest.query?.mode,
      storageClient: httpRequest.storageClient,
      storageConfig: httpRequest.storageConfig,
      signedUrlExpiresSeconds: httpRequest.query?.signedUrlExpiresSeconds,
    })).catch((error) => mapErrorToResponse(error));
  } catch (error) {
    return mapErrorToResponse(error);
  }
}

function handleTaskLogRequest(service, httpRequest) {
  if (httpRequest?.method !== 'GET') {
    return {
      status: 404,
      body: {
        errorCode: 'NOT_FOUND',
        message: 'route not found',
      },
    };
  }

  const match = typeof httpRequest.path === 'string' && httpRequest.path.match(/^\/api\/export\/tasks\/([^/]+)\/logs$/);
  if (!match) {
    return {
      status: 404,
      body: {
        errorCode: 'NOT_FOUND',
        message: 'route not found',
      },
    };
  }

  try {
    return service.listTaskLogs(decodeURIComponent(match[1]), {
      callerContext: httpRequest.callerContext,
    });
  } catch (error) {
    return mapErrorToResponse(error);
  }
}

function handleTaskMutationRequest(service, httpRequest) {
  if (httpRequest?.method !== 'POST') {
    return {
      status: 404,
      body: {
        errorCode: 'NOT_FOUND',
        message: 'route not found',
      },
    };
  }

  const match = typeof httpRequest.path === 'string' && httpRequest.path.match(/^\/api\/export\/tasks\/([^/]+)\/(cancel|retry)$/);
  if (!match) {
    return {
      status: 404,
      body: {
        errorCode: 'NOT_FOUND',
        message: 'route not found',
      },
    };
  }

  try {
    const taskId = decodeURIComponent(match[1]);
    if (match[2] === 'cancel') {
      return service.cancelTask(taskId, { callerContext: httpRequest.callerContext });
    }
    return service.retryTask(taskId, { callerContext: httpRequest.callerContext });
  } catch (error) {
    return mapErrorToResponse(error);
  }
}

function handleExportTaskRequest(service, httpRequest) {
  if (httpRequest?.method === 'POST' && typeof httpRequest.path === 'string' && /\/(cancel|retry)$/.test(httpRequest.path)) {
    return handleTaskMutationRequest(service, httpRequest);
  }
  if (httpRequest?.method === 'POST' && httpRequest?.path === '/api/export/tasks') {
    return handleCreateExportTaskRequest(service, httpRequest);
  }
  if (httpRequest?.method === 'GET' && httpRequest?.path === '/api/export/tasks') {
    return handleListExportTasksRequest(service, httpRequest);
  }
  if (httpRequest?.method === 'GET' && typeof httpRequest.path === 'string' && /\/download$/.test(httpRequest.path)) {
    return handleDownloadExportTaskRequest(service, httpRequest);
  }
  if (httpRequest?.method === 'GET' && typeof httpRequest.path === 'string' && /\/logs$/.test(httpRequest.path)) {
    return handleTaskLogRequest(service, httpRequest);
  }
  if (httpRequest?.method === 'GET') {
    return handleGetExportTaskRequest(service, httpRequest);
  }
  return {
    status: 404,
    body: {
      errorCode: 'NOT_FOUND',
      message: 'route not found',
    },
  };
}

function handleRegistryRequest(service, httpRequest) {
  try {
    if (httpRequest?.method === 'POST' && httpRequest?.path === '/api/export/registries') {
      return service.registerTaskCode(httpRequest.body);
    }
    if (httpRequest?.method === 'GET' && httpRequest?.path === '/api/export/registries') {
      return service.listRegistryEntries();
    }

    const match = typeof httpRequest?.path === 'string' && httpRequest.path.match(/^\/api\/export\/registries\/([^/]+)(?:\/(enabled|config))?$/);
    if (!match) {
      return {
        status: 404,
        body: {
          errorCode: 'NOT_FOUND',
          message: 'route not found',
        },
      };
    }

    const taskCode = decodeURIComponent(match[1]);
    const subresource = match[2];
    if (httpRequest.method === 'GET' && !subresource) {
      return service.getRegistryTask(taskCode);
    }
    if (httpRequest.method === 'PATCH' && subresource === 'enabled') {
      return service.setRegistryEnabled(taskCode, httpRequest.body?.enabled);
    }
    if (httpRequest.method === 'PATCH' && subresource === 'config') {
      return service.syncRegistryConfig(taskCode, httpRequest.body?.config);
    }

    return {
      status: 404,
      body: {
        errorCode: 'NOT_FOUND',
        message: 'route not found',
      },
    };
  } catch (error) {
    return mapErrorToResponse(error);
  }
}

module.exports = {
  DEFAULT_MAX_QUERY_PARAM_BYTES,
  DEFAULT_SINGLE_FILE_ROW_LIMIT,
  DEFAULT_OSS_SIGNED_URL_EXPIRES_SECONDS,
  DEFAULT_DOWNLOAD_STREAM_MAX_BYTES,
  DEFAULT_DOWNLOAD_MODE,
  DEFAULT_FILE_RETENTION_DAYS,
  DEFAULT_HISTORY_RETENTION_DAYS,
  DEFAULT_OSS_CONFIG,
  DEFAULT_REGISTRY,
  ExportTaskError,
  InMemoryExportTaskRepository,
  InMemoryExportRegistryRepository,
  InMemoryAuditLog,
  InMemoryTaskLog,
  createExportTaskService,
  createExportTaskScheduler,
  createExportTaskExecutor,
  createExportTaskCleanupJob,
  InMemoryExportFileWriter,
  InMemoryChunkedZipExportFileWriter,
  createChunkedZipExportFileWriter,
  createStreamExportFileWriter,
  createAliyunOssStorageClient,
  handleCreateExportTaskRequest,
  handleListExportTasksRequest,
  handleGetExportTaskRequest,
  handleDownloadExportTaskRequest,
  handleTaskLogRequest,
  handleTaskMutationRequest,
  handleExportTaskRequest,
  handleRegistryRequest,
  mapErrorToResponse,
  canSeeTaskByCallerContext,
  toTaskListItem,
  toTaskDetailResponse,
  sanitizeErrorMessage,
  isCancelRequested,
  redactLogDetails,
  isLockExpired,
  DEFAULT_SUBSYSTEM_CONCURRENCY_LIMIT,
  resolveTaskSubsystem,
  resolveSubsystemConcurrencyLimit,
  countActiveTasksBySubsystem,
  normalizeStorageConfig,
  resolveDownloadMode,
  calculateProgressPercent,
  TRACEABLE_TASK_ACTIONS,
};
