# 05 · 代码链路

单包 TypeScript，ESM 相对导入使用 `.js`。`test/arch.test.ts` 检查依赖方向。

```text
src/index.ts → cli/repl.ts → harness/loop.ts → Provider
                  │               ↓
                  │          ToolDef.run → Policy
                  ↓               ↓
              terminal/index.ts ←─┘
                  ↓
         TerminalManager → TerminalSession → PtyProcess
```

- **CLI** 独占 stdin，装配模型、权限和终端，负责对话与键盘透传互斥。一次性入口 `scripts/agent-demo.ts` 复用工作区选择与 Harness。
- **Harness** 按模型返回的调用顺序执行工具。`CapabilityRegistry` 组装工具与 MCP 审批，`Policy` 经 `onCreate` 安装到每个终端。只从 `terminal/index.ts` 引入终端能力。
- **Terminal** 提供会话、控制权、事件和观察能力。只有 `pty.ts` 创建 PTY。终端层不依赖模型与 CLI。

## 一次任务

1. CLI 读取完整历史，`compactMessages` 只裁剪交给模型的副本。超 60 条时从最近 40 条中寻找完整用户轮次边界。
2. `runAgent` 消费归一化事件，收齐调用再执行，按 id 回填每个结果。模型请求次数与持久化对话轮数分开统计。
3. `bash` 解析目标后调用 `session.run`。Agent 提交需要租约，异步审批结束时复核。`write` 只键入，`submit` 负责提交。人可抢占，空闲时 Agent 重新申请。
4. PTY 输出同时进入屏幕模型和 OSC 扫描器。`read` 等条件或超时，`snapshot` 立即取快照。需要读到刚写入的内容时使用 `observe`，它先等待 xterm 完成解析。
5. CLI 用 `mergeTurnDelta` 拼回全量历史，`SessionStore.appendTurn` 成功后确认介入通知。`--resume` 恢复对话，终端重新创建。

并发 `default()` 共用一次启动。创建期间预留名称，装配失败回收 PTY。自然退出和主动关闭共用摘除逻辑。`killAll` 等待正在启动和关闭的会话。

详见[协作机制](08-terminal-model.md)与[工具边界](../harness/06-tool-surface.md)。
