# Docs 索引 · 设计总览（v1.8）

> **如果你只想读一份文档，读这份。**
> 它把 `docs/overview` + `docs/architecture` 的结论收敛成一页，并标明每份文档「谁说了算」、
> 哪些数字已经过期。接手项目请再看 [../AGENTS.md](../AGENTS.md)。

---

## 1. 一句话

> 一个最小 Agent Harness。它的 `bash` 工具不是「spawn 子进程」，而是**写入一个由人和 Agent
> 共用、可由 Agent 自行创建与销毁的终端资源**；人随时能看、能敲一条、能 Ctrl+C 接管。

创新点不在「工具多」，而在两条：
1. **终端的执行基底是共享 PTY**（不是一次性子进程）；
2. **终端是资源**（`TerminalManager` 管生命周期），Agent 与人都是它的使用者。

---

## 2. 架构三层（依赖单向）

```
cli/  ──────────►  terminal/  （唯一接触 PTY 的地方）
  └────────────►  harness/   ──► terminal/（只经 index.ts）
```

| 层 | 职责 | 硬约束 |
|---|---|---|
| `terminal/` | PTY、屏幕模型、OSC 解析、状态机、会话、**管理器** | **不认识 LLM / message / token** |
| `harness/` | loop、provider、5 个工具、上下文 | **拿不到 PTY 句柄，也拿不到 pid** |
| `cli/` | 读行、接管、渲染 | 唯一允许读 `process.stdin` 的层 |

> 两部分边界、接口契约与 ARCH 测试的权威是 [05 项目结构](architecture/05-project-structure.md)；本节只放结论。

---

## 3. 五个工具（最终版）

| 工具 | 职责 | 备注 |
|---|---|---|
| `read` | 读文件（行号 / offset / limit） | |
| `write` | 整文件覆盖 | |
| `edit` | 唯一匹配的字符串替换 | |
| `bash` | **执行**：在指定终端键入一行并等待 | 带 `terminal` 参数：省略=默认，`"new"`=新建，id/name=指定 |
| `terminal` | **生命周期**：create / list / read / keys / kill | 执行与生命周期分开，避免参数形状含糊 |

> 为什么是 5 个而不是 4 个：`08` 的结论——终端从单例变成资源集合后，「销毁终端」必须有语义。
> 每个工具的取舍与边界详见 [06 工具面](harness/06-tool-surface.md)；`bash` 与 `terminal` 的分工见 [08 终端模型](architecture/08-terminal-model.md)。

---

## 4. 终端模型（`08` 的四问四答）

| 问题 | 结论 |
|---|---|
| 一个还是多个终端 | **默认一个 + 按需新建**。默认会话常驻（cwd/env 跨调用保持），需要隔离时 `terminal create` |
| 终端是子进程吗 | **不是**。PTY 是内核通道，shell 才是子进程，对外是「会话对象」 |
| 对话与终端会不会混 | **不会**，靠两条：模态互斥（chat / attach）+ 对话流里永不出现原始 ANSI |
| 要不要两个窗口 | 单窗口为主；~~`attach` 客户端做可选第二窗口（P5）~~ **T21 已砍**（成本高且破坏「一个 TTY 一个 stdin」的可验证性）；第二视角用 `/screen` + `--events` + `--record`（见 `handoff/10-roadmap.md §5`） |

**人的角色：轻度使用者。** Agent 是终端的主要使用者（大量执行命令），人只做三件事：
**看**（`/screen`）、**敲一条**（`/take` 后输入）、**Ctrl+C**。
所以：控制权默认在 AGENT；人的介入是「干预」，必须足够便宜。

---

## 5. 文档地图（谁说了算）

> 目录按**功能**分文件夹，文件名保留原始编号：
>
> ```
> docs/
> ├── INDEX.md                  ← 本页（总索引）
> ├── overview/                 选题 / 需求 / 计划（00–02）
> ├── architecture/             终端与工程架构（03·05·08·09·11）
> ├── harness/                  工具面 / API / 录制回放 / 工具供给（06·07·23·28）
> ├── usage/                    CLI 规格与使用手册（04·12）
> ├── testing/                  测试计划 / 缺陷总结 / 验证命令（13·14·16·20·24·27·30）
> ├── demo/                     演示手册（17）
> ├── handoff/                  路线图、M1–M4 交接与开工文档（10·15·18·19·21·22·25·26·29）
> └── conversation_export.txt   原始需求讨论（只读）
> ```

| 文档 | 一句话 | 权威范围 | 状态 |
|---|---|---|---|
| [00 选题论证](overview/00-thesis-architecture.md) | 为什么做、L0–L4 可观察性分级、四档协作模式、风险 | 论文 1/2 章、答辩 | ✅ 有效（工具数见 06） |
| [01 需求溯源](overview/01-requirement-origin.md) | 需求从哪来（一次 ChatGPT 讨论的提炼） | 论文「研究动机」 | ✅ 有效 |
| [02 实现计划](overview/02-implementation-plan.md) | 依赖清单、模块预算、16 周里程碑 | 排期与工作量口径 | ⚠️ **部分过期**，见 §6 |
| [03 终端分层](architecture/03-terminal-layering.md) | VS Code 五层拆解、复用清单、OSC 633 详解 | 动终端层前必读 | ✅ 有效 |
| [04 CLI 交互规格](usage/04-cli-ux-spec.md) | 命令表、两种输入模态、四档模式、M1 验收 | 做 CLI 前必读 | ✅ 有效（多终端见 `04 §3.2b`；`/attach`/`/popout` 已由 T21 砍，见 §6） |
| [05 项目结构](architecture/05-project-structure.md) | 两部分边界、机制/策略分离、接口契约 | 动目录/接口前 | ✅ 有效 |
| [06 工具面](harness/06-tool-surface.md) | 五个工具的取舍、`bash` 与 `terminal` 为何分开 | 想加工具前 | ✅ 有效 |
| [07 API 与技术栈](harness/07-api-and-stack.md) | Messages vs Responses、Provider 契约、三层归一 | 动 provider 前 | ✅ 有效 |
| [08 终端模型](architecture/08-terminal-model.md) | 多终端、进程形态、显示模态、attach | 动 terminal/CLI 前 | ✅ 有效 |
| [AGENTS.md](../AGENTS.md) | 接手须知：状态表、陷阱、任务、DoD | 任何接手者第一份 | ✅ 有效 |
| [09 终端原理速查](architecture/09-terminal-primer.md) | PTY/行规程/ConPTY、Ctrl+C 语义、提案自查 8 问 | 听到终端建议时 | ✅ 有效 |
| [10 剩余工作清单](handoff/10-roadmap.md) | **到答辩为止的全部任务**：M1–M5、依赖、估时、砍功能预案 | 排期 / 交接 | ✅ 有效 |
| [11 环境变量模型](architecture/11-env-model.md) | L0–L3、为什么不继承运行时 env、`setup` 重放、安全 | 动 env / 新建终端前 | ✅ 有效 |
| [12 使用手册](usage/12-usage.md) | 怎么启动/说话/接管/切模式；四模式对比；剧本；排错 | 自己用或给别人演示 | ✅ 有效 |
| [13 测试计划](testing/13-test-plan.md) | 26 个端到端用例、sandbox 重置协议、记录表、失败上报 | 验收 / 答辩自查 | ✅ 有效 |
| [14 缺陷与修复总结](testing/14-fixes-summary.md) | 10 个缺陷的根因/修复/回归、过程教训、复测清单、答辩三条线 | 答辩 / 交接 | ✅ 有效 |
| [15 M1 压缩交接](handoff/15-m1-handoff.md) | 任务清单、不变量、质量数据、命令、坑、M2 起点（一页） | 换上下文 / 接手 | ✅ 有效 |
| [16 验证命令说明](testing/16-verification.md) | **一键 + 三条基础命令**：`npm run check` / typecheck / 单元测试 / sandbox 基线；预期、失败排查 | 验收 / 改动后自查 | ✅ 有效 |
| [17 演示手册](demo/17-runbook.md) | 演示前准备、三个剧本（干活/接管/模式）、成功判据、常见意外 | 演示 / 答辩 | ✅ 有效 |
| [18 M1 之前的上下文（还原版）](handoff/18-pre-m1-context.md) | 2026-10-30 那 3.5 小时的决策原话与出处（L0–L4、四档模式、工具面 4→5、env 四层、§17 约定…） | 写论文「设计依据」/ 探究某设计为何如此 | ✅ 有效 |
| [19 M2 开工文档](handoff/19-m2-kickoff.md) | **M2 开工契约**：主线判据与偏离信号、14 条已拍板决策、接口契约、T10–T13 验收、降级顺序 | 做 M2 / 判断某改动算不算跑偏 | ✅ 已完成 |
| [20 M2 测试计划](testing/20-m2-test-plan.md) | **M2 手工验收**：14 个用例（Skill / MCP / 权限组合 / env）、判定口径、失败上报格式、测试结论 | M2 验收 / 答辩前自查 | ✅ 有效 |
| [21 M2 交接摘要](handoff/21-m2-handoff.md) | **M2 压缩交接（一页）**：交付、不可破坏语义、质量数据、M2 新增的坑、M3 起点 | 换上下文 / 接手 / 开 M3 前 | ✅ 有效 |
| [22 M3 开工文档](handoff/22-m3-kickoff.md) | **M3 开工契约（最小版）**：14 条决策、T14–T17 契约与验收、12 条不可破坏语义、执行顺序 | 开 M3 / 判断改动算不算跑偏 | ✅ 已完成 |
| [23 录制回放详解](harness/23-record-replay.md) | **T17 详解**：目的、数据格式、代码逐段读法、CLI 用法、设计取舍、限制、答辩 30 秒讲法 | 要改录制回放 / 答辩被问「断网怎么办」 | ✅ 有效 |
| [24 M3 测试计划](testing/24-m3-test-plan.md) | **M3 手工验收**：9 个用例（记忆跨进程/跨 reset / 长会话 / 子代理隔离 / 录制回放）、判定口径与失败上报、D1/D2 缺陷与验收结论 | M3 验收 / 答辩前自查 | ✅ 有效 |
| [25 M3 交接摘要](handoff/25-m3-handoff.md) | **M3 压缩交接（一页）**：交付 T14–T17、6 条不可破坏语义、4 个新坑、质量数据、M4 起点 | 换上下文 / 开 M4 前 | ✅ 有效 |
| [26 M4 开工文档](handoff/26-m4-kickoff.md) | **M4 交付层契约**：T18 一键检查 / T19 离线指标 / T20 案例走查 / T21 砍 / T22 收口；指标口径固定 | 动 M4 之前 | ✅ 有效（M4 已验收，`m4-accepted`） |
| [27 演示自检清单](testing/27-demo-checklist.md) | **演示路径自检**：`npm run demo:check` 5 marker + 人工五剧本 ×3 记录表 | 答辩前 / 改完代码 | ✅ 有效 |
| [案例走查](eval-cases.md) | **T20**：3 任务 × 4 模式 = 12 组协议、结果表、已知偏差 | 写论文评估章 | ✅ 有效 |
| [28 工具供给与管控](harness/28-tool-pipeline.md) | **工具全链路（带行号）**：ToolDef → registry → specs → loop → run；模式只管 bash；工具级权限的设计方向（声明层过滤）+ 现状矩阵 | 答辩「工具怎么给」「observe 为何能改文件」 | ✅ 有效 |
| [29 M4 交接摘要](handoff/29-m4-handoff.md) | **M4 压缩交接（一页）**：T18–T20 交付与命令、M4 新增 8 条决策、质量数据（261 单测 / 25 文件、12/12 走查）、已知边界、M5 起点 | 换上下文 / 开 M5 前 | ✅ 有效 |
| [30 M4 测试计划](testing/30-m4-test-plan.md) | **M4 验收（交付层）**：9 条（check/demo:check / metrics / eval 复跑 / 五剧本×3 / G2 与工具面边界 / 文档基线）、判定口径、已知限制 | M4 验收 / 答辩前自查 | ✅ 有效 |
| [M5 论文大纲](thesis-outline.md) | **T23 大纲与图表清单**：8 章 + 17 图 + 16 表，逐项标素材出处/数据来源/状态；含主张-证据矩阵与写作顺序 | 写论文 / 出 PPT | ✅ 有效 |

**建议阅读顺序**：AGENTS → 本文件 → 05 §0–2（契约）→ 03（终端怎么分层）→ 08（终端怎么建模）→ 04（UI 怎么做）。

---

## 6. 已知的「文档漂移」（别被旧数字误导）

| 位置 | 旧说法 | 以谁为准 |
|---|---|---|
| `02` 全文 | 目录树写 `src/broker/`、`src/agent/`、`src/ui/`；P2 写「TUI 分栏」 | **`05` + `AGENTS §6`**：`src/terminal` / `src/harness` / `src/cli`；UI 只有 CLI。`02` 顶部已加过期横幅 |
| `02` P1/P2 描述 | 「terminal 四工具」 | **`06`（五工具）+ `04`（CLI 接管）** |
| `00 §4.2` | 「Agent 侧只暴露 4 个终端工具（term.send/submit/read/snapshot）」 | **`00` 已就地更新**：5 个工具，`bash` 执行 / `terminal` 生命周期 |
| `00 §6` 周计划 | TUI、`term.send/submit/read` | **已就地改为 CLI 与 `bash`** |
| `05 §2` 契约 | 只有 `TerminalSession` | **`05 §2.2`**：`TerminalManager` + `TerminalSession` |
| 环境变量 | 各处未系统说明 | **`11-env-model.md`**（L0–L3、不继承运行时 env、`setup` 重放） |
| 多终端 / 第二窗口 | `04` 命令表只覆盖单终端；本页 §4 曾把 `/attach` 列为 P5 | **`04 §3.2b`：`/term`；attach 客户端 T21 已砍**，第二视角用 `/screen` + `--events` + `--record`（`handoff/10-roadmap.md §5`） |
| `13/14/15/20/21/24/25` | 143 / 164 / 236 / 237 / 256 条等旧数字 | 各阶段快照；**当前 261 测试 / 25 文件**，以 `AGENTS §2` / `16` / `29 §4` 为准 |

> 处理原则：**新增结论写进对应文档，并在本表登记**；不要四处复制同一段话。

---

## 7. 变更历史（每次讨论改了什么）

| 版本 | 触发 | 改动 |
|---|---|---|
| v0.1 | 初版 | 选题论证、架构初稿、16 周计划 |
| v0.2 | 「本科不要求突破性创新」 | 砍掉受控实验；目标改为「工程完成度 + 一个能讲清的设计主张」 |
| v0.3 | 发现 `pi-interactive-shell` 已实现「可观察可接管」 | 空白重定义（G1 对等 / G2 语义回流 / G3 提交前编辑），提出 **L0–L4 分级** |
| v1.0 | 「只用 CLI」 | 去掉 Ink/React，依赖 8→5，UI 从 1,140 行降到 630 行 |
| v1.0 | 「相信模型，不过度设计」 | 工具从 9 个砍到 4 个；Skill 不设工具（用 `read`） |
| v1.1 | 「终端必须与 Agent 解耦，终端管理是工具」 | 单例 → `TerminalManager`；工具 4→5；显示定为模态互斥 |
| v1.1 | 「Agent 是终端主要使用者」 | 控制权默认 AGENT；人的介入收敛为「看 / 敲一条 / Ctrl+C」 |
| v1.2 | 「接管提示不占屏幕行」 | 提示移窗口标题 + 光标对齐 PTY；修掉退格跳行/虚影（缺陷 #9/#10） |
| v1.2 | 「M1 验收」 | 手工 26 用例全过、10 缺陷修复、3 项回归通过；新增 `docs/12`/`13`/`14` 与 `sandbox/` |
| v1.2 | 「术语澄清」 | `Ctrl+C` = 给终端发 SIGINT；清输入行用 `Ctrl+U`；接管中按键产生 `write` 事件而非 `submit` |
| v1.2 | 「T9 自动化收口」 | 架构不变量 8 条 + 三剧本 e2e 4 条进 `npm test`（共 164）；手工只留真 TTY 项 |
| v1.3 | 「文档按功能分文件夹」 | docs 拆成 overview/architecture/harness/usage/testing/demo/handoff；合并重复的缺陷章节 |
| v1.4 | 「M2 能力扩展」 | Skill（目录即技能、零新工具）+ MCP client（手写 stdio JSON-RPC）+ 能力注册表（单一组装/裁决）+ env 模型（L0–L2/指纹/setup）；`loop.ts` 一行未改 |
| v1.4 | 「M2 手工验收」 | 14 用例全过（`docs/testing/20`）；产品缺陷 0；修 1 条 `terminal create` cwd 竞态；单测 236→237 |
| v1.5 | 「会话记忆放哪」 | **工作区级** `<workspace>/.harness/sessions/`（不同工作区=不同会话）；`sandbox:reset` 保留它 |
| v1.5 | 「M3 最小版」 | 持久化/压缩/子代理/录制回放四项最小实现（+4 文件、+4 CLI 开关、+17 单测，共 254）；新增「npm 11 不转发自定义 flag」等 4 个坑 |
| v1.6 | 「M3 手工验收」 | 9/9 通过（`docs/testing/24`）；挖出并修复 2 个集成缺陷：D1 压缩泄漏进落盘（`mergeTurnDelta`）、D2 reset 删录像（双 `-e`）；单测 254→256；tag `m3-accepted` |
| v1.6 | 「命令行参数坑」 | npm 11 吞自定义 flag（读 `npm_config_*` 兜底）；`--workspace` 是 npm 配置名 → 统一 `--dir`；手测窗口期要冻结环境（并发出 reset 会造假阴性） |
| v1.7 | 「M4 交付层」 | T18 `npm run check` / `npm run demo:check`（5 marker）；T19 离线指标 `npm run metrics` + CSV；T20 `npm run eval` 12 组；T21 attach 砍；单测 256→260 |
| v1.8 | 「T22 文档收口」 | 三份入口文档去重 + 删过期：AGENTS 补 11 号 env 与 29 号交接、入口基线统一 260/25；README 目录树与平台坑改为指针、补 M4 状态；本页接 29、修 attach 残留承诺、漂移表与变更史登记；三处 16 号标签同步为「一键 + 三条基础」 |
| v1.9 | 「M4 验收发现」 | 修复 E3 边界：`terminal create` 的 `cwd` 越界从「可执行」改为**拒绝**（+1 回归，单测 260→261）；eval 识别无效样本；run-tests 技能命令修正；G2 边界写入三处入口文档 |
| v1.10 | 「M4 验收完成」 | 30 号 9 条验收：A1/A2/B1/C1/E1/F1/F2 通过、D1 跳过（用户选择）、E3 修复后回归；单测 261；tag m4-accepted |
| v1.11 | 「M5 复核 terminal」 | 显式 `setup` 参数生效（+1 回归，env 测试 22 条）；撤销 E3 的 `terminal create` cwd 校验（bash 可 cd，单点校验意义有限）；文档口径同步，单测仍 261 |

---

## 8. 已经过实测的事实（别当假设，也别重复验）

| 事实 | 证据 |
|---|---|
| `node-pty@1.1.0` 在 Windows 免编译可用 | 自带 `win32-x64` prebuilds；ConPTY 实测 |
| `@xterm/headless` 能还原真实 PTY 输出 | 中文/ANSI/清屏/备用屏单测 |
| VS Code 的 `shellIntegration.ps1` 可脱离 VS Code 使用 | `npm run term` → `detectedBy=osc`、`exit_code` 有值 |
| DeepSeek 的 `/anthropic/v1/messages` 四项齐全 | `probe` 4/4：连通/流式/tool_use/回填 |
| 端到端：模型在共享 PTY 里执行、可多终端 | `npm run agent` 实测（含 create/list/kill、skill、MCP 工具与拦截） |
| 单测 261 个全绿 | `npm test`（25 个测试文件） |
| 交付层可反复演 | `npm run check` 全绿、`npm run demo:check` PASS 5/5、`npm run eval` 12/12（`handoff/29-m4-handoff.md §4`） |

---

## 9. 现在到哪了

进度、下一步任务与验收标准，唯一权威在 **[AGENTS.md §2 / §12](../AGENTS.md)**；
**到答辩为止的完整清单在 [10-roadmap.md](handoff/10-roadmap.md)**（M4 交接见
[29-m4-handoff.md](handoff/29-m4-handoff.md)）。

- **M1 已完成并冻结**（tag `m1-accepted`，26 手工用例；当时 164 单测）；
- **M2 已验收**（14 用例 + tag `m2-accepted`）；
- **M3 已验收**（9 用例 + tag `m3-accepted`，修 D1/D2；当时 256 单测）；
- **M4 交付层**：T18–T20 已完成（`npm run check` / `demo:check` / `metrics` / `eval`，当前 **261 单测 / 25 文件**），
  **T21 attach 已决定不做**，**T22 完成、M4 验收完成（tag `m4-accepted`；D1 跳过）**；
- **已知边界**：人类动作语义回流（G2）**未实现**（事件流记录 ≠ 自动注入上下文；agent 靠 `blocked`/`terminal read` 感知）；
  四档模式只管 `bash`、工具面不受约束——详见 `29 §5`、`28 §6`；
- **M5 进行中**：T23 论文大纲与图表清单已完成（[thesis-outline.md](thesis-outline.md)）；下一步 T24 第 3–5 章。

---

## 10. 论文里最能用的三样东西

1. **L0–L4 可观察性分级**（`00 §1.4`）——把「创新」变成可判定等级 + 横评表。
2. **机制/策略分离 + 两部分划分**（`05`）——架构章的主线。
3. **OSC 633 在字节流上解析而非依赖 buffer 位置**（`03 §4.4`）——对抗 ConPTY 重排的技术点。
