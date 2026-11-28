# M1 之前的完整上下文（还原版）

> **历史快照（M1 之前的设计上下文，2026-10-30）**：本文是当时的还原记录，保留原话、决策与计划，
> 不随代码更新（个别「当时未实现/计划引入」的说法以当时为准）。
> 当前状态见 [`29-m4-handoff.md`](29-m4-handoff.md) 与 [`AGENTS.md §2`](../../AGENTS.md)。
>
> **为什么有这份文件**：2026-11-03 的上下文压缩把「M1 之前」和「M1 之后」一起压成了一页，
> 而 M1 之前那段（2026-10-30 11:21–14:55）恰恰是全部设计决策的来源——选题定位、分层取舍、
> 工具面、API 格式、终端模型、环境变量模型、协作约定，全部在那 3.5 小时里定下。
> 本文件把它按原样还原，**此后只压缩 M1-T1 及之后的部分**。
>
> 来源：DSH session `session-02df8508-ca20-4aaa-946e-82c5aeeea474` 的 `session.v4.jsonl.zstd`，
> 提取 seq 1–1698（即 T1 开工之前），本地时间 UTC+8。密钥已全部剔除，不在此文件内。
>
> 逐字对话原稿（111 KB）曾留在本机 `.harness/context/pre-m1-transcript.md`，**不进仓库**——它是原始对话，
> 体量大且含大量过程性内容；**本文件是它的提炼版，随仓库走**，用于「换上下文/换机器后仍能解释设计依据」。
>
> **2026-11-28 复核**：`1a8dcac`（2026-11-04）已删除仓库根 `.harness/context/`；本文提到的 DSH 会话
> `02df8508-…` 也不在当前会话目录里。**本文因此是唯一留存的提炼版**；不要再按 §7 的旧路径找原稿。

---

## 1. 起点：用户的第一条消息（seq 16，11:21，原文）

> 这个文件夹作为我的毕业设计项目。我希望做一个 Agent Harness Demo，这个 Demo 要做到对 Harness
> 的最小实现，类似于 pi。
> 与 pi 不同的是，没有各种复杂的插件接口，但要自己实现 skill，mcp client，子智能体。
> 创新点为智能体与人的协作终端。
>
> 以下是我搜集到的一些资料
> - chatgpt.com/share/6ae4049f…（我与 ChatGPT 关于交互终端的探讨）
> - code.visualstudio.com/updates/v1_106#_view-terminal-output-inside-chat-experimental
> - github.com/earendil-works/pi
> - lintsinghua.github.io（harness 概念介绍）
> - learn.shareai.run/zh/（以 Claude Code 为例的最小 harness 教程）
> - claude-code-best/claude-code、lintsinghua/claude-code-book、ultraworkers/claw-code、anomalyco/opencode
>
> 接下来我们一起探讨毕业设计合理性，技术架构与实现范围

**两个 subagent 同期调研**（seq 131 / 147，全部为原文抓取）：
- **pi**：README 自述「minimal, extensible agent harness」，**无内置权限系统**；monorepo 7 包
  （pi-ai / pi-agent-core / pi-coding-agent / pi-tui / pi-durable / chord / pi-telemetry）；
  `agentLoop()` 异步生成器；`AgentTool{name,label,description,parameters,execute,executionMode}`；
  session 是 JSONL 树（id/parentId），压缩阈值 `contextTokens > contextWindow − 16384`。
- **opencode**：本地 HTTP server + SDK，TUI 只是客户端之一；权限按工具名键控 allow/ask/deny，
  **最后匹配的规则胜出**；`doom_loop`（同调用重复 3 次）默认 ask。
- **claw-code**：CC 的 Rust 移植；`PermissionEnforcer` 分 `check()` / `check_file_write()` / `check_bash()`。
- **learn.shareai.run**：20 节渐进课程，核心断言「一个 loop + bash 就是一个 agent」；
  压缩四层顺序固定（snip → micro → budget → LLM 摘要）+ 熔断 3 次。
- **VS Code 1.106**：`chat.tools.terminal.outputLocation`、Show Terminal / Show Output、
  「Attach terminal commands to chat」——**数据源是 shell integration 事件，不是抓 PTY 屏幕**；
  审批改用 tree-sitter 解析子命令。

---

## 2. 时间线

### 11:25 · 第一次定位（A seq 189）—— 这条轨决定了整个课题

判断：**「最小 harness + skill + MCP + subagent」= 四项集成工作，没有一项是贡献**。
答辩最致命的一句是「这不就是 tmux 里跑 claude 吗」。所以创新点必须改写成可验证命题：

> **把终端从「Agent 独占的 I/O 管道」变成「人和 Agent 共同持有的工作空间」**，
> 给出操作权协商（floor control）与四档协作模式，用数据说明哪一档最省人的认知成本。

落三件事：**共享 PTY**（一个真 shell 双端 attach）、**操作权协商**（持有者+租约+可抢占）、
**人类动作事件化**（人按的每个键、每次接管都变成结构化事件回流给模型）。
第三条是现有工具都没有的，也是最好的可测点。

同一条里定下的三个"现在必须定"的判断：
1. **四档模式不是四个功能，是同一个 floor 状态机的五组参数**（`agentMayWrite`、`requireHumanSubmit`、
   `preemptible`、`leaseMs`、`humanEventsToContext`）——实现量小，论文里能画状态机。
2. **`send` 与 `submit` 分开** —— 分开之后「提案模式」= 允许 send 禁止 submit；「危险命令拦截」=
   在 submit 前插一刀，**因为写入路径在你手里，可以在按 Enter 之前拦住并让人直接改那一行**。
   别做成工具调用级审批（CC/opencode 已做透）。
3. **能力面用统一 `Capability` 抽象串起来**（tool / skill / mcp_tool / subagent 同接口），
   否则就是三个 demo 拼盘。三项各做最小：Skill ~250 行、MCP client ~450 行、Subagent ~400 行。

架构一句话：**UI 和 Agent 都不许直接碰 PTY，中间隔一层 Broker**
（`PtySession` + `ScreenModel` + `FloorControl` + `EventLog` + `CommandGuard`）。
已实测：`node-pty@1.1.0` 自带 win32-x64 预编译（17 秒装完，不需要 VS Build Tools）、
ConPTY 真跑、`@xterm/headless` 正确还原行/光标/颜色。已发现两坑：npm 11 拦 install scripts、
`AttachConsole failed` 退出噪音。

范围红线：产品代码 ≤ 8k 行、**W8 硬 checkpoint**、明确不做（插件/hooks 总线/LSP/plan mode/
Web·桌面端/ACP/云端/RBAC）、埋点要在 P1 就写、答辩脚本先写死 + LLM 录制回放。

### 11:29–11:31 · 用户三条修正（seq 197 / A 283）

1. ChatGPT 链接：**抓不到**（TLS 层就断），不是权限问题。给出三种交付方式（截图/文本/PDF）。
2. **VS Code 后续版本里 chat 的终端已可交互** —— 原结论作废。差异化下移到：
   > 「人现在能进那个终端了，但**Agent 不知道人进来过**。」
   缺的四样：留痕 / 归属 / 中间档（命令落在输入行、人改完再回车）/ 可回放。
   意外收获：VS Code 1.116 前后两次尝试「终端是否在等输入」检测，changelog 写
   「The LLM-based prompt-for-input detection is removed」——先试大模型又退回启发式，
   说明 `isWaitingForInput` 是必需品且有大厂踩坑记录可引用。
3. **「本科生这样足够了」** → 方案降档：不做 8 人×4 模式受控实验，改为「录制回放 + 指标自动导出 +
   3 个案例走查」；验收标准改为「三个剧本连续三次不翻车」；W13–14 改为缓冲周。
   但**唯一不砍「共享终端 + 接管 + 事件回流」**（约 2 周，评委唯一能一眼看出不同的地方）。

### 11:52–11:55 · 读完 2798 行原讨论稿（seq 291 / A 442）

- **坏消息**：`pi-interactive-shell` 0.18.0 是真的（52 个版本），README 自述
  「take over anytime」，真 PTY，支持 vim/htop/psql/ssh/git rebase -i。
  → 原稿里「只有 VS Code 能做到」已过期。
- **好消息**：它四种模式（Interactive / Hands-free / Dispatch / Monitor）全是
  「agent 如何监督子进程」的调度轴，没有一条是「人和 agent 如何共享控制权」。
  人机关系单向，人「type anything to gain control」是无协商抢占，agent 靠轮询。
- 三块空白（后来成为论文的判据表）：

  | 编号 | 空白 | 判据 |
  |---|---|---|
  | G1 | 对等性 | 显式所有权 / 租约 / 交还协议，而不是「谁先敲算谁的」 |
  | G2 | 语义回流 | 人改了什么、何时接管、基于什么屏幕状态 → 结构化事件进下一轮上下文 |
  | G3 | 提交前编辑 | 「命令已落在输入行、人改完再回车」这一档；现有全是批准/拒绝二元 |

- **L0–L4 分级表**（本次讨论最有用的产出，答辩直接投）：

  | 级别 | 名称 | 判定 | 代表 |
  |---|---|---|---|
  | L0 | 文本转述 | 只有自然语言总结 | 通用聊天 agent |
  | L1 | 命令回显 | command + 输出 + exit code | Claude Code、Codex CLI |
  | L2 | 终端镜像 | 真实 PTY 渲染给人 | VS Code、pi-persistent-term |
  | L3 | 可接管 | 人能注入 stdin / Ctrl-C | pi-interactive-shell、VS Code |
  | **L4** | **可协商协作** | **G1+G2+G3 全部满足** | 目前无完整实现 |

- 定位三句话：①动机 = process transparency 而非结果正确（用户原话，比「协作终端」更准）；
  ②空白 = 可观察可接管已有人做（L3），协作语义（G1/G2/G3）没人做；
  ③贡献 = 在自研最小 harness 里把该能力做成 **core primitive 而非插件**
  （同一 PTY 被人类客户端与工具执行器同时 attach、权限层统一、控制权协议对 subagent 同样生效）。
  → 回答「这是不是抄 pi 插件」：**它做在插件层，我做在 harness 核心里**。
- 两个提醒：知乎那题先别发（立论已部分过期，且等于把方案和盘托出）；
  **pi-interactive-shell 必须精读源码**，为了在论文里精确写出「它在 L3 停住的三个技术原因」。

### 12:03–12:04 · 定调（seq 450 / A 469）

用户原话：

> pi-interactive-shell，已经有人做出来了并不重要，我并不要求成为所谓第一个。作为本科生的毕业设计，
> 在创新型的要求上并不重要，我要做的是自己的 harness 和创新点实现，做一个工程，功能相同并不影响，
> 不追求所谓前无古人。

→ 语言选 **TypeScript**，唯一理由是「唯一在你机器上实测过关键路径的栈」（Python 3.14 上
Textual+pywinpty 轮子没保证；**毕设最怕的不是难，是中途换地基**）。
架构铁律：Agent 和 UI 都不许直接碰 PTY，读写过 Broker，UI 操作过 `dispatch(action)` 并产出带 `seq` 的 Event。
范围 6,400 行产品 + 1,500 行测试（逐文件预算，超预算 30% 回头看设计）。
编码计划把最危险的放最前：**W3–W5 先做终端原语（PTY + 屏幕模型 + prompt 检测），不先做 UI**。
P0 骨架 / P1 终端原语 / P2 共享协作(→M1) / P3 MCP+Skill / P4 Subagent+resume+压缩 /
P5 录制回放+三剧本 / P6 论文。硬规则：**W8 末 M1 不达标 → 立刻砍 P3/P4 保 P2**。
两个必做项：fixture 录制法（让终端测试可离线可重复）、LLM 录制回放（答辩兜底）。
前 3 天心理节点：D3 晚上要有一个能证明整套方案可行的小程序。

### 12:09–12:11 · 终端分层（seq 477 / A 535）——doc 03 的来源

用户问：「终端 + PTY + Shell」三层里我们做哪层？有没有可复用的？
答：VS Code 不是 3 层是 **5 层 + 1 旁路**：

| # | 层 | VS Code | 我们 |
|---|---|---|---|
| 1 | Shell | bash/zsh/pwsh | 复用 OS |
| 2 | PTY | node-pty → ConPTY，跑在独立 ptyHost 进程 | 复用 node-pty |
| 3 | 终端核心（VT 解析/缓冲/光标/alt-screen） | xterm.js core | 复用 `@xterm/headless` |
| 4 | **终端服务/会话编排** | TerminalInstance / TerminalProcess / 命令检测 | **自己写 ← 创新层在这** |
| 5 | 渲染 | xterm.js DOM/WebGL | 只把 buffer 变文本行 |
| — | shell integration 脚本 | `shellIntegration-*.ps1/sh` | **复用（MIT）** |

**答案：我们做第 4 层。** 第 3 层是二十年坑场（宽字符/emoji/alt-screen/bracketed paste/CSI），
重写必翻车；第 4 层是语义层（谁在执行什么、做到哪、人怎么插进来），没有任何成熟实现。

最重要的发现：**「命令什么时候结束」不用猜**——VS Code 靠注入 shell 的 OSC 序列：

| 序列 | 含义 |
|---|---|
| `OSC 633;A` | 提示符开始 |
| `OSC 633;B` | 提示符结束 → 等你输入 |
| `OSC 633;C` | 命令即将执行 |
| `OSC 633;D [;exitcode]` | 执行结束，**带退出码** |
| `OSC 633;E ;<commandline>` | 明确告知完整命令行（不用从屏幕扒） |
| `OSC 633;P;Cwd=<path>` | 当前工作目录 |

同时兼容 FinalTerm OSC 133 与 iTerm2 OSC 1337；`code --locate-shell-integration-path pwsh`
可直接定位脚本（本机 shellIntegration.ps1 28KB，MIT）。
**但必须分两级**：OSC 只描述 shell 在干什么；命令运行时 stdin 归子进程（vim/ssh/psql/git rebase -i），
它们不发 OSC，所以进程级「等输入」仍需启发式（静默 + 光标 + 末行模式如 `[y/N]`/`Password:`）。
顺带一个架构优势：官方文档承认 ConPTY 会让 SI 序列在 buffer 里**位置错乱**，VS Code 因此要加启发式修正；
而我们在**字节流上解析**，只依赖事件顺序、不依赖 buffer 位置，天然免疫。
平台事实：`cmd.exe` 不在 SI 支持列表（只支持 Git Bash 和 pwsh），本机已装 pwsh 7.6.9，
默认 shell 用 pwsh，cmd.exe 作启发式兜底（正好是论文的「降级策略」素材）。

### 12:13–12:14 · 去掉 TUI，只做 CLI（seq 543 / A 586）——doc 04 的来源

依赖从 8 → 5（去掉 ink/react/addon-serialize），UI 代码 1,140 → 630 行，P2 从 3 周压到 1.5 周。
两条输入模式：**chat**（敲的行解析成命令或发给 agent）与 **passthrough**（每个字节原样转发给 PTY，
方向键/Ctrl+C/vim 都行），`Ctrl+T` 进、`Ctrl+]` 出，进出各打一行提示、各记一条事件。
→ 「TUI 里点终端再点回来」的 CLI 等价物，而且更诚实（显式表达现在控制权归谁）。
命令表手写解析不引依赖：`/run /take /send /key /screen /mode /abort /quit /help`。
**一个意外好处让课题论证更严谨**：

> 一个 TTY 只有一个 stdin。

所以在 CLI 里控制权不再是 UI 装饰问题，而是**进程 I/O 的调度问题**——人机物理上不可能同时写同一个
stdin，必须排队。floor control 从「可选的好设计」变成「不做就不对」。论文可直接用这句：
> 图形终端中控制权冲突可被 UI 掩盖；在线式 CLI 中该问题退化为对单一 stdin 的分时复用，
> 使控制权协议成为可观测、可验证的系统性质。

另外提案模式在 CLI 里更好实现：`readline.question({ default })` 用户按左右键就能改那行，
TUI 还得自己写行编辑器——G3「提交前可编辑」**不到 40 行**。
两个要盯的实现细节：readline 会吞 Ctrl+C（必须挂 SIGINT 或 keypress 拦截）；降级路径模式行显示 `prompt=heuristic`。

### 12:15–12:16 · 分成两部分（seq 594 / A 626）——doc 05 的来源

边界原则：**终端部分提供「机制」，Harness 部分提供「策略」**。
判据：「删掉 LLM 之后这行代码还成立吗？成立 → Part 2；删掉 PTY 之后还成立吗？成立 → Part 1；
都不成立 → 胶水，放 `src/cli`」。
契约最关键处：`BeforeSubmit` 钩子（终端只提供切口，是否拦截/怎么拦/要不要弹给人编辑全在 harness）；
floor 只实现机制（持有者/租约/抢占/交还），四档模式映射到参数是策略（`harness/policy.ts`）。
验收边界的方法：**4 个工具的适配器每个不应超过 30 行**（`term.send`=`session.write`、
`term.submit`=`session.submit` 走钩子、`term.read`、`term.snapshot`）——超过就说明逻辑漏到了错误的层。
「真的分成两部分」的唯一标准：**每一半能单独跑**（`npm run term` 不要 key；`npm run dev --fake-provider` 不要真实模型）。
**W4 就必须能跑 `npm run term`**，这个 checkpoint 比 W8 的 M1 更关键：**如果 W4 终端跑不通，后面 12 周都是空谈**。
防假分家：W1 就写 `test/arch.test.ts`（terminal 不许 import harness；harness 不许 import node-pty/xterm；
`terminal/index.ts` 是唯一导出面）——答辩投这条测试比说「我做了分层」有说服力。
论文结构直接按两部分切章（3 总体设计 / 4 Harness / 5 交互终端 / 6 两者集成）。
工作量比例：Part 2 1,650 行 29%、Part 1 3,400 行 60%、胶水 600 行 11%。

### 12:20–12:21 · 工具面收敛到 4 个（seq 634 / A 668）——doc 06 的来源

用户原话：

> Pi 默认提供四个核心工具：read、write、edit 和 bash。我想咱们实现的 harness 的工具也尽量少并且简单，
> 只提供基本的工具。有一句话我想很重要，**相信模型本身的能力，不要过度设计**。

→ 直接推翻此前 9 个工具的设计。翻译成三条可执行规则：① **shell 能做的事不做成工具**（glob/grep/ls
是用工具补模型能力，方向反了）；② **模型能靠读文件解决的不做成工具**（Skill 不需要 `skill.load`，
系统提示里放路径，模型自己 read）；③ **工具之间能组合，不强求特化**。
`bash` 同名不同基底：

| | pi / CC | 我们 |
|---|---|---|
| 执行基底 | 每次 spawn 新子进程 | **写入持续存在、人与共享的 PTY** |
| cwd/env | 每次独立，要 `cd x && ...` | **跨调用保持** |
| 人能否看见 | 不能 | **能，就是他面前的终端** |
| 人能否介入 | 不能 | **能，接管 stdin** |

两个本以为要加工具的难题都不用加：
- **交互式程序**：同一个 `bash` 再次调用就是「继续往那个还在运行的进程里敲一行」（密码、`[y/N]`、psql 行式交互全自然覆盖；全屏 TUI 交给人 `/take`）。
- **长输出被屏幕覆盖**：本次 bash 完整输出落 `.harness/logs/<seq>.log`，返回值给 `output_log` 路径 + 尾部 200 行，模型用 `read` 翻——**零新工具**。
Skill 不是工具：系统提示里只放目录（名字+一句话+路径），模型自己 read，两级加载用 0 个新工具。
诚实的能力损失（写进局限）：不能发控制键/不能操作全屏 TUI/stdout·stderr 合流/无结构化 glob·grep。
**方法论收益**：工具面与 pi 完全一致 → 「模型能看到什么」完全相同，唯一变量是 `bash` 的执行基底，
同任务同描述同模型下任何行为差异都可归因到「共享 PTY vs 独立子进程」。答辩说「控制变量」比「功能丰富」值钱。

### 12:26–12:29 · API 与语言定稿（seq 676/712 / A 704）——doc 07 的来源

**Anthropic Messages**（`/anthropic/v1/messages`），理由只有一条但很关键：

> **Responses API 的世界观是「服务端管会话」，Messages 的世界观是「客户端管会话」。
> 而你的毕设，做的正是那个客户端会话管理器。**

用 Responses 的风险是不知不觉把会话交给服务端——一旦如此，`session`/`压缩`/`回放` 三块全部失去意义，
而那正是核心工作量。用 Messages 是顺着做，用 Responses 是逆着做；而且 `messages` 数组就是上下文，
论文里压缩前后可原样画出来。
前置条件：必须先验证 `tool_use`（有些网关只转文本不转工具）→ 写了零依赖探针 `probe/api-probe.mjs`
测四件事：非流式连通 / 流式+首字延迟 / **模型能触发 tool_use** / tool_result 回填后能继续。
决策树：四项全通→Messages；缺 tool_use→试 /v1/responses；两者都缺→OpenAI Chat Completions 兼容；全不通→换网关。
不用官方 SDK：手写 fetch + SSE（约 300 行），理由：网关路径非标准、录制回放要原始事件、少一个依赖、
出错看得懂。**退路写在文档里：SSE + tool_use 增量拼接若 2 天没跑通，立刻换官方 SDK，不恋战。**
`ProviderEvent` 是唯一归一化层（text/tool_use/usage/stop），录制回放包在这一层 → 换 API 格式不会让已录数据失效。
依赖减到 4 个运行时：node-pty、@xterm/headless、zod、@modelcontextprotocol/sdk。
（后按 `AGENTS §5.7` 收紧：**zod 与 MCP SDK 均不引入**，MCP client 手写——以当前 `AGENTS.md` 为准。）
用户答复「国产大模型都正常支持工具调用，提供原生 Anthropic Messages 格式」→ 直接开工。

### 12:37 · 第一波交付（A 974）+ 12:41 密钥与端到端（A 1194）

交付：`terminal/pty.ts`（唯一允许创建 PTY 的地方）、`screen.ts`、`osc.ts`（633/133/1337，支持跨 chunk 切断）、
`state.ts`（两级等输入）、`session.ts`（write/submit/read/snapshot）、39 个单测、`scripts/term-demo.ts`、
`probe/api-probe.mjs`、README。commit `7f323cb`。
**OSC 633 真的跑通**：`detectedBy=osc`、`exit=0`、不注入时同一套代码降级为 `detectedBy=heuristic`。
→ 原本 P1 是全项目风险峰值，现在变成常规工作。
三个真坑（论文「实现细节」素材）：① `@xterm/headless` 只有 CJS 构建，ESM 具名导入直接抛错（用 `createRequire`）；
② xterm 的 `write()` 是异步的，写完立刻读屏幕读到空（加 `drain()`，第一版 9 个屏幕测试全挂在这）；
③ 「安静」判定必须以本次 read 的**开始时间**为基准（否则命令还没输出就因旧 idle 立刻返回，表现是「什么都没跑就返回」）。
密钥处理（`e08ecbb`）：三层防护——`.gitignore` 忽略、实际验证（`git ls-files`/`check-ignore`/`git log -S`）、
**自动化回归 `test/security/no-secrets.test.ts` 4 条**（.env 必须被忽略/不被跟踪/已跟踪文件里不能出现 key 形态/
.env.example 只能有占位符）；`describeConfig()` 只显示后 4 位。
probe 4/4 通过 → `provider/anthropic.ts` + `loop.ts` + `tools.ts` 端到端跑通（`8c7336f`），
`▸ bash git status` 拿到 OSC 给的真实 `exit_code=0` 与 `cwd`。
顺带修 bug：`OSC 633;P;Cwd` 的值也做了 `\xAB` 转义（Windows 路径被解析成 `E:\x5cwork`）；
发现行为：**pwsh 的 SI 只上报 0/1，不是原生精确退出码**（`cmd /c exit 7` 报 1）→ 写进 README 已知限制。

### 13:20–13:21 · AGENTS.md（seq 1202 / A 1261，commit 153e236）

用户：「编写 AGENTS.md，让任何智能体能够无缝接手这个项目」。
16 节，关键五节：§2 当前状态表（每模块 ✅/⚠️/⬜ + 最后验证基线 commit）、§5 架构不变量（8 条硬规则）、
§10 已知陷阱（10 个真踩过的坑，写「现象 + 已怎么处理」而不是「注意 X」）、§12 下一步任务（带文件路径与验收）、
§13 决策记录（**不要重新论证这些**）。
三个刻意设计：开头就是「三条命令验证环境」；陷阱写现象+现状；结尾「如果你只有 10 分钟」点名
**两个最容易被破坏也最值钱的设计：`write/submit` 的分离、`terminal` 层不依赖 LLM**。
顺手修正：初稿说依赖含 zod/MCP SDK，但其实还没装 → 改成「当前已装 / 按计划在 MCP 阶段引入」。

### 13:42–13:44 · 终端模型四问（seq 1269 / A 1344）——doc 08 的来源，工具面 4→5

用户原话（四个问题 + 一句关键要求）：

> 如果 Agent 和终端在一个窗口，如何区分对话和终端显示？如何从对话切换到终端？对话内容和终端内容是否会混杂？
> 是否分成两个窗口更好？Agent 执行命令，每次是创建一个新终端还是一直使用一个？
> Agent 执行命令创建的终端是子进程还是其他形式？
> **我想终端与 agent 必须是解耦的，agent 可以自主创建，销毁终端，终端管理本身是提供给 agent 的工具。**

- **显示：模态互斥，不是一屏混排。** chat 模式只渲染三类块（对话块、命令块含退出码与耗时、事件行）；
  attach 模式（`/attach` 或 `Ctrl+T`）清屏独占、原始字节透传、按键直接给 PTY。同一时刻只有一种模态。
  真正会混杂的不是显示是**输入**：readline 与 PTY 同时读 stdin 会乱 → 键盘必须经 `InputRouter` 单点串行化。
  硬性规则：**对话流里永不出现原始 ANSI**（所有进对话的终端内容先过 `ScreenModel` 变纯文本）。
- **默认一个 + 按需新建**：永远一个会被 dev server 占死、两任务互相污染 cwd/env；每次新建丢 cwd/env
  （这正是 pi 的痛点，社区才去写 pi-persistent-term）。`bash({command})` 默认会话 /
  `{terminal:'new'}` / `{terminal:'t_build'}`。
- **终端不是子进程**，要拆三层：PTY 是一对内核设备/句柄（**不是进程，是通道**）；shell 才是子进程；
  对外暴露的是**会话对象**（持有 PTY master + 屏幕模型 + 状态机），不是 pid 或 fd——这是解耦的前提。
  VS Code 把 PTY 放独立 ptyHost（崩溃隔离 + 多窗口共享），现在不做（收益用不上，成本是整套 IPC），
  接口上留口子（写进论文「简化」一节）。
- **窗口：单窗口为主，attach 客户端做第二窗口**（两者是同一个 TerminalManager 的两个视图），
  attach 实现要点：本地 socket / 先发屏幕快照（纯文本+光标）/ 再发增量原始字节 / 按键回传并记 `human_input` 事件。留 P5。
- **解耦落到代码三条**：`ToolContext.term: TerminalSession` → `terminals: TerminalManager`；
  判据 ①terminal 层不认识 agent/message/token ②agent 拿不到 PTY 句柄和 pid，只能拿到 Manager
  ③终端可以比一个 agent 回合活得更久，只由 kill/killAll/进程退出回收。
- **工具面 4 → 5**（与「只给 4 个」冲突，用户当场接受了 5）：`bash` 只管**执行**（加 `terminal` 参数），
  新增 `terminal` 只管**生命周期**（create/list/read/keys/kill）。理由：执行与生命周期是两件事，
  硬塞进 bash 参数会变成 `{command?, action?}` 的模糊形状，模型很容易传错。
  退路（`bash({terminal:id, command:'\u0003'})`）能跑但「销毁终端」没有语义——不推荐。
  这是破坏性改动但只有 4 个调用点，越早越便宜；因此插了「任务 0：`terminal/manager.ts`」在事件流之前。

### 13:50–13:54 · 人机不对称 → 默认值反转（seq 1352 / A 1570）

用户原话：

> 在大多数情况下，agent 是终端的主要使用者（大量执行各种命令），因此，用户对于终端的使用是轻度的，
> 查看，输入执行命令，使用 Ctrl+C 这些。

→ 三个默认值反转：控制权默认在 **AGENT**（人的介入是「干预」，必须足够便宜）；人的动作集合收敛成
**三个动词：看 / 敲一条 / Ctrl+C**；终端定位从「人的工作台」变成「**Agent 的工作台**」。
推论：CLI 不需要 tmux 那套分屏/多窗口管理；`/attach` 客户端确实该放 P5（不是必需项）。
任务 0 完成（`0ac436b`）：`terminal/manager.ts` 新增（create/list/get/kill/killAll、命名、default() 懒创建、
created/closed 事件、退出自动摘除）；`session.ts` 加 name/createdAt/info() + **优雅关闭**（先让 shell 自己 `exit`，
只在 prompt 空闲时注入，2 秒没退出才兜底 kill → 消除 `AttachConsole failed` 噪音，代价关闭变 ~1.1s、测试 6s→14s）；
`tools.ts` 的 `term` → `terminals` + bash 加 terminal 参数 + 新 terminal 工具；`loop.ts` 系统提示重写
（终端是资源、人是轻度使用者、长驻进程用 `keys ctrl+c` 而不是 kill 终端）。**68 passed**。
同轮还做了「对 docs 文档进行归纳总结」→ `docs/INDEX.md`（一页看懂 + 文档地图谁说了算 + **漂移登记表** + 变更史）。

### 14:17–14:17 · 环境变量模型（seq 1578 / A 1581，纯讨论不动代码）——doc 11 的来源

用户问：用终端资源池，新终端的 env 怎么保证？从默认终端 fork 继承是否可行？
答：**fork 有三种含义只有一种成立**——进程级 fork ❌（Windows 没有 fork，Node 也无法 fork 交互式 shell，
ConPTY 每次都是全新进程）；快照继承 ⚠️（可行但有 4 个硬问题）；**模板继承 ✅ 推荐**。
关键认知：shell 的 env 是**会变的**（export/activate/nvm use/cd），把默认终端当父进程等于把它当成持续演进的
真相源，但它在逻辑上只是「第一个消费者」。
四个硬问题：拿不到全貌（alias/function/venv 语义）、序列化不可靠（多行/非 ASCII/二进制）、
**会污染屏幕或上下文**（在共享 PTY 里执行 `env`，输出要么刷屏要么进工具结果——**密钥就进模型上下文了**）、
语义歧义（PATH 继承后 `which node` 指哪来的？隐式继承会把「环境从哪来」永久丢失）。
→ **默认不继承运行时 env；需要时做一次显式、可审计的同步。**
四层模型：**L0 process**（启动时快照，运行期不变）/ **L1 profile**（`.harness/env.json`，改文件后重载）/
**L2 terminal override**（`terminal create --env K=V`）/ **L3 session runtime**（会话内 export，**不回写 L0/L1/L2**）；
合并 `L0 ← L1 ← L2`，L3 永远只属于那个会话。→ 把「可复现」与「不可复现」分开。
新终端：`env = {...L0, ...L1, ...L2}`，**cwd 从默认终端继承**（来自 OSC 633;P;Cwd，已有可靠数据；
agent 的绝大多数「环境不对」其实是「目录不对」）。创建时回报 **`env_fingerprint`**（PATH 的 hash + 关键变量是否存在，
不回显值）——几乎零成本，调试时能救命。
若确实要从默认终端同步一次：**走侧信道不走屏幕**（在源终端执行命令把 env 序列化到临时文件 → 我们读文件 →
黑名单过滤密钥 → 存进模板 → 删临时文件），且**只作为显式动作**，不设成新建时自动做。
venv/conda/nvm 这类：**重放 setup，不要拷贝 env**（`terminal create --setup "source .venv/bin/activate"`），
与 CI 同思路。

### 14:30–14:36 · 用户的使用设想与「先评估」约定（seq 1588/1598 / A 1591/1646）

用户设想：Windows 下右键「在终端打开」→ 输入 `agent` → 就在这个窗口用，不弹新窗口；建新终端才开新窗口；
「没有重新写一个终端吧（毕竟 Windows Terminal 已经成熟）」。
答：**一半是一半不是**——宿主终端窗口（完全复用，没重写）/ 我们的 agent 进程（自己写约 600 行）/
受管的 PTY 会话（自己管，课题核心）。✅ 不弹新窗口、✅ 没重写终端仿真器、⚠️ 「新终端=新窗口」目前不是
（现在是新 PTY 会话、同窗口模态切换）、❌ **不是「用你当前那个 shell」**。
按下回车后的六步（关键第 6 步：`Ctrl+T` 时切 raw 模式把 PTY 原始字节直写 stdout，
**宿主终端替我们渲染**——颜色、vim、进度条全对，这正是 tmux/ssh 的做法，也是「不重写终端」的关键）。
必须纠正的直觉：你敲 `agent` 之后那个 shell 的唯一动作是 `waitpid(agent)`，它把终端控制权交给了我们；
若想「在同一个 shell 里跑命令」，输出会和对话行互相踩——这就是「混杂」的根源。
`/popout` 三种做法（O1 单窗口现状 / O2 每终端开真窗口 1.5–2 周 / O3 默认单窗口 + `/popout`）推荐 O3，
但**窗口是「给人看」的，不是「给 agent 用」的**：agent 创建的终端默认不弹窗，只有人主动 `/popout` 才开——
否则 agent 开 3 个子任务就 3 个窗口抢焦点，违背「人是轻度使用者」。留 P5。
用户随后说「还按之前的预想走」，并给了本项目最重要的一条协作约定：

> 我对这部分的知识不够了解，因此，**当我提出对终端实现的建议时，认真审查、评估，不要直接改动代码。**

→ 落成 `AGENTS.md §17`（先评估不改代码 / 至少给两个选项 + 一句话成本再问「要不要做」/
不基于未经验证的前提写代码 / 改完说明「改了什么·验证了什么·还剩什么」）
与 `docs/09-terminal-primer.md §8` 的评估清单八问（属于渲染还是会话？需要宿主终端配合吗？
数据源是字节流/屏幕/事件？必须用 PTY 吗？平台差异怎么办？会不会破坏模态互斥与输入串行化？归哪一层？代价与替代方案？）。
同轮给了四条「影响决策的最小知识」：终端是内核设备、终端窗口才是程序；不能接管你当前那个 shell；
Ctrl+C 是行规程/conhost 产生的信号我们只转发 `0x03`；attach 是字节透传不是截屏。
外加一条最容易被忽略的：**Linux 上拿到的是进程原始输出；Windows 上拿到的是 conhost 重绘后的 VT 流**
→ 这解释了为什么要 `ScreenModel`，也解释了 Windows 下必须依赖事件顺序而非字节位置（ConPTY resize 会整屏重发）。

### 14:52–14:58 · 全部计划 → 开工 T1（seq 1654/1699 / A 1691）

`docs/10-roadmap.md`：剩余 **26 项、约 37 个工作日（≈7.5 周）**。
M0 ✅ / M1 协作内核 11d / M2 能力扩展 6d / M3 持久化与多代理 6d / M4 打磨演示 6d / M5 论文答辩 8d。
M1 十项：T1 事件流 1.5d、T1b fixture 0.5d、T2 控制权 1d、T3 门面接线 1d、T4 四档模式 1d、T5 命令拦截 1d、
T6 CLI 基础 1d、T7 主循环 1.5d、T8 接管 1.5d、T9 集成验证 1.5d。
关键路径：`T1→T3→T4→T5` 与 `T2→T3`、`T6→T7→T8` 三支汇到 T9。可并行：T1/T2（terminal）与 T6/T7（cli）。
砍功能顺序：T21 attach → T20 案例走查 → T15 压缩降级 → T16 subagent；**不砍 T1/T2/T3/T4/T8/T9 与 T17 录制回放**。
两个易漏项：T13 有文档前置（docs/08 要先补 env 一节）、M5 不是最后才做（T23 大纲建议 M1 后就写）。
用户：「补全所有文档后开工事件流」→ `8fdf841`（补 docs/11 env 模型 L0–L3、多终端命令、过期标注与索引）
→ **`55d86fe feat(terminal): 事件流 EventLog（T1）` = M1 起点**。

---

## 3. 这段对话定下来的东西（设计点 → 出处 → 现在的落点）

| 设计点 | 出处 seq | 现在落在 |
|---|---|---|
| 创新点命题（共享 PTY / 操作权协商 / 人类动作事件化） | 189 | `docs/overview/00`、`01` |
| 四档模式 = 同一 floor 状态机的五组参数 | 189 | `harness/policy.ts` |
| `send` 与 `submit` 分离（提案/拦截的唯一落点） | 189、469 | `terminal/session.ts` 的 write/submit |
| `BeforeSubmit` 钩子（机制/策略分界） | 626 | `terminal/session.ts` + `harness/policy.ts` |
| L0–L4 分级 + G1/G2/G3 判据 | 283、442 | `docs/overview/00 §1.4`、`01` |
| 做第 4 层（终端会话编排），复用 node-pty/xterm/SI 脚本 | 535 | `src/terminal/*` |
| OSC 633/133/1337 两级检测 | 535 | `terminal/osc.ts` + `state.ts` |
| CLI-only、chat/passthrough、`Ctrl+T`/`Ctrl+]` | 586 | `cli/*`、`docs/usage/04` |
| 机制 vs 策略 + 两部分能各自跑 + arch.test | 626 | `harness/policy.ts`、`test/arch.test.ts` |
| 工具面 4 个（bash 独占执行） | 668 | `harness/tools.ts` |
| 工具面 5 个（+terminal 生命周期） | 1344 | `harness/tools.ts`、`terminal/manager.ts` |
| Anthropic Messages + 手写 fetch/SSE + ProviderEvent | 704 | `harness/provider/*` |
| 密钥三层防护 + no-secrets 回归 | 1194 | `.gitignore`、`test/security/no-secrets.test.ts` |
| 模态互斥 + InputRouter 单点串行化 + 对话流无 ANSI | 1344 | `cli/input-router.ts`、`cli/print.ts` |
| 默认一个终端 + 按需新建 + 优雅关闭 | 1344、1570 | `terminal/manager.ts` |
| 人机不对称（控制权默认 agent、人的三个动词） | 1570 | `harness/loop.ts` 系统提示、`docs/INDEX §4` |
| env 四层模型（L0–L3）、cwd 继承、env_fingerprint、setup 重放 | 1581 | `docs/architecture/11-env-model.md`（T13 已实现，M2） |
| 单窗口 + 模态切换；popout 留 P5 | 1591、1646 | `docs/architecture/08`、`docs/usage/04` |
| 「提建议先评估、别直接改代码」 | 1598 | `AGENTS.md §17`、`docs/architecture/09 §8` |
| M0–M5 / T1–T26 计划与砍功能顺序 | 1691 | `docs/handoff/10-roadmap.md` |

---

## 4. 明确「不做」的清单（当时写进论文「局限」反而加分）

插件系统、hooks 事件总线、LSP、plan mode、Web/桌面端、ACP、OAuth、云端 agent、企业级 RBAC、
会话树 fork、TUI 分栏、8 人受控实验、ptyHost 独立进程、`/popout` 真窗口（默认不做）。
**不砍**：共享终端 + 接管 + 事件回流；T1/T2/T3/T4/T8/T9；T17 录制回放。

---

## 5. 当时留下、后来在 M1 被验证/修正的东西

- 「pi 的 bash 每次 spawn」与「我们共享 PTY」的对照 → M1 里被 26 个用例反复验证（同 shell 里 `cd app` 后 `pwd` 一致）。
- `bash` 可读工作区外路径：当时定为「设计边界」，M1 记为**已知风险**（`docs/testing/13 §16`），不修。
- 窗口/光标对齐：当时没预见 ConPTY 绝对行号重绘的坑，M1 在接管上连踩 #8/#9/#10（退格错位、横幅被重绘吃掉、行偏移）。
- `Ctrl+C` 语义：当时只定为「转发 `0x03`」，M1 才发现「不清 readline 输入行」需要写进陷阱 #16。
- `waiting_for_input` 的启发式阈值：当时只做「静默 + 末行模式」，M1 补了**普通问句**（`你的名字？`）缺陷 #7。

---

## 6. M1-T1 之后（**这一段才是压缩区**）

从 `55d86fe`（T1 事件流，10-30 14:58）到 `c9f98b2`（文档重组，11-03），
明细见 [`30-acceptance-history.md`](../testing/30-acceptance-history.md)（M1 26 用例 + 结论）+ [`14-fixes-summary.md`](../testing/14-fixes-summary.md)（10 个缺陷）。
一句话概括即可：T1–T9 全部完成并冻结为 tag `m1-accepted`（`10cf479`），164 测试全绿，M1 验收 26/26。

---

## 7. 关于原文（2026-11-28 更新）

原始会话日志曾位于本机 `C:\Users\W1523\.dsh\sessions\--E-HarnessWithTerminal--\session-02df8508-…\session.v4.jsonl.zstd`
（多帧 zstd，需逐帧解压），**当前机器上已找不到该会话目录**；`.harness/context/pre-m1-transcript.md` 也已被
`1a8dcac` 删除。

因此：

- **本文是设计原话的唯一留存提炼版**，引用时以本文为准；
- 不要再引用 `.harness/context/...` 或 `session-02df8508` 作为可查来源；
- 若将来恢复原始日志，再按 seq 1–1698（T1 之前）补回。
