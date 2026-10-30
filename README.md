# Harness with Terminal

一个最小 Agent Harness，它的 `bash` 工具**不是**「spawn 一个子进程」，而是**写入一个由人与 Agent 共同持有的 PTY 会话**。

```
        ┌──────────┐        ┌──────────┐
        │  Agent   │        │  Human   │
        └────┬─────┘        └────┬─────┘
             │                   │
             └────────┬──────────┘
                      ▼
              ┌───────────────┐
              │ Shared PTY    │  ← 同一个 shell 会话
              └───────┬───────┘
                      ▼
                真实 Shell / OS
```

## 快速开始

```bash
npm install

# ⚠️ 重要：npm 11 默认拦截 install scripts，node-pty 的原生绑定不会装好
npm approve-scripts node-pty
npm approve-scripts esbuild
npm rebuild

npm test          # 单元测试（35 个，无需模型、无需网络）
npm run term      # 终端层演示：真实 PTY 上跑 5 个场景（无需模型）
npm run term -- --si   # 同上，但注入 VS Code 的 shell integration
```

`npm run term -- --si` 会输出 `detectedBy=osc`、`exit=0`，说明命令边界与退出码来自
OSC 633 事件而不是启发式猜测。

## 目录结构

```
src/
└── terminal/          交互终端工具（不依赖 LLM）
    ├── pty.ts         node-pty 封装（全项目唯一允许创建 PTY 的地方）
    ├── screen.ts      @xterm/headless → 可读/可 diff 的屏幕
    ├── osc.ts         OSC 633 / 133 / 1337 增量扫描器
    ├── state.ts       会话状态机 + 两级「是否在等输入」
    ├── session.ts     TerminalSession 门面
    ├── types.ts       公共类型
    └── index.ts       唯一对外出口

scripts/
└── term-demo.ts       终端层可行性演示（W4 检查点）

probe/
└── api-probe.mjs      API 兼容性探针（零依赖）
```

## 当前进度

| 项 | 状态 |
|---|---|
| 工程骨架（TS / ESM / vitest / strict） | ✅ |
| `pty.ts` — 真实 PTY，ConPTY 可用 | ✅ |
| `screen.ts` — 屏幕还原（中文 / ANSI / 清屏 / 备用屏） | ✅ |
| `osc.ts` — OSC 633/133/1337 解析（含跨 chunk 切断） | ✅ |
| `state.ts` — 状态机 + 两级输入检测 | ✅ |
| `session.ts` — 门面（write / submit / read / snapshot） | ✅ |
| 单元测试 35 个 | ✅ |
| **shell integration 注入验证（VS Code ps1，detectedBy=osc）** | ✅ |
| harness 层（loop / provider / tools） | ⬜ |
| CLI 层（repl / input-router / raw） | ⬜ |

## 已知平台坑

1. **npm 11 拦截 install scripts**：新克隆后必须 `npm approve-scripts node-pty` 与
   `npm approve-scripts esbuild`，否则原生绑定缺失、`tsx`/`vitest` 起不来。
2. **`pty.kill()` 的 ConPTY 噪音**：退出时 `conpty_console_list_agent` 可能抛
   `AttachConsole failed`，`pty.ts` 已 try/catch。
3. **`@xterm/headless` 只有 CJS 构建**：Node ESM 里 `import { Terminal }` 会报
   "does not provide an export named 'Terminal'"，所以 `screen.ts` 用 `createRequire` 取。
4. **`cmd.exe` 没有 shell integration**：自动降级到启发式（`detectedBy=heuristic`），功能不减，只慢。

## 文档

- [00 选题论证与架构](docs/00-thesis-architecture.md)
- [01 需求溯源](docs/01-requirement-origin.md)
- [02 实现计划](docs/02-implementation-plan.md)
- [03 终端分层](docs/03-terminal-layering.md)
- [04 CLI 交互规格](docs/04-cli-ux-spec.md)
- [05 项目结构（两部分）](docs/05-project-structure.md)
- [06 工具面设计](docs/06-tool-surface.md)
- [07 API 与技术栈](docs/07-api-and-stack.md)
