const DEFAULT_OSS_SIGNED_URL_EXPIRES_SECONDS = 300;
const DEFAULT_DOWNLOAD_STREAM_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_DOWNLOAD_MODE = 'SIGNED_URL';
const DEFAULT_FILE_RETENTION_DAYS = 15;
const DEFAULT_HISTORY_RETENTION_DAYS = 30;
const DEFAULT_CLEANUP_BATCH_SIZE = 500;

const DEFAULT_EXPORT_STORAGE_CONFIG = Object.freeze({
  provider: 'aliyun-oss',
  bucket: 'export-results',
  endpoint: 'oss-cn-hangzhou.aliyuncs.com',
  urlScheme: 'https',
  objectKeyPrefix: 'exports',
  signedUrlExpiresSeconds: DEFAULT_OSS_SIGNED_URL_EXPIRES_SECONDS,
  downloadMode: DEFAULT_DOWNLOAD_MODE,
  streamMaxBytes: DEFAULT_DOWNLOAD_STREAM_MAX_BYTES,
  fileRetentionDays: DEFAULT_FILE_RETENTION_DAYS,
  historyRetentionDays: DEFAULT_HISTORY_RETENTION_DAYS,
  cleanup: Object.freeze({
    batchSize: DEFAULT_CLEANUP_BATCH_SIZE,
    deleteExpiredFiles: false,
    deleteExpiredHistory: false,
    dryRun: false,
  }),
  cleanupPermission: Object.freeze({
    enabled: false,
    allowedCallerServices: Object.freeze(['cleanup-job', 'export-admin']),
    allowedOperatorIds: Object.freeze(['system-cleanup']),
  }),
});

module.exports = {
  DEFAULT_OSS_SIGNED_URL_EXPIRES_SECONDS,
  DEFAULT_DOWNLOAD_STREAM_MAX_BYTES,
  DEFAULT_DOWNLOAD_MODE,
  DEFAULT_FILE_RETENTION_DAYS,
  DEFAULT_HISTORY_RETENTION_DAYS,
  DEFAULT_CLEANUP_BATCH_SIZE,
  DEFAULT_EXPORT_STORAGE_CONFIG,
};
