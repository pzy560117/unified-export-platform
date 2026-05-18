# Dev Handoff：TASK-20260511-001 / ISSUE-019

- 角色：dev
- 任务编号：TASK-20260511-001
- Issue：ISSUE-019
- GitHub Issue：https://github.com/pzy560117/unified-export-platform/issues/19
- Branch：repair/TASK-20260511-001-issue-commits
- Commit：e7536d6729667ffd6a66e1cda4fa8516ad7f2249
- Commit message：

```text
TASK-20260511-001 ISSUE-019 implement renderer routing

Refs #19
```

## 输入依据

- `planning/issues/TASK-20260511-001/issue-split.md`：ISSUE-019 范围为 renderer routing、渲染失败记录、provider_gap/renderer_failure 策略承接；验收标准 AC-013、AC-008；依赖 ISSUE-001、ISSUE-011。
- `runtime/tasks/TASK-20260511-001/input/extracted/product/acceptance-criteria.md`：AC-008、AC-013。
- `docs/contracts/provider-contract-v1.md`：CONTRACT-001 已锁定 `metadata -> render`、`RENDER_UNSUPPORTED` / `RENDER_FAILED` 映射，以及 `provider_gap` / `renderer_failure` 仅作内部测试/分析标签。
- `runtime/tasks/TASK-20260511-001/dev-ISSUE-001-handoff.md`：provider contract 与错误映射已锁定。
- `runtime/tasks/TASK-20260511-001/dev-ISSUE-011-handoff.md`：XLSX/CSV 主路径已实现，Word/PDF/CUSTOM 留给 ISSUE-019。

## 变更摘要

- 在 `src/export/task-service.js` 增加 Word/PDF/CUSTOM 渲染格式识别与执行分支。
- 渲染格式执行路径为 `metadata -> render`，不调用 `count/query`，保持 Excel/CSV 主路径不变。
- `render` 纳入重试策略，默认最大 2 次，重试日志沿用既有 `RETRY` 追踪。
- 增加渲染能力校验：metadata 未声明目标格式或 render 能力时，失败为 `PROVIDER_RENDER_UNSUPPORTED`，日志 details 内记录内部分析标签 `provider_gap`。
- 增加 render 响应校验与文件 manifest 生成：支持 `contentBase64` 或 `temporaryUrl`，完成后任务进入 `COMPLETED`，fileStrategy 为 `PROVIDER_RENDER`。
- 渲染失败按 `PROVIDER_RENDER_FAILED` 记录，错误消息与 details 脱敏，日志 details 内保留内部分析标签 `renderer_failure`；不把 `provider_gap` / `renderer_failure` 暴露为任务状态。
- 创建任务时统一把 format 规范化为大写，避免 registry 支持格式大小写不一致导致误判。
- 新增 `tests/api/export-renderer-routing.test.js` 覆盖成功路由、provider_gap、renderer_failure 与重试/脱敏行为。

## 产物路径

- `src/export/task-service.js`
- `tests/api/export-renderer-routing.test.js`
- `runtime/tasks/TASK-20260511-001/dev-ISSUE-019-handoff.md`

## 测试命令和结果

```bash
node tests/api/export-renderer-routing.test.js
```

结果：通过，输出 `export renderer routing checks passed`。

```bash
set -e
node tests/contracts/provider-contract-v1.test.js
node tests/api/export-provider-execution.test.js
node tests/api/export-failure-traceability.test.js
node tests/api/export-renderer-routing.test.js
git diff --check
```

结果：全部通过。

## 门禁结论

- 单个 Issue：仅处理 ISSUE-019。
- AC-013：Word/PDF/CUSTOM 已按 `metadata -> render` 路由到子系统自定义渲染；成功与失败路径有测试覆盖。
- AC-008：沿用 CONTRACT-001 provider contract，不需要改核心代码即可通过 providerClient 扩展 render；错误映射和内部分析标签策略已承接。
- `provider_gap` / `renderer_failure`：仅作为 task log details 的内部分析标签，不作为对外任务状态。
- Git commit：已完成。

## 下一步建议

- 交由 QA 独立上下文验证 ISSUE-019，不以 Dev self-test 替代 QA。
