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

# 配置密钥（本地文件，已被 .gitignore 排除）
cp .env.example .env     # 然后填入真实值

npm test                        # 260 个单元测试（无需模型、无需网络）
npm run term                    # 终端层演示：真实 PTY 上跑 6 个场景（无需模型）
npm run term -- --no-si         # 同上，但强制走启发式，用于对比
npm run agent -- "看看项目结构"  # 一次性任务：真实模型 + 共享 PTY
npm run dev                      # 交互式 REPL（工作区默认 ./sandbox，Ctrl+T 接管终端）
npm run dev -- --resume           # M3：续对话；也支持 --record=x / --replay=x / --subagents（工作区用 --dir=）
npm run sandbox:reset            # agent 把 sandbox 改坏了？一键恢复
```

`npm run term` 会输出 `detectedBy=osc`，说明命令边界与退出码来自 OSC 633 事件
而不是启发式猜测；`npm run agent` 会打印模型在共享终端里执行的每条命令与其结果。

## 目录结构

```
src/
├── terminal/          交互终端工具（不依赖 LLM，Part 2）
│   ├── pty.ts         node-pty 封装（全项目唯一允许创建 PTY 的地方）
│   ├── screen.ts      @xterm/headless → 可读/可 diff 的屏幕
│   ├── osc.ts         OSC 633 / 133 / 1337 增量扫描器
│   ├── state.ts       会话状态机 + 两级「是否在等输入」
│   ├── session.ts     TerminalSession（单个会话）
│   ├── manager.ts     TerminalManager（多终端生命周期：create/list/kill）
│   ├── env.ts         L0–L2 环境模型（profile / setup / 指纹）
│   ├── types.ts       公共类型
│   └── index.ts       唯一对外出口
├── harness/           Agent Harness（Part 1）
│   ├── loop.ts        AgentLoop（async generator）
│   ├── tools.ts       五个工具：read / write / edit / bash / terminal
│   ├── store.ts       会话记忆（--resume）
│   ├── context.ts     上下文压缩 + mergeTurnDelta
│   ├── subagent.ts    task 子代理（--subagents）
│   └── provider/      Anthropic 适配（手写 fetch + SSE）+ recorder（录制回放）
└── config.ts          .env 加载 + 密钥脱敏

scripts/
├── term-demo.ts       终端层可行性演示
├── agent-demo.ts      端到端演示（真实模型 + 共享 PTY）
└── mcp-demo-server.mjs  本地 MCP fixture（演示 + 测试）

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
| 单元测试 260 个（架构 11 + e2e 4 + skill 17 + mcp 21 + registry 11 + env 21 + M3 19 + M4 4 + 其它） | ✅ |
| **shell integration 自动注入（VS Code ps1，detectedBy=osc）** | ✅ |
| `harness/provider` — Anthropic Messages + SSE，探针 4/4 通过 | ✅ |
| `harness/loop` — 多轮工具调用循环 | ✅ |
| `terminal/manager` — 多终端生命周期（create/list/kill/命名） | ✅ |
| **env 模型**：L0 快照（剔除密钥）← profile ← 覆盖、`setup` 重放、`env_fingerprint`、cwd 继承 | ✅ |
| `harness/tools` — read / write / edit / bash / **terminal** | ✅ |
| **事件流** — 带 seq 的事件、JSONL 落盘、可用 `--events` 导出 | ✅ |
| **端到端：模型通过 bash 在共享 PTY 里干活** | ✅ |
| **端到端：模型自己 create 终端 → 在里面跑 → kill 掉** | ✅ |
| CLI 层（repl / input-router / 接管 / 提案预填） | ✅ |
| 控制权机制（floor）：租约 / 人强占 / 自动过期 / 事件进流 | ✅ |
| **门面接线**：submit 自动申请控制权 + `BeforeSubmit` 钩子 + 人写入自动抢占 | ✅ |
| 四档协作模式（delegate/share/propose/observe）| ✅ |
| 危险命令规则（CommandGuard，20 条 + 改写建议） | ✅ |
| CLI：REPL + `Ctrl+T` 接管 + 斜杠命令 + 提案预填 | ✅ |
| **M1 验收：26 个端到端用例全过**（`docs/13` / `docs/14`） | ✅ |
| **M2 验收：14 个手工用例全过**（Skill / MCP / 权限组合 / env，`docs/testing/20`） | ✅ |
| **M3（最小版）**：会话记忆 `--resume`、上下文压缩、`task` 子代理、录制回放 `--record/--replay` | ✅ |
| **M3 验收：9 个手工用例全过**（过程中修 2 个集成缺陷 D1/D2，`docs/testing/24`） | ✅ |
| **M4 T18/T19/T20**：一键检查 `npm run check`、离线指标 CSV（`npm run metrics`）、12 组案例走查（`npm run eval`） | ✅ |
| 自动化 e2e + 架构测试（T9） | ✅ |
| **Skill**（目录即技能：系统提示列目录，模型自己 `read` 正文；`/skill`） | ✅ |
| **MCP client**（手写 stdio JSON-RPC：initialize → tools/list → tools/call；`/mcp`；fixture server 演示） | ✅ |
| **能力注册表**（内置 + MCP 单一组装；MCP `ask` 名单走同一确认通道；`/tools` 看来源） | ✅ |

## 已知平台坑

1. **npm 11 拦截 install scripts**：新克隆后必须 `npm approve-scripts node-pty` 与
   `npm approve-scripts esbuild`，否则原生绑定缺失、`tsx`/`vitest` 起不来。
2. **`pty.kill()` 的 ConPTY 噪音**：退出时 `conpty_console_list_agent` 可能抛
   `AttachConsole failed`，`pty.ts` 已 try/catch。
3. **`@xterm/headless` 只有 CJS 构建**：Node ESM 里 `import { Terminal }` 会报
   "does not provide an export named 'Terminal'"，所以 `screen.ts` 用 `createRequire` 取。
4. **`cmd.exe` 没有 shell integration**：自动降级到启发式（`detectedBy=heuristic`），功能不减，只慢。
5. **PowerShell 的 OSC 633;D 只上报 0/1**（成功/失败），不是原生命令的精确退出码
   （`cmd /c exit 7` 会报 1）。判断「跑没跑挂」够用；要精确码需额外一次
   `bash("$LASTEXITCODE")`。这是 VS Code shell integration 脚本的行为，不是我们的 bug。
6. **`-NoExit -Command ". <脚本>"` 会多花约 1 秒启动**（定位脚本要跑一次 `code`）。
   可用 `HARNESS_SI=0` 关闭注入。
7. **M3 的几处「刻意」限制**：记忆按**工作区**隔离（换 `--dir` 就换一份记忆）；
   压缩对屏幕**不可见**（只影响喂给模型的那份）；`--replay` 只替换模型，**工具仍真执行**
   （录像里的写文件/删文件会真的发生，回放前先 reset）；子代理单层、串行、只回结论。

## 文档

**接手这个项目请先读 [AGENTS.md](AGENTS.md)**（架构不变量、已知陷阱、下一步任务、决策记录）。

- **[docs/INDEX.md](docs/INDEX.md) —— 文档总览与设计一页纸（先读这个）**
- [00 选题论证与架构](docs/overview/00-thesis-architecture.md)
- [01 需求溯源](docs/overview/01-requirement-origin.md)
- [02 实现计划](docs/overview/02-implementation-plan.md)
- [03 终端分层](docs/architecture/03-terminal-layering.md)
- [04 CLI 交互规格](docs/usage/04-cli-ux-spec.md)
- [05 项目结构（两部分）](docs/architecture/05-project-structure.md)
- [06 工具面设计](docs/harness/06-tool-surface.md)
- [07 API 与技术栈](docs/harness/07-api-and-stack.md)
- [08 终端模型（多终端 / 解耦 / 显示）](docs/architecture/08-terminal-model.md)
- [09 终端原理速查](docs/architecture/09-terminal-primer.md)
- [10 剩余工作清单](docs/handoff/10-roadmap.md)
- [11 环境变量模型（L0–L3）](docs/architecture/11-env-model.md)
- [12 使用手册（怎么用这个 agent）](docs/usage/12-usage.md)
- [13 测试计划（26 个端到端用例）](docs/testing/13-test-plan.md)
- [14 测试期间缺陷与修复总结](docs/testing/14-fixes-summary.md)
- [15 M1 压缩交接](docs/handoff/15-m1-handoff.md)
- [16 验证命令说明（测试三条）](docs/testing/16-verification.md)
- [17 演示手册（runbook）](docs/demo/17-runbook.md)
- [18 M1 之前的完整上下文（还原版）](docs/handoff/18-pre-m1-context.md)
- [19 M2 开工文档（Skill / MCP / 注册表 / env）](docs/handoff/19-m2-kickoff.md)
- [20 M2 测试计划（14 个手工用例）](docs/testing/20-m2-test-plan.md)
- [21 M2 交接摘要（一页）](docs/handoff/21-m2-handoff.md)
- [22 M3 开工文档（持久化/压缩/子代理/录制回放）](docs/handoff/22-m3-kickoff.md)
- [23 录制回放详解](docs/harness/23-record-replay.md)
- [24 M3 测试计划（9 个手工用例）](docs/testing/24-m3-test-plan.md)
- [25 M3 交接摘要（一页）](docs/handoff/25-m3-handoff.md)
- [26 M4 开工文档（交付层）](docs/handoff/26-m4-kickoff.md)
- [27 演示自检清单](docs/testing/27-demo-checklist.md)
- [28 工具供给与工具管控](docs/harness/28-tool-pipeline.md)
- [案例走查（3 任务 × 4 模式）](docs/eval-cases.md)
- [案例走查（3 任务 × 4 模式）](docs/eval-cases.md)
