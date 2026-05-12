# 飞书 Task-ID 协议

## 新建任务

```text
新建产品开发任务
项目：
需求：
目标：
约束：
```

说明：飞书群聊不要求 @ 主控。直接发送需求文本，或直接上传 `.md`、`.txt`、`.json`、图片、文档附件，都应触发 Orchestrator 读取输入并创建任务。

## 文件和附件输入

- 纯附件消息也是有效输入，不需要再补一条 @ 消息。
- 如果 OpenClaw 已把附件下载为 media/file 路径，Orchestrator 必须先读取文件名、路径和可用摘要，再创建 TASK。
- 如果消息只包含 `{"file_key":"...","file_name":"..."}`，但没有本地 media/file 路径或正文，这通常是飞书文件夹/云盘卡片。Orchestrator 必须短回复阻塞，要求用户上传 zip/tgz 或发送可访问的飞书云盘文件夹链接；禁止盲搜服务器目录导致超时。
- 如果附件是 Markdown/TXT/JSON，入口层会限制首轮自动入模字符数；完整处理时应按文件路径分段读取。
- 如果附件无法解析，Orchestrator 只回复一条短阻塞消息，说明无法读取的文件类型和需要补充的目标。

## 任务编号

格式：TASK-YYYYMMDD-NNN，例如 TASK-20260510-001。

## 自动执行队列

创建 task-id 后，Orchestrator 必须把任务写入：

```text
project-workspace/runtime/tasks/TASK-YYYYMMDD-NNN/task-state.json
```

初始状态：

```text
stage=intake
status=queued
cronJobName=product-dev-team-autopilot
```

## 主控回复

```text
【任务编号】TASK-YYYYMMDD-NNN
【当前阶段】需求澄清 / PRD / Milestone / Dev / QA / Release / Memory
【输入依据】用户消息 / 飞书附件路径 / 文件摘要 / change-id
【下一步】已进入自动执行队列 / 要调用的 Agent 和产物路径
```

## 阻塞回复

必须写清阻塞原因、需要人工补充的信息、解除阻塞后的下一步。

## 等待人工确认

```text
【任务编号】TASK-YYYYMMDD-NNN
【当前阶段】等待人工确认
【需要确认】需求边界 / 风险接受 / 发布许可
【可回复命令】确认继续 / 修改需求 / 停止任务
```
