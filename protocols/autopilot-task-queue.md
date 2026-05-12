# Autopilot Task Queue Protocol

## 目标

创建 task-id 后，不再依赖用户反复在飞书里输入“继续”。Orchestrator 必须把任务写入本地队列，由 product-dev-team-autopilot Cron worker 周期扫描并小步推进。

## 队列目录

```text
/srv/openclaw/product-dev-team/project-workspace/runtime/tasks/TASK-YYYYMMDD-NNN/task-state.json
/srv/openclaw/product-dev-team/project-workspace/runtime/tasks/TASK-YYYYMMDD-NNN/run-log.md
/srv/openclaw/product-dev-team/project-workspace/runtime/tasks/TASK-YYYYMMDD-NNN/lock.json
```

## task-state.json

必须以 /srv/openclaw/product-dev-team/project-workspace/runtime/task-state-template.json 为模板，至少包含：

```text
taskId
changeId
cronJobName=product-dev-team-autopilot
stage
status
retry
lock
handoff.tool=sessions_spawn
artifacts
blockedReason
createdAt
updatedAt
```

## 阶段

```text
intake -> pm -> prd_gate -> dev -> qa -> release -> memory
```

## 状态机

```text
queued -> running -> waiting_subagent -> waiting_human -> retryable_failed -> failed -> completed
```

## Cron worker

Cron job name: product-dev-team-autopilot

每次运行只推进一个 task-id 的一个阶段或一个 handoff，不做长循环。

## GitHub CLI 同步

Issue / PR 同步只使用 GitHub CLI，不使用浏览器、未绑定 MCP 或手工复制。

服务器必须满足：

```text
gh auth status 通过，或服务进程可读取 GH_TOKEN / GITHUB_TOKEN
PRODUCT_DEV_TEAM_GITHUB_REPO=OWNER/REPO 或 GITHUB_REPOSITORY=OWNER/REPO
```

在 PM 完成 Issue 拆分并通过 prd_gate 后，进入 Dev 前必须先执行：

```bash
node /srv/openclaw/product-dev-team/scripts/github-sync-issues.js \
  --task TASK-YYYYMMDD-NNN \
  --repo OWNER/REPO \
  --json
```

如果缺少 `gh`、登录态或 repo，worker 必须把任务置为 `waiting_human`，不要继续进入 Dev。

## 工具权限

worker 需要读取和写入服务器本地队列文件。使用 exec 工具时必须显式请求：

```text
host=auto
security=full
ask=off
```

禁止使用 security=allowlist；遇到 allowlist miss、sandbox runtime 缺失或 exec denied 时，先按上述参数重试，不要把权限问题误判为队列失败。

推荐安装命令：

```bash
openclaw cron add \
  --name product-dev-team-autopilot \
  --every 180s \
  --agent orchestrator \
  --session isolated \
  --light-context \
  --timeout-seconds 300 \
  --no-deliver \
  --message "使用 autopilot-queue-worker：扫描 /srv/openclaw/product-dev-team/project-workspace/runtime/tasks 中的 task-state.json，只推进一个 task-id 的一个阶段；planning/prd_gate 后先用 /srv/openclaw/product-dev-team/scripts/github-sync-issues.js 通过 gh CLI 同步 GitHub Issue，再进入 Dev；缺 gh/登录/repo 时进入 waiting_human；遵守 lock、waiting_human、retryable_failed 和 sessions_spawn 规则。需要 exec 时必须显式使用 host=auto、security=full、ask=off；禁止 security=allowlist。"
```

## 锁

如果 lock.expiresAt 未过期，worker 必须跳过该任务，防止重复投递。

锁必须短 TTL。worker 启动时写入 owner、acquiredAt、expiresAt；退出前释放或刷新状态。

## 重试

同一 stage 连续失败超过 2 次进入 waiting_human。

短暂工具失败进入 retryable_failed，下一轮 product-dev-team-autopilot Cron 可以重试。

## 子 Agent

Orchestrator 必须用 sessions_spawn 调用 PM、Dev、QA，context 默认 isolated。

PM、Dev、QA 不直接暴露到飞书群，也不互相 @ 飞书。

## 每轮执行顺序

1. 扫描 project-workspace/runtime/tasks/*/task-state.json。
2. 跳过 completed、failed、waiting_human 和 lock.expiresAt 未过期的任务。
3. 按 createdAt 选择最早任务。
4. 获取短 TTL lock。
5. 根据 stage 推进一个阶段或一个 handoff。
6. 写 run-log.md 和 task-state.json。
7. 释放 lock 后退出。
