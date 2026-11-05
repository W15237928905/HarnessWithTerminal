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

**当前基线**：M1 已冻结、M2–M3 已验收（tag `m1-accepted` / `m2-accepted` / `m3-accepted`）；M4 交付层 T18–T20 已完成
（261 单测 / 25 文件），T21 attach 已砍，**T22 完成、M4 验收完成（tag `m4-accepted`；D1 跳过）**。
详见 [AGENTS.md](AGENTS.md) §12 与 [docs/handoff/29-m4-handoff.md](docs/handoff/29-m4-handoff.md)。

## 快速开始

```bash
npm install

# ⚠️ 重要：npm 11 默认拦截 install scripts，node-pty 的原生绑定不会装好
npm approve-scripts node-pty
npm approve-scripts esbuild
npm rebuild

# 配置密钥（本地文件，已被 .gitignore 排除）
cp .env.example .env     # 然后填入真实值

npm test                        # 261 个单元测试 / 25 个测试文件（无需模型、无需网络）
npm run term                    # 终端层演示：真实 PTY 上跑 6 个场景（无需模型）
npm run term -- --no-si         # 同上，但强制走启发式，用于对比
npm run agent -- "看看项目结构"  # 一次性任务：真实模型 + 共享 PTY
npm run dev                      # 交互式 REPL（工作区默认 ./sandbox，Ctrl+T 接管终端）
npm run dev -- --resume           # M3：续对话；也支持 --record=x / --replay=x / --subagents（工作区用 --dir=）
npm run check                    # M4 一键全检：typecheck + 单测 + term-demo + demo:check（无模型）
npm run demo:check               # M4 演示自检：5 个 marker，无模型，约 10s
npm run metrics                  # M4 离线指标：解析 .harness/ 出 CSV（无模型）
npm run eval                     # M4 案例走查：3 任务 × 4 模式 = 12 组（需要模型）
npm run sandbox:reset            # agent 把 sandbox 改坏了？一键恢复（保留 sessions/records）
```

`npm run term` 会输出 `detectedBy=osc`，说明命令边界与退出码来自 OSC 633 事件
而不是启发式猜测；`npm run agent` 会打印模型在共享终端里执行的每条命令与其结果。

## 目录结构

单包三分：`src/terminal/`（交互终端，**不依赖 LLM**，Part 2）、`src/harness/`（Agent Harness，Part 1）、
`src/cli/`（交互层，唯一读 stdin 的地方）；另有 `scripts/`（演示 / 检查 / 指标 / 走查）、`test/`、
`sandbox/`（agent 的测试工作区，可改坏再 reset）、`probe/`。

每个文件的职责与完整目录树见 [AGENTS.md](AGENTS.md) §6；两部分边界、接口契约与依赖规则见
[05 项目结构](docs/architecture/05-project-structure.md)；工具面为何是 5 个见
[06 工具面设计](docs/harness/06-tool-surface.md)。

## 当前进度

| 项 | 状态 |
|---|---|
| 工程骨架（TS / ESM / vitest / strict） | ✅ |
| `pty.ts` — 真实 PTY，ConPTY 可用 | ✅ |
| `screen.ts` — 屏幕还原（中文 / ANSI / 清屏 / 备用屏） | ✅ |
| `osc.ts` — OSC 633/133/1337 解析（含跨 chunk 切断） | ✅ |
| `state.ts` — 状态机 + 两级输入检测 | ✅ |
| `session.ts` — 门面（write / submit / read / snapshot） | ✅ |
| 单元测试 **261 个 / 25 个文件**（架构 / e2e / 安全回归 / 各模块纯逻辑） | ✅ |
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
| **M4 T21**：attach 客户端 | ❌ 已决定不做（成本高且破坏「一个 TTY 一个 stdin」的可验证性） |
| **M4 T22**：文档收口 | ✅ 完成；**M4 验收完成（`m4-accepted`；D1 跳过）** |
| **M5 T23**：论文大纲与图表清单（8 章 / 17 图 / 16 表） | ✅ 完成 |
| 自动化 e2e + 架构测试（T9） | ✅ |
| **Skill**（目录即技能：系统提示列目录，模型自己 `read` 正文；`/skill`） | ✅ |
| **MCP client**（手写 stdio JSON-RPC：initialize → tools/list → tools/call；`/mcp`；fixture server 演示） | ✅ |
| **能力注册表**（内置 + MCP 单一组装；MCP `ask` 名单走同一确认通道；`/tools` 看来源） | ✅ |

## 已知限制

**范围 / 产品限制**（写论文「局限」时直接用，完整清单见
[29 M4 交接 §5](docs/handoff/29-m4-handoff.md)）：

1. **四档模式只约束终端提交**（`session.submit`），不约束 `read/write/edit/terminal/MCP` 工具面——
   `observe` 模式下仍可用工具改文件。工具级权限 M4 明确不做；若将来做，方向是**声明层过滤工具列表**
   （模型看不到 = 访问不到），见 [28 工具供给 §7](docs/harness/28-tool-pipeline.md)。
2. `terminal create` 的 `cwd` **未做工作区校验**（可在工作区外起 shell；M4/E3 曾加、M5 评估后撤销——
   单点校验挡不住 `cd`）；`bash` 本身不是 OS 沙箱——`cd ..` / `Set-Location C:\` 不在 guard 规则内
   （只有「输出重定向到工作区外」会被拦/问）；`resolveInside` 是字符串校验，不解析 symlink / junction。
3. 记忆按**工作区**隔离（换 `--dir=` 就换一份记忆）；压缩只影响喂给模型的那份，对屏幕不可见。
4. `--replay` 只替换模型，**工具仍真执行**（录像里的写/删会真的发生，回放前先 `npm run sandbox:reset`）；
   子代理单层、串行、只回结论。
5. attach 客户端已砍（T21）；第二视角用 `/screen` + `--events` + `--record` 覆盖。
6. **人类动作的语义回流（G2）未实现**：接管/交还/人输入都进事件流（带 `seq`、可回放），但**不会自动注入**
   下一轮模型上下文；agent 靠 `blocked` 原因与 `terminal read` 感知（见 [00 §4.3(b)](docs/overview/00-thesis-architecture.md)、
   [29 §5](docs/handoff/29-m4-handoff.md)）。

**平台坑**（21 条完整清单与处理方式见 [AGENTS.md](AGENTS.md) §10）：npm 11 拦截 install scripts、
ConPTY 退出噪音、`@xterm/headless` 只有 CJS 构建、PowerShell 的 OSC 633;D 只报 0/1、
shell integration 启动慢约 1 秒；`cmd.exe` 没有 shell integration（自动降级启发式，功能不减只慢）。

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
- [16 验证命令说明（一键 + 三条基础）](docs/testing/16-verification.md)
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
- [29 M4 交接摘要（一页）](docs/handoff/29-m4-handoff.md)
- [30 M4 验收测试计划（9 条）](docs/testing/30-m4-test-plan.md)
- [M5 论文大纲与图表清单（T23）](docs/thesis-outline.md)
- [案例走查（3 任务 × 4 模式）](docs/eval-cases.md)

## 许可证

[MIT](LICENSE) © 2026 W15237928905
