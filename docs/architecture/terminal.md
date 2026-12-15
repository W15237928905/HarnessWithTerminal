# 终端原理与实现

Harness 在宿主窗口中启动自己的 shell。Agent 和人操作同一个 PTY，因此接管后可以回答前台程序的问题，也能延续之前的工作目录。另开一个 PTY 会得到独立的 shell。

## 输入与输出

- **输入**由 CLI 分配给聊天、运行快捷键或接管透传。`TerminalSession.write` 只写入给定字符，`submit` 负责按行提交。接管时 Ctrl+C 送入 PTY，实际中断行为取决于终端模式和前台程序。
- **输出**从 [PtyProcess](../../src/terminal/pty.ts) 分发。接管时原始字节交给宿主渲染。`@xterm/headless` 解析 VT 控制序列，维护屏幕、光标和备用屏。`OscScanner` 独立提取 shell 报告的事件。
- **观察**用 `observe` 等待当前屏幕更新，`snapshot` 立即读取，`read` 按条件等待。安静判定要求本次读取看到新输出，避免沿用上条命令的空闲时间。屏幕指纹只能表明可见状态是否改变。

Unix 使用 PTY，Windows 使用 ConPTY。ConPTY 可能重发整屏与绝对光标位置，不能用字节偏移推断命令输出。接管时同步尺寸，必要时等待重绘，回显快照并对齐光标。接管提示放在窗口标题，避免占用行号。

## Shell Integration

优先使用 VS Code 的 Shell Integration 脚本。Windows 推荐 PowerShell 7，`code` 在 PATH 时可自动定位脚本。没有可用脚本或设置 `HARNESS_SI=0` 时按屏幕与静默时间推断。

| OSC 633 标记 | 观察到的事实 |
|---|---|
| A / B | 提示符开始 / 结束 |
| E | shell 报告命令行 |
| C | 命令开始，清除上次退出码 |
| D | 命令结束，可带退出码。PowerShell 集成通常只给出 0 或 1 |
| P · Cwd | 工作目录，需解码路径转义 |

[解析器](../../src/terminal/osc.ts)还识别 OSC 133 与 1337 的部分标记，并处理跨块序列。[状态机](../../src/terminal/state.ts)区分 shell 提示符与前台进程。命令运行时，密码提示、确认框等只能根据屏幕末行和静默时间推断。缺少结束事件时，不能把静默当作成功。

## 修改前的八个问题

1. 问题涉及渲染还是会话？
2. 需要宿主终端配合吗？
3. 依据是字节流、屏幕、事件还是进程状态？
4. 需要保留真实 PTY 的交互行为吗？
5. Windows 与 Unix 的差异如何验证和降级？
6. 能否保持键盘互斥、输入串行和控制权检查？
7. 责任属于 CLI、Harness 还是终端层？
8. 至少两种可行方案的实现成本、风险和测试代价各是什么？

配合阅读[接管与恢复](collaboration.md)与[环境模型](environment.md)。
