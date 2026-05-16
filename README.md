# 统一导出平台项目产物

本仓库由产品开发团队流程自动初始化，承载 TASK-20260511-001 / FEAT-EXPORT-PLATFORM-001 的 PRD、规划、门禁和协作产物。

## 当前状态

- PRD Gate：已通过（基于人工确认）
- 当前阶段：planning / ready_for_issue_revision
- 主要 PRD：`requirements/TASK-20260511-001/unified-export-platform-prd-main.md`
- Issue 拆分：`planning/issues/TASK-20260511-001/issue-split.md`
- 契约索引：`docs/contracts/README.md`
- Provider Contract：`docs/contracts/provider-contract-v1.md`
- 认证边界与调用方上下文：`docs/contracts/auth-boundary-and-caller-context-v1.md`
- 导出任务创建接口：`docs/contracts/export-task-create-api-v1.md`
- 导出任务详情/进度查询接口：`docs/contracts/export-task-detail-api-v1.md`
- 导出任务历史分页接口：`docs/contracts/export-task-history-list-api-v1.md`
- ISSUE-004/005/006 任务服务实现：`src/export/task-service.js`
- 采购订单样板：`docs/samples/purchase-order-export-sample-v1.md`
- Milestone 拆分：`planning/milestones/TASK-20260511-001/milestone-split.md`

## 公开仓库说明

为避免公开上传原包、运行日志和本地状态，仓库默认排除：

- `runtime/`
- `memory/`
- 本地缓存、日志和编辑器临时文件
