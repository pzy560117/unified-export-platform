# Harness 缺口矩阵

| 需求项 | 当前生成路径 | 负责 Agent | 验证规则 | 状态 |
| --- | --- | --- | --- | --- |
| 4 套 Skill Stack | skills/common, skills/orchestrator, skills/pm, skills/dev, skills/qa | Orchestrator | requiredRoleSkills 全部存在 | generated |
| 8 段式 Skill | skills/**/SKILL.md | All | 包含适用场景、禁止事项、输入文件、输出文件、执行步骤、检查清单、失败处理、交付格式 | generated |
| Workspace 标准 | project-workspace/guides/workspace-standard.md | Orchestrator | 文件存在且 workspace AGENTS 引用 protocols/gates | generated |
| OpenSpec Change 流程 | project-workspace/openspec/templates | PM | proposal/design/tasks/spec-delta 模板存在 | generated |
| GitHub Issue/PR 流程 | project-workspace/github | Orchestrator | Issue 和 PR 模板存在 | generated |
| 测试 Sensor | project-workspace/sensors | QA | test-log/browser-cdp/screenshot/console/CI/defect-writeback 存在 | generated |
| 质量门禁 | project-workspace/gates | Orchestrator | PRD/Milestone/Issue/QA/Release/Human Gate 存在 | generated |
| Memory 机制 | project-workspace/memory | Orchestrator | decision/lesson/failed-case/reusable-rule/project-convention 模板存在 | generated |
| 飞书 task-id | project-workspace/protocols/feishu-task-id.md | Orchestrator | TASK-YYYYMMDD-NNN 协议存在 | generated |
| Agent handoff | project-workspace/protocols/agent-handoff.md | All | 固定 7 段输出存在 | generated |
| 数据导出试点 | project-workspace/pilots/data-export | All | PRD/Issue/Test/QA/Release/Memory 链路存在 | generated |
