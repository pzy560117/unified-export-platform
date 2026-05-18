# Staging Smoke Plan：统一导出平台

## 目标

补齐本地 QA 无法覆盖的真实环境验证：MySQL、阿里云 OSS、多实例、100000+ 数据压测。

## Smoke Cases

| ID | Case | Expected |
| --- | --- | --- |
| SMOKE-001 | 真实 MySQL 创建任务并查询详情 | PENDING -> EXECUTING -> COMPLETED/FAILED 状态可追溯 |
| SMOKE-002 | 两个 worker 同时抢同一 PENDING 任务 | 只有一个 worker 成功 claim |
| SMOKE-003 | 同 taskCode 并发超过配置 | 超出任务等待/跳过，不打爆子系统 |
| SMOKE-004 | 阿里云 OSS 上传与签名 URL 下载 | 上传成功，URL 不泄露密钥，TTL 不超过保留期 |
| SMOKE-005 | stream 下载分支 | 大文件/配置分支可流式返回 |
| SMOKE-006 | 过期文件 cleanup | 标记 EXPIRED；有权限时删除对象；失败有日志 |
| SMOKE-007 | 100000+ 采购订单样板导出 | 分片/ZIP 符合策略，耗时和资源在阈值内 |
| SMOKE-008 | Word/PDF/CUSTOM renderer | metadata -> render，失败可追溯 |

## Evidence

- 保存命令、日志、taskId、objectKey、耗时、文件大小、失败栈脱敏结果。
- 写入本目录下 `staging-smoke-result.md` 后可将 R-001/R-002 从 pending 改为 accepted/closed。
