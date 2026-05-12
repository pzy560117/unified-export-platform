# Agent Routing 协议

## 对外入口

飞书只暴露 orchestrator。PM、Dev、QA 不直接响应飞书群。

## 内部路由

- Orchestrator -> PM：需求澄清、PRD、OpenSpec、Issue。
- Orchestrator -> Dev：单个明确 Issue。
- Orchestrator -> QA：PRD、Issue、验收标准和 Dev 自测结果。
- QA -> Orchestrator：QA 报告、缺陷、Release Gate 建议。
- Orchestrator -> Memory：阶段复盘和可复用规则。

## OpenClaw 原生调用

- 主控需要内部路由时，必须调用 `sessions_spawn`，并显式传 `runtime="subagent"` 与目标 `agentId`。
- 默认 `context="isolated"`，避免复制飞书长上下文；只有子 Agent 必须读取当前完整对话时才用 `context="fork"`。
- 子 Agent 结果自动回传给主控；主控等待 PM/Dev/QA 结果后统一汇总，不要求用户手动执行 `/subagents spawn`。

## 防死循环

- Agent 不互相 @ 飞书群。
- 内部 handoff 必须以文件产物为依据。
- 同一阶段失败超过 2 次必须进入 Human Gate。
