# Risk Acceptance：TASK-20260511-001

## 结论

当前无 QA blocker；存在 2 个 Release Gate 风险。若要生产发布，必须补充证据或人工签署风险接受。

| Risk ID | Severity | Description | Impact | Acceptance / Mitigation | Owner | Status |
| --- | --- | --- | --- | --- | --- | --- |
| R-001 | High | 真实 MySQL、阿里云 OSS、多实例部署环境未验证 | 生产环境可能出现 DB 锁语义、OSS 权限、签名 URL、清理权限、多实例并发与本地替身不一致 | 发布前在 staging 连接真实 MySQL/OSS 执行 smoke；如无法执行，人工接受并限制灰度范围 | Release Owner / Ops | pending_human_acceptance |
| R-002 | Medium | 100000+ 数据真实压测报告缺失 | 大数据量导出可能出现耗时、内存、文件大小、分片数量超预期 | 发布前用采购订单样板执行 100000+ 数据压测；如无法执行，限制单次导出阈值并设置告警 | Release Owner / QA | pending_human_acceptance |

## 风险接受条件

1. 明确灰度范围：首批仅内部或低风险子系统。
2. 明确回滚触发：失败率、超时、OSS 上传失败、下载 410/403 异常、清理失败超过阈值。
3. 明确观察窗口：至少 1 个清理周期或人工指定窗口。
4. 明确责任人：发布负责人、回滚执行人、业务验收人。

## 不接受风险时的动作

- 继续停留在 Release Gate。
- 补跑 `staging-smoke-plan.md` 中的集成验证。
- 产出压测报告后再更新 Gate 结论。
