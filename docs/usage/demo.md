# 答辩演示

先在仓库根目录执行一次 `npm run check`。使用支持快捷键的独立终端，Windows 推荐 PowerShell 7。下面的任务需要真实模型，离线回放只适合预先录好的固定步骤。

默认工作区为 `sandbox/`。演示前检查 `git status --short -- sandbox`。如需还原样例，先保存想保留的修改，再运行 `npm run sandbox:reset`。它会覆盖工作文件并清除日志，保留会话和录像。

## 剧本 A · 修改与验证

启动 `npm run dev`，输入「运行 app 的测试，定位乘法错误，做最小修复并复测」。观察工具调用、测试失败、修改和复测结果。可用 `/run node --test app/calc.test.js` 独立复核。

## 剧本 B · 任务中接管与恢复

1. 在 PowerShell 7 中启动 `npm run dev -- --events`。
2. 输入「只调用一次 bash 执行 Read-Host CHECKPOINT，等我在终端亲自输入答案，再报告答案。不要替我输入，不要重复执行，可以用 terminal read 核实。」
3. 工具开始执行后立即按 Ctrl+T，确认窗口标题和屏幕中的 CHECKPOINT。
4. 在终端输入一个临时测试词并回车，等提示符回来后按 Ctrl+]。
5. 不再发聊天消息，观察 Agent 能否核实并答对。核查事件中只有一次命令提交，随后有抢占、人工输入和交还。会话中应出现 `[Human Intervention]`。

每次换一个测试词，避免使用真实密码。若接管前任务已经结束，测到的是空闲交接。恢复效果需用实时模型验证。

## 剧本 C · 模式与提案

用 `/mode propose` 切换模式，让 Agent 用 bash 列出 legacy 目录。检查预填的 `/run` 命令，编辑后回车。取消预填用 Ctrl+U。再切换 observe、share、delegate 比较[提交规则](../harness/tools.md)。

## 剧本 D · 工具与环境

- `/skill` 查看工作区技能，让 Agent 按 run-tests 执行测试。
- `/mcp` 和 `/tools` 检查本地示例服务，调用 `mcp__demo__list_dir`。在 share 模式下让 Agent 用示例服务写 demo-note.txt，检查确认框，按 Enter 拒绝。
- 让 Agent 用 demo profile 创建新终端。用 `/term` 切换后，`/screen` 查看 setup 输出。

## 剧本 E · 记忆与回放

先用 `npm run dev -- --record=demo` 完成没有中途接管的简单任务，`/quit` 退出。用 `npm run dev -- --resume` 验证对话记忆，或在相同初始环境用 `npm run dev -- --replay=demo` 做离线演示。回放工具会真实执行，详见[回放限制](../harness/replay.md)。
