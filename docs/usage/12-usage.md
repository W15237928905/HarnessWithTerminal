# 12 · 交互手册

启动与模型配置见 [README](../../README.md)，全部启动参数见[脚本速查](../脚本参数速查.md)。

在独立实验目录运行。文件工具按工作区限制路径，终端命令可改变目录，回放也会真实执行工具。不要在实验中输入真实凭据。

## 模式和接管

默认 share 会询问危险操作，delegate 直接拒绝危险操作。propose 让人编辑预填的 /run 命令，observe 拦截 Agent 命令提交。文件工具仍然可用，详见[权限边界](../harness/06-tool-surface.md)。

在 `npm run dev` 的交互式终端中，按 **Ctrl+T** 接管，**Ctrl+]** 交还。标题会显示目标终端。接管期间按键直接进入该 PTY。一次性命令与管道输入不提供快捷键接管。

- **任务执行期间**可在模型生成、审批或等待命令时接管。正在操作的共享终端优先。普通输入不会排队成为下一条任务或审批答案。
- **交还后**旧计划中未发出的动作会被取消。Agent 根据现场继续同一任务，无需再输入“继续”。已提交的命令仍可能运行，确实要中断时按 Ctrl+C。
- **输入了一半**时，Agent 会保护可能存在的草稿。重新接管，检查并自行处理当前行。聊天输入框用 Ctrl+U 清行，Ctrl+C 发送中断。
- **空闲时**也可以接管。交还后回到聊天框，下次输入任务时 Agent 才会得知介入。

## 命令

| 命令 | 作用 | 例子 |
|---|---|---|
| `/run@<id> <命令>` | 在指定终端执行，当前选择不变。跨终端提案预填此格式，目标已关闭则拒绝 | `/run@s_example_1 echo ok` |
| `/run <命令>` | **以你的身份**在终端执行一条命令（不经过 agent/策略） | `/run node --test` |
| `/take` | 进入接管（等价 `Ctrl+T`） | `/take` |
| `/screen [n]` | 打印当前终端的快照（默认 40 行） | `/screen 80` |
| `/term` | 列出所有终端；`/term <id\|name>` 切换当前终端 | `/term t_build` |
| `/skill [name]` | 列出可用技能（名字/描述/入口/行数/目录内资源）；给名字则打印该技能正文 | `/skill run-tests` |
| `/mcp` | 列出 MCP server 的状态与工具数；`/mcp restart <name>` 重连；`/mcp stderr <name>` 看它的错误输出 | `/mcp restart demo` |
| `/tools` | 列出当前生效的工具面（内置 / mcp 来源）、MCP 状态、可用技能 | `/tools` |
| `/mode [name]` | 查看/切换协作模式 | `/mode propose` |
| `/send <文本>` | 向终端键入文本（不回车），适合回答 `y` | `/send y` |
| `/key <name>` | 发特殊键：`ctrl+c` `ctrl+d` `ctrl+z` `ctrl+l` `enter` `tab` `esc` `up` `down` `left` `right` `home` `end` | `/key ctrl+c` |
| `/abort` | 向终端发 SIGINT（中断正在跑的命令；事件流记 `interrupt`） | `/abort` |
| `/help` | 帮助 | `/help` |
| `/quit` | 退出（也会清理所有终端） | `/quit` |


## 多终端和会话

`/term` 选择人工操作的终端。Agent 的 `bash` 省略目标时使用默认终端，指定名称或 id 可以复用其它终端。`/send` 只键入，`/key enter` 才回车。

`--resume` 恢复同一工作区的对话，进程和终端不会复活。`--events` 在 `.harness/events` 记录事件，`--record` 和 `--replay` 见[回放手册](../harness/23-record-replay.md)。
