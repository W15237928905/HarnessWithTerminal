# 00 · 选题论证与技术架构（讨论稿 v0.3）

> 目标：把「做一个像 pi 的最小 Harness Demo」这个想法，收窄成一个**能立项、能写完、能答辩**的毕设。
> 结论先行：**选题成立，但必须改三处**——收窄创新点、砍掉插件野心、把「协作终端」从功能描述改成可检验命题。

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

> **来源声明（写论文时必须交代）**：M2 的「四态」——AI 模式 / 人接管 / 共享 / 只读——最早出现在你与 ChatGPT 的讨论里（见 [01-requirement-origin.md](01-requirement-origin.md) §3）；M1 已由 `pi-interactive-shell` 实现并开源。
> 本课题的增量是：**把三者合成一套协议，在 harness 核心（而非插件）里实现，并给出可判定的分级 L4**。不能把 M2 说成首创。

**M1 共享 PTY（Shared Session）**
一个真实的 shell 进程（ConPTY/PTY）同时被两个客户端 attach：人类 UI 与 Agent 工具执行器。屏幕状态由两侧共享，谁写进去另一侧立刻可见。
*（`pi-interactive-shell` 已有等价能力；本课题的差异是把它做成 harness 原语、可被 subagent 复用、受统一权限层管辖。）*

**M2 操作权协商（Floor Control）**
终端有「当前持有者」（HUMAN / AGENT / SHARED）与租约（lease）。Agent 写终端前需持有 floor；人类可**抢占**（preempt），抢占即产生结构化事件。这是把 CSCW 的 floor control 搬到人机终端上——理论锚点。**现有实现（含 pi 扩展）都是「谁先敲算谁的」无协商抢占，没有归属与交还语义。**

**M3 人类动作事件化（Human-Action-as-Event）**
人类每一次按键块、接管、修改命令行、Ctrl-C，都被转成带时间戳与屏幕快照的**结构化事件**注入 Agent 上下文。反过来，Agent 的每次写入也是可见、可中断、可回滚的终端操作。

> 一句话卖点：**双向可见、双向可介入、控制权可协商**。
> 现有实现全是单向的（agent 写给 agent 自己看），这是可论证的空白。

### 2.3 四档协作模式谱系（这是「可实验」的部分）

| 模式 | Agent 写权限 | 人类角色 | 典型场景 | 理论类比 |
|---|---|---|---|---|
| **Observe 观察** | 只读屏幕，不写 | 自己操作，agent 旁听 | 教 agent 熟悉环境 | 影子模式 / shadowing |
| **Propose 提案** | 只能把命令**草稿**写进输入行，需人按 Enter | 审阅、编辑、放行 | 高风险操作、生产环境 | mixed-initiative proposal |
| **Share 共享** | 可直接写，人可随时抢占 | 共同操作 | 调试、探索性任务 | shared workspace |
| **Delegate 委托** | 独占 lease，人只能看 | 监督 / 事后审查 | 批量重构、跑测试 | 现有 CC / pi 模式 |

四档不是四个开关，是**同一个 floor 状态机**的不同参数化：
`agentMayWrite`、`requireHumanSubmit`、`preemptible`、`leaseMs`、`humanEventsToContext`。
这样实现量可控，且论文里能画一张状态机图。

### 2.4 可检验假设与指标（v0.2：降级为「可选」，默认只做前两列）

> 不做受控被试实验。指标只作为**演示时的自证**与**论文里的定性对照**，由事件日志自动导出；若后期有余力，再补 n≈5 的小规模观察。

**H1**：越往 Share 走，单位任务的人类干预次数上升、但**失败后恢复时间**显著下降。
**H2**：Propose 模式相比 Delegate，**高危命令的误执行率**下降且不显著增加总时长（人只用在关键处）。
**H3**：人类动作事件化能降低「人机交接后的重复描述成本」——用交接后的 token 数与重述次数衡量。

| 指标 | 采集方式 |
|---|---|
| 干预次数 / 干预延迟 | Broker 埋点（每次 floor 变更、human input、preempt 记一条） |
| 任务完成率 / 首次成功率 | 任务脚本判定 + 人工标注 |
| 恢复时间（出错 → 回到正轨） | 事件流时间差 |
| 交接成本 | 注入上下文的 human-event token 数、人类重述次数 |
| 主观负荷 | NASA-TLX（n=8~12，被试内设计，四模式 × 三任务） |

这是本科毕设**完全做得到**的规模：8 人 × 4 模式 × 3 任务 ≈ 96 次会话，一人两天跑完。

---

## 3. 合理性审查：三句最难听的话

**质疑 1：「这不就是把 pi 抄一遍？」**
→ 抄袭指控的边界是「是否有一个别人没有的机制 + 是否能论证它有用」。目前方案里只有 M1+M2+M3 是新的，所以**其余部分必须明确写成「为验证该机制而搭的最小载体」**，并在论文里用一张对照表说清取舍（见 §4.5）。不要试图在 harness 完备性上和 pi/CC 比，比不过也没意义。

**质疑 2：「skill / MCP / subagent 三个都是集成活，凑一起算什么？」**
→ 认同。所以三项都只做**一个最小但正确**的实现，并用**统一的 capability 抽象**串起来（Tool / Skill / Subagent / MCP 工具都实现同一个 `Capability` 接口，统一进 Router 与权限层）。有架构主张，就不是拼盘。

**质疑 3：「16 周做得完吗？」**
→ 做不完的部分是「完备的 harness」。所以范围必须硬砍：**不做插件系统、不做 hooks、不做 LSP、不做 plan mode、不做 Web 端**。目标代码量 **6k~8k 行 TS**（不含测试与实验脚本），约等于 pi 核心的两三成。下面 §5 给的就是这个砍法。

---

## 4. 技术架构

### 4.1 分层（一句话：UI 与 Agent 都不许直接碰 PTY）

```
┌──────────────────────────────────────────────────────────────┐
│  clients/                                                    │
│   ├─ HumanClient (TUI: 会话栏 + 终端视口 + 输入行)             │
│   └─ AgentClient (ToolExecutor: term.* 工具的实现方)           │
└───────────────┬──────────────────────────┬───────────────────┘
                │ attach / write / read     │
┌───────────────▼──────────────────────────▼───────────────────┐
│  core/terminal  ——  唯一核心创新层                            │
│   PtySession      : node-pty 持有真实 shell                    │
│   ScreenModel     : @xterm/headless 解析 ANSI → 可 diff 的屏幕  │
│   FloorControl    : 持有者 + 租约 + 抢占/交还                  │
│   EventLog        : 所有写入/按键/抢占 → 有 seq 的事件流        │
│   CommandGuard    : 在「按 Enter 之前」拦截并校验命令行         │
└───────────────┬──────────────────────────────────────────────┘
                │
┌───────────────▼──────────────────────────────────────────────┐
│  core/agent  ——  最小 harness                                │
│   AgentLoop(async generator) → Provider → ToolRouter → Tools  │
│   CapabilityRegistry: tool / skill / mcp-tool / subagent 同构  │
│   SessionStore: append-only JSONL (id/parentId) + resume       │
│   ContextManager: 分层压缩 + 预算                             │
│   Policy: 工具级 + 命令级 + 模式级 三档策略                    │
└──────────────────────────────────────────────────────────────┘
```

**为什么必须分层：** 这样 `core/agent` 可以完全脱离 UI 单测；`core/terminal` 可以脱离 LLM 单测（喂固定字节流断言屏幕状态）。毕设答辩时「你怎么保证质量」有答案：**两层都有纯函数边界 + 事件流可回放**。

### 4.2 关键接口（先定契约，再写实现）

```ts
// —— 终端层 ——
interface PtySession {
  write(src: 'human' | 'agent', text: string): Promise<void>; // 不含 Enter
  submit(src: 'human' | 'agent'): Promise<SubmitResult>;      // 单独一次，过 CommandGuard
  read(o: ReadOpts): Promise<ScreenDiff>;                     // 见 §4.3
  snapshot(): string[];                                       // 可见屏幕纯文本
  resize(cols: number, rows: number): void;
}

interface FloorControl {
  owner(): 'human' | 'agent';
  request(who: 'agent', opts: { leaseMs?: number; mode: Mode }): Promise<Lease>;
  preempt(who: 'human', reason: string): void;   // 人永远可以抢占
  release(lease: Lease): void;
}

interface TerminalEvent {
  seq: number; at: number;
  kind: 'agent_write' | 'agent_submit' | 'human_input' | 'human_preempt'
      | 'human_submit' | 'guard_block' | 'exit';
  payload: unknown;
  screenHash: string;       // 便于回归测试
}
```

**Agent 侧暴露 5 个工具**（工具面越小，harness 越「最小」；**执行与生命周期分开**）：

| 工具 | 语义 |
|---|---|
| `read` / `write` / `edit` | 文件操作（与 pi 一致） |
| `bash({command, terminal?})` | 在指定终端（默认 / `new` / id-name）键入一行并等待 |
| `terminal({action})` | 生命周期：`create` / `list` / `read` / `keys` / `kill` |

> 关键设计：**`send` 与 `submit` 在 `TerminalSession` 层必须分开**——「提案模式」= 只允许 send；
> 「危险命令拦截」= 在 submit 前插一刀。但模型只看到一个 `bash`：**机制对引擎分开，工具对模型合并**。
> 详见 `docs/06` 与 `docs/08`。

### 4.3 三个必须做对的机制

**(a) `read` 的等待策略 —— 不要 `sleep(2000)`**
Agent 在真实 shell 里最大的失败源是「不知道命令跑完没有 / 是不是在等输入」。

```
read({until, idleMs=400, maxWaitMs=30_000}):
  累积 PTY 字节 → 喂给 xterm-headless → 每次喂完重置 idle 计时
  返回条件（先到先得）：
    until='quiet'  : 空闲 idleMs
    until='prompt' : 空闲 + 末行匹配提示符正则 + 光标在行首
    until='regex'  : 匹配用户给的 /.../
    until='exit'   : 进程退出
  始终附加：{ isWaitingForInput: bool, screenTail: string, cursorLine }
```

`isWaitingForInput` 是加分项：能识别 `[y/N]`、`Password:`、`git commit` 打开编辑器、`npm i` 的确认框。**这是现有 agent 在终端里翻车的主要原因，而共享屏幕让你天然能算出来。**

**(b) 人类抢占作为事件，不是打断**
人类在 agent 持有 floor 时按键 → 不静默丢弃，而是：
1. `preempt()` 收回 floor；
2. 记 `human_preempt` 事件（含当时屏幕快照）；
3. 把「人类在 t 时刻接管，正在输入 `xxx`，当时屏幕是 …」作为一条**紧凑消息**放进 agent 的下一轮上下文。

这样 agent 知道「我被接管了」，而不是莫名其妙地「命令没生效」。这是 H3 的实验对象。

**(c) 审批夹在「提交」而不是「调用」上**
现有实现的审批粒度是「工具调用」——要么整条 bash 放行，要么拒绝。我们因为控制了写入路径，可以做到：

> Agent 已经把命令**打进终端**（可见），人在按 Enter 之前看到高亮，可以**直接编辑**再放行。

这就是「低成本运行时干预通道」，也是 §1.3 表里那个空白。CommandGuard 在 submit 时做三件事：规则匹配（危险模式 / 越界路径）→ 模式判定（当前 mode 是否允许 agent 自行 submit）→ 决定 `auto | ask | block`。

### 4.4 三项基础设施怎么挂进来（统一为 Capability）

```ts
interface Capability {
  kind: 'tool' | 'skill' | 'mcp_tool' | 'subagent';
  name: string;
  describe(): ToolSpec;            // 统一给模型看的 schema
  availableFor(ctx: AgentCtx): boolean;  // 权限/模式/子代理白名单
  invoke(args: unknown, ctx: AgentCtx): Promise<unknown>;
}
```

| 能力 | 最小正确实现 | 行数估计 | 与创新点的联系 |
|---|---|---|---|
| **Skill** | `SKILL.md` frontmatter（name/description/when）+ 两级加载：目录进系统提示，正文由 `skill.load` 工具拉取；`allowed-tools` 收窄工具面 | ~250 | 高频流程（如「跑测试并定位失败」）可写成 skill，减少来回 |
| **MCP client** | stdio JSON-RPC：`initialize` → `tools/list` → `tools/call` → `notifications/tools/list_changed`；工具名加 server 前缀；支持按 server 整体信任 | ~450 | 把「审批策略」延伸到外部工具；演示生态兼容 |
| **Subagent** | 嵌套 AgentLoop：**独立 context + 独立 PtySession**（绝不共享 PTY），工具子集，结束时只回一份摘要 | ~400 | 多终端时正好暴露「争用与仲裁」问题，可做会话矩阵视图 |

**Subagent 的一条重要决策：每个 subagent 独占一个 PTY，人类可以同时观察多个终端。** 这比「共享一个终端」清晰得多，也顺便回答了 §1.3 最后一行「多 agent 争用终端的仲裁」——你的答案是**隔离 + 矩阵视图 + 人的注意力调度**。

### 4.5 与 pi / CC 的取舍对照（论文可直接用）

| 维度 | Claude Code | pi | 本课题 |
|---|---|---|---|
| 扩展机制 | hooks + skills + plugins | 同进程 TS 扩展 | **无插件**；只留 skill / MCP 两个能力入口 |
| 终端关系 | spawn 子 shell，输出回填 | 同左 | **共享 PTY，双端 attach** |
| 人在环粒度 | 工具调用级审批 | 无内置权限（靠容器） | **命令提交级 + 操作权协商** |
| 人类输入回流 | 无 | 无 | **人类动作 → 结构化事件进上下文** |
| 中断语义 | ESC 中断整轮 | steer | **抢占 lease，会话不丢** |
| 多会话 | 子 agent | 默认砍掉 | subagent 各自 PTY + 会话矩阵 |
| 可复现 | session 文件 | JSONL 树 | JSONL + **LLM 录制/回放** |

> 这张表把「舍」写得很清楚：**舍掉扩展生态，换一个别人没有的交互层**。这在答辩里比「我实现了 45 个工具」有说服力得多。

**与 `pi-interactive-shell` 的直接对照（论文单独一节）**：
它把该能力做成**插件**——agent 调 `interactive_shell({command})` 起一个子进程，人可抢键盘；四种模式全是 agent 侧的监督调度。
本课题把它做成 harness 的**核心原语**——同一个 PTY 可被人类客户端与工具执行器同时 attach，权限层统一，控制权协议对 subagent 同样生效，且人的动作回流上下文。
差异不在「有没有终端」，而在**架构位置 + 控制权协议**。这句话是整篇论文的定位句。

### 4.6 平台实测结论（我已在你机器上验证过，不是纸面推测）

| 项 | 结论 |
|---|---|
| `node-pty@1.1.0` | **自带 `prebuilds/win32-x64`**，无需 VS Build Tools、无需 node-gyp；`npm i` 17 秒装完 |
| ConPTY 实际可用 | 已实测 spawn `cmd.exe` → 收到完整 ANSI 流（含 OSC 标题、光标定位、`?9001h`），`echo` 与嵌套 `powershell` 均正常 |
| 已知坑 1 | **npm 11 默认拦截 install scripts**，新克隆要 `npm approve-scripts node-pty`，否则原生绑定没装好。要写进 README 与 `postinstall` 提示 |
| 已知坑 2 | `pty.kill()` 时 `conpty_console_list_agent` 抛 `AttachConsole failed`（node-pty 在 Windows 的已知问题），非致命，但退出路径要包 try/catch，别让它污染日志 |
| 屏幕解析 | 用 `@xterm/headless`（VS Code 自己就用它）+ `@xterm/addon-serialize`，不要自己写 VT 解析器。**已实测**：喂入真实 ConPTY 字节流后能正确还原行文本、光标坐标、颜色转义，`buffer.active.getLine(y).translateToString()` 可直接用于 diff 与「是否在等输入」判定 |
| 备选栈 | Python + Textual + pywinpty 也行，但 Python 3.14 太新、pywinpty 轮子不一定齐；**推荐 TS** |

---

## 5. 实现范围：明确写死「不做什么」

### P0 骨架（必须，约 4 周）
1. `AgentLoop`：async generator、流式、tool_call 循环、中断、max turns
2. `Provider`：OpenAI 兼容（baseURL 覆盖即可覆盖 DeepSeek/Kimi/GLM/Qwen）+ 可选 Anthropic 适配
3. `ToolRegistry` + zod schema + 4 个终端工具 + `fs.read/write/edit/glob/grep`
4. `PtySession` + `ScreenModel` + `FloorControl` + `EventLog`
5. TUI：上=会话流，下=终端视口；Tab 切焦点；Esc 中断
6. 配置 + 工作区边界（safe path）

### P1 创新点主体（必须，约 4 周）
7. 四档模式（纯参数化）+ 抢占/交还 + 人类动作事件化
8. `CommandGuard`（在 submit 前拦截，规则 + 模式判定）
9. `SessionStore`：append-only JSONL（id/parentId）+ `--resume`
10. 埋点：所有 floor 变更 / 干预 / 交接事件落盘（实验数据源）

### P2 支撑能力（做，但最小，约 4 周）
11. MCP client（stdio）
12. Skill（SKILL.md 两级加载）
13. Subagent（隔离 PTY + 摘要回传 + 会话矩阵）
14. 上下文压缩（分层：截断 → 落盘 → 摘要，熔断）

### P3 论文与答辩（约 4 周）
15. LLM 录制/回放（答辩断网兜底 + 演示可复现）
16. 指标导出 + 3 个案例走查（**不做被试实验**，数据从事件日志自动生成）
17. 论文 + 演示视频 + 现场 demo 脚本

### 明确不做（写进论文「局限」部分，反而是加分）
插件系统 / hooks 事件总线 / LSP / plan mode / Web 或桌面端 / ACP 集成 / 云端或远程 agent / 企业级 RBAC / macOS 打磨 / 多 provider 的鉴权花活。

---

## 6. 16 周里程碑

| 周 | 交付 | 可验收性 |
|---|---|---|
| 1–2 | 30 行 loop + 单 `bash` 工具跑通 | 「让 agent 在终端里 `echo` 并读到结果」 |
| 3–4 | 共享 PTY + 人可同时输入 + 屏幕 diff | 「人机同时在线，各自敲的字互相可见」 |
| 5–6 | CLI 接管（`Ctrl+T` / `Ctrl+]`）+ 中断 | 「人一键接管，agent 停下来并知道被接管」 |
| 7–8 | 四档模式 + 事件埋点 + 数据导出 | **M1：可完整演示，指标能出图** |
| 9–10 | MCP + Skill | 「接入一个真实 MCP server，skill 里调用它」 |
| 11 | Subagent + 会话矩阵 | 「两个 subagent 各跑一个终端，人同时看」 |
| 12 | 压缩 + 错误处理 + 稳定性 | 长任务不炸、失败可恢复 |
| 13–14 | 案例走查 + 指标出图 + 稳定性打磨 | 三个剧本连续三次不翻车（缓冲周） |
| 15–16 | 论文 + 演示视频 + 答辩演练 | 可现场 demo（含回放兜底） |

**M1 在 W8 达成**是这条计划的关键假设：如果 W8 还演示不出来，说明架构错了，要立刻砍 P2 保 M1。

> **实际进度（2026-11-03）**：M1 / M2 / M3 已完成并验收（tag `m1-accepted` / `m2-accepted` / `m3-accepted`，
> 单测 256）；M4 未开工。实际 M3 是**最小版**：压缩为确定性截断（不调模型）、subagent 单层串行（**没有**「会话矩阵」）、
> 回放只替换模型（工具仍真执行）。任务与验收见 `docs/handoff/10-roadmap.md`、`docs/testing/24-m3-test-plan.md`。

---

## 7. 风险与对策

| 风险 | 概率 | 影响 | 对策 |
|---|---|---|---|
| 工作量爆炸 | 高 | 极高 | 代码量红线 8k 行；W8 是硬 checkpoint，砍 P2 保 M1 |
| 被评委判「复刻」 | 中 | 高 | §2 的三机制 + §4.5 对照表 + §2.4 实验数据，三位一体 |
| ConPTY 在 TUI 场景下闪烁/错位 | 中 | 中 | 用 xterm-headless 做屏幕模型，自己渲染，不做「嵌套真终端」；预留降级到「命令块视图」的开关 |
| 现场演示翻车（网络/模型/额度） | 高 | 高 | **LLM 录制回放**：预录 3 条演示轨迹，断网也能演 |
| 验收标准模糊 → 一路加功能做不完 | 中 | 高 | 三个剧本写死为验收标准；剧本不过就不加功能 |
| 模型行为不可复现 | 高 | 中 | 固定 model/temperature，录制回放做对照 |

---

## 8. 三分钟答辩演示脚本（提前写死，倒推功能）

1. **0:00 委托模式**：说「跑一遍测试并修掉失败」，agent 在终端里跑，人只旁观 → 一条失败。
2. **0:30 人类抢占**：人直接在那个终端里改了一行测试命令，回车。Agent 立刻收到事件：「人类接管了，改了 X，屏幕现在是 Y」，并基于此继续 → 修好了。
3. **1:20 切到提案模式**：agent 想 `rm -rf`，命令**出现在终端里但没执行**，人把它改成 `rm -rf ./build`，回车，放行。
4. **2:10 subagent**：把「查这个报错的历史 issue」派给一个 subagent，它有自己的终端；人同时看两个屏幕。
5. **2:40 收尾**：投屏一张图 —— 四档模式 × 三个指标的对比（干预次数 / 恢复时间 / 交接 token）。

> 这条脚本反推出的功能集，正好等于 P0+P1+（MCP/skill 只在 2:10 露一面）。**先写脚本，再写代码。**

---

## 9. 需要你拍板的 6 件事

1. **主平台**：Windows 优先（我已验证 node-pty 可用）还是 WSL/Ubuntu 优先？影响 PTY 边界处理与答辩机环境。
2. **UI 形态**：纯 TUI（Ink）／ TUI + 只读 Web 观察面板 ／ Web 优先？TUI 更有「终端协作」的味道，Web 更好演示。
3. **实验做不做**：不做实验 → 创新性只能靠论证，风险高；做小规模被试内实验（8 人）→ 多 2 周，但答辩硬度完全不一样。
4. **三项基础设施取舍**：全做（最小）／ 只做 MCP + Subagent（放弃 skill）／ 只做 Skill + Subagent？
5. **模型来源**：学校是否有 API 额度？还是接 DeepSeek/本地 Ollama？影响录制回放的设计。
6. **你和 ChatGPT 那篇讨论的结论**：链接我这边打不开（需要登录/JS 渲染），**麻烦你贴一下关键结论或截图**——里面如果已经提到「共享终端」，我需要知道边界在哪，避免和你自己的前期工作撞车。

---

## 附：我下一步会做的事（等你确认后）

1. 按 §4.2 的接口写 `core/terminal` 的骨架 + 单测（喂字节流断言屏幕），**先证明可行再谈其它**；
2. 写 `docs/01-架构决策记录.md`（ADR），把四档模式的状态机画出来；
3. 建 `docs/02-实验设计.md`，定义任务集与埋点 schema。

---

*参考：*
- [pi](https://github.com/earendil-works/pi) · [opencode](https://github.com/anomalyco/opencode) · [claw-code](https://github.com/ultraworkers/claw-code) · [claude-code-best](https://github.com/claude-code-best/claude-code) · [claude-code-book](https://github.com/lintsinghua/claude-code-book)
- [VS Code 1.106 release notes](https://code.visualstudio.com/updates/v1_106#_view-terminal-output-inside-chat)
- [learn.shareai.run（最小 harness 教程）](https://learn.shareai.run/zh/) · [lintsinghua.github.io（harness 概念）](https://lintsinghua.github.io/)
