# 00 · 选题论证与技术架构（讨论稿 v0.3）

> 目标：把「做一个像 pi 的最小 Harness Demo」这个想法，收窄成一个**能立项、能写完、能答辩**的毕设。
> 结论先行：**选题成立，但必须改三处**——收窄创新点、砍掉插件野心、把「协作终端」从功能描述改成可检验命题。
>
> **状态（2026-11-28）**：本文是选题论证（v0.3 讨论稿定稿）；L0–L4 分级与四档模式仍然有效。
> 当前基线：**M1–M4 已验收**（`m1-accepted`…`m4-accepted`；T21 attach 砍、T22 完成）；
> **M5 只完成 T23 论文大纲**；**280 单测 / 27 测试文件**；工具面固定 5 个 + `task` 可选第 6 个（见 [06](../harness/06-tool-surface.md)）；
> **工具级权限未实现**（四档模式只管 `bash`，见 [28 §7](../harness/28-tool-pipeline.md)）；**G2 v1 已实现**（通用介入通知；完整语义注入仍未，见 [32 §2/§8](../handoff/32-repo-improvements.md)）。
> 实现状态与里程碑以 [AGENTS.md §2/§12](../../AGENTS.md) 与 [29-m4-handoff](../handoff/29-m4-handoff.md) 为准。
>
> **三机制与创新点的最终定位**：支撑能力 = **自实现的 skill / MCP client / 子 agent**（都不是接 SDK，见 [06 §5–§7](../harness/06-tool-surface.md)）；
> 创新点 = **智能体与人的协作终端**（共享 PTY + 控制权协商，见 §2.2）。

---

## 0. 一句话结论

你要做的不是「又一个 Claude Code 复刻」，而是：

> **把终端从「Agent 独占的 I/O 管道」变成「人和 Agent 共同持有的工作空间」**，
> 并在其上给出**操作权协商（floor control）**机制与四档协作模式，用数据说明哪一档在什么任务下最省人的认知成本。

最小 harness 是**载体**，skill / MCP / subagent 是**支撑能力**，只有上面这句是**贡献**。
如果最终答辩时说不清这句，这个项目就会被判定为「工程复刻」，创新性分会被压。

### 0.1 定档：本科毕设，不是顶会（v0.2 校准）

本科毕设的真实评分项是：**工作量是否扎实、系统是否跑得通、有无工程难度、设计取舍能否讲清、文档与答辩是否规范**。「突破性创新」不是硬指标。所以本方案的目标从「贡献」下调为：

> **一个自洽、可运行、可演示的系统 + 一个能讲清楚、且确实不同于现有工具的设计主张。**

由此三处调整：

| 项 | v0.1（原写法） | v0.2（校准后） |
|---|---|---|
| 实验 | 8 人 × 4 模式被试实验（+2 周） | **不做被试实验**。改为「录制回放 + 指标自动导出 + 3 个案例走查」，数据从事件日志里自动出，不额外占工期 |
| 创新性论证 | 假设检验 + 显著性 | **设计对照 + 实现对比表 + 可复现演示**；论文里如实写「未做受控用户实验」并列入局限 |
| 验收标准 | 指标改善 | **三个剧本能稳定跑通** + 分层可测 + 断网可演示 |

但有一件事**不建议再砍**：共享终端 + 接管 + 事件回流。理由不是「创新」，而是性价比——实现约 2 周，却是唯一让评委一眼看出「这和 Claude Code 不一样」的东西。砍掉它，项目就退化成「又一个小 harness」，工作量还会被认为不足。

---

## 1. 现状盘点：终端已经从「黑箱」走到「可观察」，但停在「可协商」之前

### 1.1 六条参照系

| 参照物 | 定位 | 终端是怎么被用的 |
|---|---|---|
| **Claude Code** | 生产级商业 harness（~1,884 TS 文件 / 51 万行） | `Bash` 工具 spawn 子 shell → 捕获 stdout → 回填模型；人只能审批，不能介入 |
| **pi** ([repo](https://github.com/earendil-works/pi)) | 「minimal, extensible agent harness that you can make your own」 | 同上；**无内置权限系统**，边界交给容器/沙箱 |
| **pi 的终端扩展**（[`pi-interactive-shell`](https://www.npmjs.com/package/pi-interactive-shell) 0.18 / `pi-persistent-term` 0.5 / `pi-unified-exec` 0.13） | 社区给 pi 补的「可观察终端」能力 | **真实 PTY overlay + 实时旁观 + 随时接管**（`vim`/`htop`/`psql`/`ssh`/`git rebase -i` 均可）；`unified_exec` 提供长驻 shell + `write_stdin` 轮询 |
| **VS Code**（1.106 → 1.129） | IDE 侧把终端「搬进」chat，并逐步让 agent 会话脱离窗口 | 1.106 初始是「事后快照」；后续版本可交互；1.129 起 `!` 前缀可在 chat 直接发终端命令、agent host 支持一个会话多窗口同时渲染 |
| **opencode** ([repo](https://github.com/anomalyco/opencode)) | 开源 TUI 编码 agent，本地 HTTP server + 多客户端 | 权限按工具名/参数键控 `allow/ask/deny`，`once/always/reject` |
| **claw-code / ccb** ([claw](https://github.com/ultraworkers/claw-code), [ccb](https://github.com/claude-code-best/claude-code)) | Rust 移植 / TS 复原版，用于学习与 parity 验证 | 与上游同构；claw-code 自带 12 场景 mock parity harness |

### 1.2 关键事实（我实际核对过的部分）

- VS Code 1.106 的 `chat.tools.terminal.outputLocation` 默认 `none`；每条命令带 **Show Terminal / Show Output** 两个动作；非零退出自动展开输出。**该版本**的数据源是 **shell integration 事件**，输出是事后快照。
- **后续版本已迭代过两轮**：① chat 里的终端变为可交互（不再是只读快照）；② 1.129（2026-07）引入 **agent host**（基于 AHP 协议、独立进程运行 Copilot/Claude/Codex harness），同一会话可被多个窗口同时连接渲染，并支持 chat 内 `!` 前缀直接执行终端命令、agent 通过 session-management 工具跨会话创建/发消息。
- VS Code 在 1.116 前后专门做过**终端提示符 / 等待输入的检测**（PR #276572「Detect questions, request for password in terminal output」、#311765「detect prompts on the last output line」），并且 changelog 明确写了「**The LLM-based prompt-for-input detection is removed**」——即先试过大模型判断、后改回启发式。
- 同一版本把终端工具的**子命令解析**换成了 tree-sitter（PowerShell / bash 语法），并新增 `chat.tools.terminal.blockDetectedFileWrites`（实验）。
- VS Code 也提供「把命令 + 输出 + 退出码作为上下文附件」——但只覆盖**被 shell integration 跟踪到的命令**，且是单向的（终端 → chat）。
- opencode 的权限对象语法是「最后匹配的规则胜出」，bash 的 `always` 授权会给出安全前缀建议（如 `git status*`）。
- pi 的定位是「可改造」而非「安全」：它把审批外包给容器，默认不砍掉 subagent 与 plan mode（据其文档）。

### 1.3 已被反复解决 / 仍无人做好的

| 已解决（不要当创新点） | 仍然空着（你的机会） |
|---|---|
| 真实 PTY + 实时旁观 + 随时接管（`pi-interactive-shell`，已开源） | **对等性**：人仍是「借用 agent 的终端」，没有所有权/租约/交还协议 |
| Agent 跑命令、捕获输出、回填上下文 | **人机共处同一 shell 会话时的「语义」**：谁在操作、是否被打断、人改了什么 |
| 工具级 allow/ask/deny、once/always、前缀记忆 | 授权粒度停在「单次工具调用」，缺**计划级 / 会话级**授权与撤销回滚语义 |
| 终端输出内联到 chat、可交互终端、`!` 直接执行 | **人的介入不给 Agent 留痕**：Agent 不知道人动过终端，下一轮上下文里没有这件事 |
| 隐藏终端选择器、Agent Sessions 列表、子会话导航、agent host 多窗口 | **操作权归属**：人机同时写入同一会话时没有仲裁，谁先谁后靠运气 |
| 静态危险命令检测（AST 解析、只读模式、工作区边界） | 缺**「命令已落在输入行、人改完再回车」**这一档；检测只能事后拦或提前问 |
| 多 agent 并行、session-management 工具 | 多 agent **争用同一个终端**时没有仲裁与审计记录 |

> 这张表就是论文 Related Work 的骨架，也是答辩时「为什么不是 tmux + claude」的第一道防线。

### 1.4 给「可观察」分级：L0–L4（v0.3 新增，本课题的核心评估工具）

把「看得见 Agent 在干什么」拆成可判定的五级。这张表是论文最重要的一张图：

| 级别 | 名称 | 判定标准 | 现实中的实现 |
|---|---|---|---|
| **L0** | 文本转述 | 只有 agent 的自然语言总结，命令与输出都不可验证 | 通用聊天 agent |
| **L1** | 命令回显 | 显示 command + 捕获的 stdout/stderr + exit code | Claude Code、Codex CLI 的 tool 结果 |
| **L2** | 终端镜像 | 真实 PTY 输出渲染给人（ANSI、光标、交互式程序） | VS Code Show Terminal、`pi-persistent-term`、`pi-interactive-shell` |
| **L3** | 可接管 | 人能注入 stdin / Ctrl-C / 交互输入，agent 可被暂停 | `pi-interactive-shell`、VS Code 集成终端 |
| **L4** | 可协商协作 | **显式控制权归属与交还协议 + 人的动作事件化回流上下文 + 命令提交前可编辑放行** | **目前无完整实现** |

横评（答辩直接投这张）：

| 系统 | 级别 | 差什么才到 L4 |
|---|---|---|
| Claude Code / Codex CLI | L1 | 无 PTY 镜像、无接管 |
| Claude Code + tmux | L2–L3 | 借用宿主终端；agent 不知道人接管过 |
| VS Code 1.106+ | L3 | 终端是 agent 工具的资源；人的介入不产生事件 |
| pi + `interactive-shell` | L3 | 四种模式（Interactive/Hands-free/Dispatch/Monitor）全是**agent 监督子进程**的调度轴，不是人机共享控制权的轴 |
| pi + `unified-exec` | L3 | 同上，且面向模型主动轮询 |
| **本课题目标** | **L4** | — |

> **实现状态（2026-11-28）**：上表是 v0.3 的调研结论。本课题已落地 L4 三条判据中的两条——
> G1 对等性（`FloorControl`：租约/抢占/交还）与 G3 提交前可编辑（`write`/`submit` 分离 + `BeforeSubmit`）。
> **G2 做了 v1 的「通用信号」**：handback / keys / interrupt 记 per-terminal 版本，下一次 `runTurn` 的 prompt 会带一条
> 中性通知；模型自己 `terminal read` 观察。但**没有把人的具体动作/命令/屏幕语义注入**，也**不支持中途接管/实时注入**，
> 因此原判据仍未完全满足。论文应写「接近 L4 / G2 v1 已做最小信号、完整语义回流是未来工作」，
> 创新点表述仍为**「智能体与人的协作终端：共享 PTY + 控制权协商」**，不夸大为「双向语义回流已闭环」。
> 实现与验证见 [05](../architecture/05-project-structure.md)、[08](../architecture/08-terminal-model.md)、[28](../harness/28-tool-pipeline.md)、[30](../testing/30-acceptance-history.md)、[32](../handoff/32-repo-improvements.md)。

**L4 的三个判据**（缺一即降到 L3）：G1 对等性（所有权/租约）、G2 语义回流（人动作 → 结构化事件进上下文）、G3 提交前编辑（send/submit 分离）。

> 这张分级表的价值在于：它把「创新性」这种说不清的东西，变成了「你在第几级、别人在第几级、你凭什么说自己是 L4」。

---

## 2. 创新点必须重写：从「功能」到「命题」

### 2.1 原表述的问题

「创新点为智能体与人的协作终端」——评委听不懂，也无法验证。它至少有三处会被追问：

1. 「协作」在哪？如果只是「终端输出显示在 chat 里」，VS Code 已经做了。
2. 和 tmux + claude、和 `pi-interactive-shell` 有什么区别？前者是外部复用宿主终端；后者已经做到「真实 PTY + 实时旁观 + 随时接管」。**如果只是这样，就没有区别。**
3. 怎么证明它更好？没有指标 = 没有结论。

### 2.2 重写后的核心机制（三件事，白纸黑字）

> **注意编号**：本节 M1/M2/M3 是**机制编号**（与里程碑 M1–M4 不是同一套编号）。
>
> **来源声明（写论文时必须交代）**：M2 的「四态」——AI 模式 / 人接管 / 共享 / 只读——最早出现在你与 ChatGPT 的讨论里（见 [01-requirement-origin.md](01-requirement-origin.md) §3）；M1 已由 `pi-interactive-shell` 实现并开源。
> 本课题的增量是：**把三者合成一套协议，在 harness 核心（而非插件）里实现，并给出可判定的分级 L4**。不能把 M2 说成首创。

**M1 共享 PTY（Shared Session）**
一个真实的 shell 进程（ConPTY/PTY）同时被两个客户端 attach：人类 UI 与 Agent 工具执行器。屏幕状态由两侧共享，谁写进去另一侧立刻可见。
*（`pi-interactive-shell` 已有等价能力；本课题的差异是把它做成 harness 原语、可被 subagent 复用、受统一权限层管辖。）*

**M2 操作权协商（Floor Control）**
终端有「当前持有者」（HUMAN / AGENT / SHARED）与租约（lease）。Agent 写终端前需持有 floor；人类可**抢占**（preempt），抢占即产生结构化事件。这是把 CSCW 的 floor control 搬到人机终端上——理论锚点。**现有实现（含 pi 扩展）都是「谁先敲算谁的」无协商抢占，没有归属与交还语义。**

**M3 人类动作事件化（Human-Action-as-Event）**
人类每一次按键块、接管、修改命令行、Ctrl-C，都**记录成**带时间戳与屏幕快照的结构化事件。
> **落地现状（2026-11-28）**：M1 起已完成「记录 + 带 seq 落盘（`--events`）+ 指标离线消费」；
> G2 v1 会在**下一次 `runTurn`** 注入一条通用通知（终端 id + “may have changed”），但**具体动作语义仍未注入**，
> 也**不支持中途接管/实时注入**。当前 agent 仍主要靠工具结果（如 `blocked` 原因）与 `terminal read` 感知人的动作；
> 完整语义回流（[29 §5.6](../handoff/29-m4-handoff.md)）仍是论文「未来工作」。
> 反过来，Agent 的每次写入都是可见、可中断的终端操作（这部分成立）。

> 一句话卖点：**双向可见、控制权可协商、提交前可编辑**。
> 「双向可介入」只做到机制层（人能接管、agent 能被拦），**语义级回流是目标而非现状**。

### 2.3 四档协作模式谱系（这是「可实验」的部分）

| 模式 | Agent 写权限 | 人类角色 | 典型场景 | 理论类比 |
|---|---|---|---|---|
| **Observe 观察** | 只读屏幕，不写 | 自己操作，agent 旁听 | 教 agent 熟悉环境 | 影子模式 / shadowing |
| **Propose 提案** | 只能把命令**草稿**写进输入行，需人按 Enter | 审阅、编辑、放行 | 高风险操作、生产环境 | mixed-initiative proposal |
| **Share 共享** | 可直接写，人可随时抢占 | 共同操作 | 调试、探索性任务 | shared workspace |
| **Delegate 委托** | 默认独占租约；人一介入即抢占 | 监督 / 事后审查 | 批量重构、跑测试 | 现有 CC / pi 模式 |

四档不是四个开关，是**同一个 floor 状态机**的不同参数化：
`agentMaySubmit`、`dangerPolicy`、`leaseMs`（实际 `MODE_PROFILES`，见 [policy.ts](../../src/harness/policy.ts)）；
v0.3 设想的 `requireHumanSubmit`、`preemptible`、`humanEventsToContext` 中，**`humanEventsToContext` 只做了 v1 通用通知**
（下一次 `runTurn` 的 prompt；不含具体动作语义，也不支持中途接管）。
这样实现量可控，且论文里能画一张状态机图。

> **实际边界（必须如实写）**：四档模式**只管 `bash` 的终端提交权**（能否按回车执行命令）；
> `read` / `write` / `edit` / `terminal` / MCP 工具是**另一层面的工具面，不受模式约束**——
> 例如 `observe` 下 agent 仍能改文件。这不是 bug，是刻意的范围边界；
> 工具级权限的设计方向见 [28 §7](../harness/28-tool-pipeline.md)（未实现）。

### 2.4 可检验假设与指标（v0.2：降级为「可选」，默认只做前两列）

> 不做受控被试实验。指标只作为**演示时的自证**与**论文里的定性对照**，由事件日志自动导出；若后期有余力，再补 n≈5 的小规模观察。

**H1**：越往 Share 走，单位任务的人类干预次数上升、但**失败后恢复时间**显著下降。
**H2**：Propose 模式相比 Delegate，**高危命令的误执行率**下降且不显著增加总时长（人只用在关键处）。
**H3**：人类动作事件化能降低「人机交接后的重复描述成本」——用交接后的 token 数与重述次数衡量。

| 指标 | 采集方式 |
|---|---|
| 干预次数 / 干预延迟 | 事件流埋点（floor 变更 / human input / preempt 各一条；`npm run metrics` 离线聚合） |
| 任务完成率 / 首次成功率 | 任务脚本判定 + 人工标注 |
| 恢复时间（出错 → 回到正轨） | 事件流时间差 |
| 交接成本 | 注入上下文的 human-event token 数、人类重述次数 |
| 主观负荷 | ~~NASA-TLX（n=8~12，被试内设计）~~ **v0.2 已砍，不采** |

> **实际做法（v0.2 起，2026-11-03 已落地）**：不做被试实验、不采 NASA-TLX；
> 评估改为「录制回放 + 离线指标 + 3 任务 × 4 模式 = 12 组案例走查」。
> 指标由 `npm run metrics` 从事件日志离线生成（T19），案例数据见 [eval-cases.md](../eval-cases.md)（T20）。
> 原 v0.1 设想的「8 人 × 4 模式 × 3 任务 ≈ 96 次会话」**已作废**，不得再写进论文的实验设计。
> 另：**H3 依赖完整 G2（语义回流）**；当前只有 G2 v1 通用通知（见 §1.4 注），H3 只能写「未来工作」，不能声称已验证；
> 12 组走查实际覆盖的是干预次数 / 接管延迟 / 任务完成度等可观测指标（见 [eval-cases](../eval-cases.md)）。

---

## 3. 合理性审查：三句最难听的话

**质疑 1：「这不就是把 pi 抄一遍？」**
→ 抄袭指控的边界是「是否有一个别人没有的机制 + 是否能论证它有用」。目前方案里只有 M1+M2+M3 是新的，所以**其余部分必须明确写成「为验证该机制而搭的最小载体」**，并在论文里用一张对照表说清取舍（见 §4.5）。不要试图在 harness 完备性上和 pi/CC 比，比不过也没意义。

**质疑 2：「skill / MCP / subagent 三个都是集成活，凑一起算什么？」**
→ 认同。所以三项都只做**一个最小但正确**的实现，并且**都是自研、不是接 SDK**：
skill 是自己写的目录扫描 + frontmatter 解析（零新工具，见 [06 §5](../harness/06-tool-surface.md)）；
MCP client 是手写的 stdio JSON-RPC（不用官方 SDK，见 [06 §6](../harness/06-tool-surface.md)）；
subagent 复用自研 loop 与 `TerminalManager`（见 [06 §7](../harness/06-tool-surface.md)）。
它们统一进**同一个工具注册表与同一个权限裁决点**（`CapabilityRegistry`，见 [28](../harness/28-tool-pipeline.md)），
而不是设计一套 `Capability` 抽象类——这是 M2 的落地决策（`19 §3 D12`）。有架构主张，就不是拼盘。

**质疑 3：「16 周做得完吗？」**
→ 做不完的部分是「完备的 harness」。所以范围必须硬砍：**不做插件系统、不做 hooks、不做 LSP、不做 plan mode、不做 Web 端**。目标代码量 **6k~8k 行 TS**（不含测试与实验脚本），约等于 pi 核心的两三成。下面 §5 给的就是这个砍法。

---

## 4. 技术架构

### 4.1 分层（实际落地：`cli` → {`terminal`, `harness`}，`harness` 只经 `terminal/index.ts` 触终端）

```
cli/          REPL / 接管 / 渲染（唯一读 stdin 的层）
  ├──► harness/   loop / provider / 5 个工具 / capability registry
  └──► terminal/  pty / screen / osc / state / session / manager / floor / events / env
harness/ ──► terminal/（只经 index.ts；拿不到 PTY 句柄，也拿不到 pid）
```

> v0.3 原图的 `clients/`、`core/`、`TerminalBroker` 是**设想命名**；实际结构、接口契约与依赖规则以
> [05-project-structure.md](../architecture/05-project-structure.md) §1–§3 为准，终端资源模型见 [08](../architecture/08-terminal-model.md)。

**为什么必须分层：** 这样 `harness` 可以完全脱离 UI 单测；`terminal` 可以脱离 LLM 单测（喂固定字节流断言屏幕状态）。毕设答辩时「你怎么保证质量」有答案：**两层都有纯函数边界 + 事件流可回放**。

### 4.2 关键接口（契约以此为准，实现签名见 `src/terminal/index.ts`）

```ts
// —— 终端层 —— 完整契约见 05 §2 / §2.2
interface TerminalSession {
  write(src: Origin, text: string): void;          // 键入，不含回车
  submit(src: Origin, text: string): Promise<SubmitResult>; // 单独一次，过 BeforeSubmit
  read(opts: ReadOptions): Promise<Snapshot>;      // 等 quiet / prompt / exit / regex
  snapshot(tailLines?: number): Snapshot;
  run(command: string, opts?: ReadOptions): Promise<{ submit: SubmitResult; snapshot: Snapshot }>; // bash 的落点
  keys(src: Origin, seq: string): void;   // 特殊键序列（事件带来源）
  interrupt(src: Origin): void;            // SIGINT，记 interrupt 事件
  status(): SessionStatus;
}

interface TerminalManager {                         // 生命周期：create / list / get / default / kill / killAll
  create(opts?: CreateOptions): Promise<TerminalSession>;
}

type BeforeSubmit = (req: { src: Origin; text: string; terminalId: string; status: SessionStatus })
  => { action: 'allow' } | { action: 'block'; reason: string } | { action: 'rewrite'; text: string };

interface TermEvent {                               // 事件类型以 terminal/events.ts 为准
  seq: number; at: number; stream: string;
  type: 'data' | 'write' | 'submit' | 'keys' | 'interrupt' | 'osc' | 'state'
      | 'floor' | 'guard' | 'exit' | 'session_created' | 'session_closed' | 'snapshot' | 'error';
  payload?: unknown; screenHash?: string;
}
```

**Agent 侧暴露 5 个工具**（工具面越小，harness 越「最小」；**执行与生命周期分开**）：

| 工具 | 语义 |
|---|---|
| `read` / `write` / `edit` | 文件操作（与 pi 一致） |
| `bash({command, terminal?, timeout_ms?})` | 在指定终端（默认 / `new` / id-name）键入一行并等待 |
| `terminal({action})` | 生命周期：`create` / `list` / `read` / `keys` / `kill` |

> 关键设计：**`write` 与 `submit` 在 `TerminalSession` 层必须分开**——「提案模式」= 只允许 write；
> 「危险命令拦截」= 在 submit 前插一刀。但模型只看到一个 `bash`：**机制对引擎分开，工具对模型合并**。
> 详见 [06](../harness/06-tool-surface.md) 与 [08](../architecture/08-terminal-model.md)。

### 4.3 三个必须做对的机制

**(a) `read` 的等待策略 —— 不要 `sleep(2000)`**
Agent 在真实 shell 里最大的失败源是「不知道命令跑完没有 / 是不是在等输入」。

```
read({until, idleMs=700, maxWaitMs=30_000}):
  累积 PTY 字节 → 喂给 xterm-headless → 每次喂完重置 idle 计时
  返回条件：
    until='quiet'  : 开始 read 之后有新输出 + 空闲 idleMs
    until='prompt' : state==='prompt' 且空闲 idleMs
    until=RegExp   : 屏幕尾部匹配 + 空闲 idleMs
    until='exit'   : 进程退出（或超时）
  始终附加：{ state, waitingForInput, exitCode?, cwd?, text, lines, cursor }
```

`waitingForInput` 是加分项：能识别 `[y/N]`、`Password:`、普通问句、Shell 提示符。**这是现有 agent 在终端里翻车的主要原因，而共享屏幕让你天然能算出来。**
（全屏 TUI 如 vim/htop 不在此列：子进程不发 OSC，只能靠人接管。）

**(b) 人类抢占作为事件，不是打断**
人类在 agent 持有 floor 时按键 → 不静默丢弃，而是：
1. `preempt()` 收回 floor（已实现：人 `write`/`submit` 自动抢占）；
2. 记 `floor` / `write` / `submit` 事件（已实现：带 `seq` 与屏幕指纹，可 `--events` 落盘、可 `/screen` 看现场）；
3. 把「人类在 t 时刻接管，正在输入 `xxx`，当时屏幕是 …」作为一条**紧凑消息**放进 agent 的下一轮上下文
   —— **v1 只做了通用通知（终端 id + 可能变化），具体动作/屏幕语义仍未实现**。

**落地现状**：G2 v1 已在下一次 `runTurn` 注入通用通知，模型会自己 `terminal read`；但 agent 仍可从工具结果间接知道
「被接管」（例如 `bash` 返回 `state=blocked reason=floor:human-owns`）。「人改了什么 / 何时接管」的完整语义化回流
仍是论文「未来工作」；且当前 CLI 不支持 `runTurn` 中途接管/实时注入。

**(c) 审批夹在「提交」而不是「调用」上**
现有实现的审批粒度是「工具调用」——要么整条 bash 放行，要么拒绝。我们因为控制了写入路径，可以做到：

> Agent 已经把命令**打进终端**（可见），人在按 Enter 之前看到高亮，可以**直接编辑**再放行。

这就是「低成本运行时干预通道」，也是 §1.3 表里那个空白。CommandGuard 在 submit 时做三件事：规则匹配（危险模式 / 越界路径）→ 模式判定（当前 mode 是否允许 agent 自行 submit）→ 决定 `auto | ask | block`。

### 4.4 三项基础设施怎么挂进来（**自研 + 同一个工具面**，不是统一接口）

> **落地修正（M2 决策）**：v0.3 原设想「Tool / Skill / Subagent / MCP 都实现同一个 `Capability` 接口」，
> 实际**没有引入该抽象类**。落地方式是：skill 不是工具（目录进系统提示，正文用 `read`）；
> MCP 工具包装成 `ToolDef` 动态注册；subagent 是可选的 `task` 工具——三者都由
> `CapabilityRegistry` **唯一组装、唯一裁决**，权限逻辑不进 `loop`。见 [06 §5–§7](../harness/06-tool-surface.md)、[28](../harness/28-tool-pipeline.md)。

| 能力 | 最小正确实现（实际） | 与创新点的联系 |
|---|---|---|
| **Skill** | 目录扫描 + frontmatter 解析；系统提示只列「名字+描述+路径」，正文/资源由模型 `read`/`bash` 自己用；零新工具 | 高频流程写成 skill，减少来回；「不引入 skill runtime」是相信模型的具体体现 |
| **MCP client** | **手写** stdio JSON-RPC：`initialize` → `tools/list`（分页）→ `tools/call`；工具名 `mcp__<server>__<tool>`；`trust` 默认 false（fail-closed）；崩溃摘除、大结果落盘 | 把「审批策略」延伸到外部工具；证明工具面可扩展而不膨胀 |
| **Subagent** | `task` 工具：**独立 messages + 独立 `TerminalManager`**；工具面裁剪为 `read/write/edit/bash`；只回摘要；不可递归 | 多终端正好暴露「争用与仲裁」问题；最小版只做隔离，不做矩阵视图 |

**Subagent 的一条重要决策：每个 subagent 独占一个 `TerminalManager`（独立 PTY），不与主会话抢终端。**
实际（M3 最小版）：子代理终端**不进入主 CLI 的 `/term` 列表**，「人同时观察多个终端」的会话矩阵**未实现**；
这是与 v0.3 设想的一处已知差距，如实写进论文「局限」（见 §6 实际结果与 [06 §7](../harness/06-tool-surface.md)）。

### 4.5 与 pi / CC 的取舍对照（论文可直接用）

| 维度 | Claude Code | pi | 本课题 |
|---|---|---|---|
| 扩展机制 | hooks + skills + plugins | 同进程 TS 扩展 | **无插件**；只留 skill / MCP 两个能力入口 |
| 终端关系 | spawn 子 shell，输出回填 | 同左 | **共享 PTY（无独立 attach 客户端）** |
| 人在环粒度 | 工具调用级审批 | 无内置权限（靠容器） | **命令提交级 + 操作权协商** |
| 人类输入回流 | 无 | 无 | **事件已记录 + G2 v1 通用通知**；**完整语义/中途接管未实现**（见 §4.3(b)） |
| 中断语义 | ESC 中断整轮 | steer | **抢占 lease，会话不丢** |
| 多会话 | 子 agent | 默认砍掉 | subagent 各自 PTY（最小版：无会话矩阵，见 06 §7） |
| 可复现 | session 文件 | JSONL 树 | JSONL + **LLM 录制/回放** |

> 这张表把「舍」写得很清楚：**舍掉扩展生态，换一个别人没有的交互层**。这在答辩里比「我实现了 45 个工具」有说服力得多。

**与 `pi-interactive-shell` 的直接对照（论文单独一节）**：
它把该能力做成**插件**——agent 调 `interactive_shell({command})` 起一个子进程，人可抢键盘；四种模式全是 agent 侧的监督调度。
本课题把它做成 harness 的**核心原语**——同一个 PTY 可被人类客户端与工具执行器同时 attach，权限层统一，控制权协议对 subagent 同样生效；
人的动作**已事件化落盘**，但「回流上下文」尚未闭环（G2，见 §4.3(b)）。
差异不在「有没有终端」，而在**架构位置 + 控制权协议**。这句话是整篇论文的定位句。

### 4.6 平台实测结论（我已在你机器上验证过，不是纸面推测）

| 项 | 结论 |
|---|---|
| `node-pty@1.1.0` | **自带 `prebuilds/win32-x64`**，无需 VS Build Tools、无需 node-gyp；`npm i` 17 秒装完 |
| ConPTY 实际可用 | 已实测 spawn `cmd.exe` → 收到完整 ANSI 流（含 OSC 标题、光标定位、`?9001h`），`echo` 与嵌套 `powershell` 均正常 |
| 已知坑 1 | **npm 11 默认拦截 install scripts**，新克隆要 `npm approve-scripts node-pty`，否则原生绑定没装好。要写进 README 与 `postinstall` 提示 |
| 已知坑 2 | `pty.kill()` 时 `conpty_console_list_agent` 抛 `AttachConsole failed`（node-pty 在 Windows 的已知问题），非致命，但退出路径要包 try/catch，别让它污染日志 |
| 屏幕解析 | 用 `@xterm/headless`（VS Code 自己就用它）；**不引入 `@xterm/addon-serialize`**（快照直接读 buffer 行文本），依赖清单见 `AGENTS §5`。**已实测**：喂入真实 ConPTY 字节流后能正确还原行文本、光标坐标、颜色转义，`buffer.active.getLine(y).translateToString()` 可直接用于 diff 与「是否在等输入」判定 |
| 备选栈 | Python + Textual + pywinpty 也行，但 Python 3.14 太新、pywinpty 轮子不一定齐；**推荐 TS** |

---

## 5. 实现范围：明确写死「不做什么」

> 分期、模块预算与逐阶段验收的旧计划已删除（git history 可查）；当前路线图见 [10](../handoff/10-roadmap.md)。
> 当前剩余任务与里程碑见 [10-roadmap.md](../handoff/10-roadmap.md)；
> 已交付范围与质量数据见 [29-m4-handoff](../handoff/29-m4-handoff.md)。
> 本节只保留「不做什么」这条红线（论文「局限」直接引用）。

### 5.1 实际交付与 v0.3 规划的四处偏差（如实写进论文）

1. **Provider 只实现 Anthropic Messages**，不做「OpenAI 兼容 + 可选 Anthropic」的多路由（理由见 [07](../harness/07-api-and-stack.md)）。
2. **不引入 `Capability` 抽象类**：MCP 工具以 `ToolDef` 形式进唯一注册表；skill 不是工具；subagent 是可选 `task` 工具（见 §4.4 与 06）。
3. **subagent 单层串行、没有会话矩阵**；录制回放只替换模型（工具仍真执行）。
   代码量为 `src/` 约 **6,850 行 TS**（2026-11-28 统计，含注释与空行），在设计红线 6k~8k 之内。
4. **G2 只做了 v1 通用通知**：事件已记录；下一次 `runTurn` 会带“终端 id + 可能变化”的中性通知，但具体动作语义、
   中途接管/实时注入仍未实现（见 §1.4 注、§4.3(b)、[32 §8](../handoff/32-repo-improvements.md)）。
   论文的创新点仍表述为「共享 PTY + 控制权协商」，不写「双向语义回流已实现」。

### 5.2 明确不做（写进论文「局限」部分，反而是加分）

插件系统 / hooks 事件总线 / LSP / plan mode / Web 或桌面端 / ACP 集成 / 云端或远程 agent / 企业级 RBAC / macOS 打磨 / 多 provider 的鉴权花活 / **工具级权限（声明层过滤，见 [28 §7](../harness/28-tool-pipeline.md)）**。

---

## 6. 16 周里程碑（计划口径见 02，这里只记实际）

> 原 v0.3 的逐周表（W1–W16）所在的旧计划已删除（git history 可查）；
> 该计划的关键假设「M1 在 W8 达成」已兑现，逐周内容不再复制到本文。**以下只记实际结果（截至 2026-11-03）。**

| 里程碑 | 状态与证据 |
|---|---|
| **M1** 终端资源化 + 共享控制 + CLI | ✅ 已验收（tag `m1-accepted`）；26/26 用例，见 [30](../testing/30-acceptance-history.md)、[14](../testing/14-fixes-summary.md) |
| **M2** Skill / MCP / 注册表 / env | ✅ 已验收（tag `m2-accepted`）；14/14 用例，见 [30](../testing/30-acceptance-history.md) |
| **M3** 记忆 / 压缩 / 子代理 / 回放 | ✅ 已验收（tag `m3-accepted`）；9/9 用例 + D1/D2，见 [30](../testing/30-acceptance-history.md) |
| **M4** 交付层（一键检查 / 指标 / 案例 / 收口） | ✅ 已验收（tag `m4-accepted`；T21 attach ❌ 已砍、T22 ✅）；见 [29](../handoff/29-m4-handoff.md) |
| **M5** 论文与答辩 | 🔄 T23 大纲 ✅；T24–T26 待做 |

**当前质量基线**：**280 单测 / 27 测试文件**（`npm test`）；`npm run check` 全绿；`npm run demo:check` 5/5；
`npm run eval` 12/12 组（两批数据，见 [30 §4.1](../testing/30-acceptance-history.md)）。数字以 [AGENTS.md §2/§12](../../AGENTS.md) 为准。

**实际 M3 是「最小版」**（与 v0.3 设想的差距，如实写进论文）：压缩为**确定性截断**（不调模型）、
subagent **单层串行**（**没有**会话矩阵）、回放**只替换模型**（工具仍真执行）。
任务与验收见 [10-roadmap.md](../handoff/10-roadmap.md)、[30](../testing/30-acceptance-history.md)。

---

## 7. 风险与对策

| 风险 | 概率 | 影响 | 对策 |
|---|---|---|---|
| 工作量爆炸 | 高 | 极高 | 代码量红线 8k 行；W8 是硬 checkpoint，砍 P2 保 M1 |
| 被评委判「复刻」 | 中 | 高 | §2 的三机制 + §4.5 对照表 + §2.4 实验数据，三位一体 |
| ConPTY 重绘导致光标/标记错位 | 中 | 中 | 用 xterm-headless 做屏幕模型；**在字节流上解析 OSC、只依赖事件顺序**（[03 §4.4](../architecture/03-terminal-layering.md)）；不做「嵌套真终端」 |
| 现场演示翻车（网络/模型/额度） | 高 | 高 | **LLM 录制回放**：预录 3 条演示轨迹，断网也能演 |
| 验收标准模糊 → 一路加功能做不完 | 中 | 高 | 三个剧本写死为验收标准；剧本不过就不加功能 |
| 模型行为不可复现 | 高 | 中 | 固定 model/temperature，录制回放做对照 |

---

## 8. 三分钟答辩演示脚本（v0.3 设计稿；实际脚本见 17）

> 实际演示的准备、五剧本、成功判据与常见意外，见 [17-runbook.md](../demo/17-runbook.md) 与
> [17 §0.1](../demo/17-runbook.md)。下面保留 v0.3「先写脚本、倒推功能」的原始设计。

1. **0:00 委托模式**：说「跑一遍测试并修掉失败」，agent 在终端里跑，人只旁观 → 一条失败。
2. **0:30 人类抢占**：人直接在那个终端里改了一行测试命令，回车。Agent 立刻收到事件：「人类接管了，改了 X，屏幕现在是 Y」，并基于此继续 → 修好了。
3. **1:20 切到提案模式**：agent 想 `rm -rf`，命令**出现在终端里但没执行**，人把它改成 `rm -rf ./build`，回车，放行。
4. **2:10 subagent**：把「查这个报错的历史 issue」派给一个 subagent，它有自己的终端；人看主终端、收子代理摘要。
   *（v0.3 原稿写「人同时看两个屏幕」——**会话矩阵未实现**，最低版只有独立终端 + 摘要回传。）*
5. **2:40 收尾**：投屏一张图 —— 四档模式 × 三个指标的对比（干预次数 / 恢复时间 / 交接 token；数据可由 `npm run metrics` 导出）。

> 这条脚本反推出的功能集，正好等于 P0+P1+（MCP/skill 只在 2:10 露一面）。**先写脚本，再写代码。**

---

## 9. v0.3 待拍板的 6 件事（**已全部拍板，保留为决策溯源**）

| # | v0.3 的问题 | 拍板结果 | 出处 |
|---|---|---|---|
| 1 | 主平台：Windows 还是 WSL/Ubuntu | **Windows 优先**（node-pty 自带 win32 预编译；pwsh + VS Code shell integration 是唯一可用 SI 路径；`cmd.exe` 降级为启发式） | [AGENTS §3](../../AGENTS.md)、[03 §4](../architecture/03-terminal-layering.md) |
| 2 | UI 形态：TUI / Web 观察面板 / Web 优先 | **纯 CLI，无 TUI 框架**——「一个 TTY 一个 stdin」让控制权成为可验证的系统性质 | [AGENTS §13](../../AGENTS.md)、[04](../usage/04-cli-ux-spec.md) |
| 3 | 实验做不做 | **不做被试实验**；改为录制回放 + 离线指标 + 12 组案例走查（见 §2.4） | §0.1、§2.4、[eval-cases](../eval-cases.md) |
| 4 | 三项基础设施取舍 | **三项都做最小版**，且均为**自研**：skill / MCP client / subagent | [06 §5–§7](../harness/06-tool-surface.md) |
| 5 | 模型来源 | 由 `.env` 配置的 Anthropic Messages 网关（`describeConfig()` 脱敏，**文档不记录任何 key**） | [07](../harness/07-api-and-stack.md)、[AGENTS §9](../../AGENTS.md) |
| 6 | 与 ChatGPT 那篇讨论的结论 | 已导出为 `docs/conversation_export.txt`（只读），提炼见 [01](01-requirement-origin.md) | 01 |

---

## 附：v0.3「下一步」的落地去向（保留为历史）

1. 按 §4.2 的接口写终端层骨架 + 单测 → **已落地**：`src/terminal/`，单测见 `test/terminal/`；
2. 写 ADR、画四档模式状态机 → **并入** [05](../architecture/05-project-structure.md) 与 [04](../usage/04-cli-ux-spec.md)（未单独建 ADR 文件）；
3. 建「实验设计」文档 → **已砍**（不做被试实验）；评估设计改为 [eval-cases.md](../eval-cases.md)（12 组走查）。

---

*参考：*
- [pi](https://github.com/earendil-works/pi) · [opencode](https://github.com/anomalyco/opencode) · [claw-code](https://github.com/ultraworkers/claw-code) · [claude-code-best](https://github.com/claude-code-best/claude-code) · [claude-code-book](https://github.com/lintsinghua/claude-code-book)
- [VS Code 1.106 release notes](https://code.visualstudio.com/updates/v1_106#_view-terminal-output-inside-chat)
- [learn.shareai.run（最小 harness 教程）](https://learn.shareai.run/zh/) · [lintsinghua.github.io（harness 概念）](https://lintsinghua.github.io/)
