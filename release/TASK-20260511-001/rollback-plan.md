# Rollback Plan：统一导出平台

- Task ID: TASK-20260511-001
- Scope: 统一导出平台一期能力；不执行生产部署。

## 1. 回滚目标

在导出任务创建、执行、下载、清理或多实例调度出现生产风险时，快速停止新增导出任务并保护已有业务查询链路。

## 2. 回滚策略

| Level | Trigger | Action | Expected Result |
| --- | --- | --- | --- |
| L1 配置降级 | 单个 taskCode 异常、provider 报错上升 | 将对应 taskCode `enabled=false` | 新任务拒绝创建；历史查询不受影响 |
| L2 调度暂停 | 执行失败率/OSS 上传失败率异常 | 暂停 scheduler/worker 或设置并发为 0 | PENDING 保留，避免继续消耗下游资源 |
| L3 下载降级 | 签名 URL 失败或权限异常 | 禁用下载入口或切换 stream 分支（如已验证） | 避免暴露错误链接或越权下载 |
| L4 版本回退 | 平台 API 变更造成不可接受影响 | 回退 export API/service 相关提交或关闭路由 | 恢复发布前行为 |

## 3. 数据处理

- PENDING：保留，可在修复后重试。
- EXECUTING：批次边界完成后取消或标记失败，禁止硬删除。
- COMPLETED：保留文件与审计，必要时禁用下载。
- FAILED/CANCELED/EXPIRED：保留审计日志用于复盘。

## 4. 回滚验证

- 创建已禁用 taskCode 应返回 `TASK_DISABLED`。
- scheduler 不再 claim 新任务。
- 历史任务查询仍可返回已有记录。
- 下载禁用/过期/无权限返回明确错误码。
- 审计日志记录回滚操作来源。

## 5. 恢复条件

- 根因定位并修复。
- 回归测试通过。
- staging smoke 通过。
- 发布负责人确认恢复 taskCode 或 scheduler。
