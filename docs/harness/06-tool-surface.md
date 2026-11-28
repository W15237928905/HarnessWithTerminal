# 06 · 工具面设计：五个工具

> 设计原则（你提的，写进论文第一章）：
> **相信模型本身的能力，不要过度设计。**
>
> 结论：`read` / `write` / `edit` / `bash` / `terminal`，**一共五个**。
> 前四个与 pi 完全一致；第五个（`terminal`）是因为「终端是可创建/销毁的资源」而必然出现的，
> 它只管**生命周期**，`bash` 只管**执行**。详见 [08-terminal-model.md](../architecture/08-terminal-model.md)。
> 创新不在「多给了模型什么工具」，而在 **`bash` 同名、基底不同**。
>
> **三项支撑能力均为自实现**（不是接 SDK）：skill = 目录扫描 + frontmatter 解析（§5）、
> MCP client = 手写 stdio JSON-RPC（§6）、subagent = 复用自研 loop + 独立 `TerminalManager`（§7）。
> **工具级权限未实现**：四档模式只管 `bash`，其余工具不受模式约束（见 [28 §7](28-tool-pipeline.md)）。
>
> 状态（2026-11-28）：M1–M4 已验收，**277 单测 / 27 文件**；T21 attach 已砍；**G2 v1 已实现**（下一次 `runTurn` 的通用通知，见 [`32-repo-improvements.md`](../handoff/32-repo-improvements.md) §8）。

---

## 1. 三条推论

从「相信模型 + 不过度设计」往下推，会得到三个很具体的结论：

1. **凡是 shell 能做的事，不要做成工具。** 列目录、找文件、建目录、跑测试、装依赖——`bash` 一个都覆盖。给 `glob` / `grep` / `ls` 各自写一个工具，是用工具去补模型的能力，方向反了。
2. **凡是模型能靠读文件解决的问题，不要做成工具。** Skill 不需要 `skill.load` 工具——把 `SKILL.md` 的路径写进系统提示，模型自己 `read` 就行。
3. **工具之间要能组合，而不是各自特化。** `read` + `bash` 已经能覆盖「看日志」「查报错」「跑验证」的组合需求。

按这三条清理，最初设计的 9 个工具会掉到 4 个；后来因「终端变成资源」再加 1 个 `terminal`，**最终是 5 个**（见 §2）。

---

## 2. 最终工具面

| 工具 | 语义 | 与 pi 的关系 |
|---|---|---|
| `read` | 读文件：行号、`offset`/`limit`、超长截断 | 同 |
| `write` | 写文件：整文件覆盖，自动建父目录 | 同 |
| `edit` | 精确字符串替换（old→new，要求唯一匹配） | 同 |
| `bash` | **在某个终端会话里键入一行、回车、等待结果**（`terminal` 参数指定会话，省略则用默认会话） | **同名，基底不同** |
| `terminal` | **生命周期**：`create` / `list` / `read` / `keys` / `kill` | 新增（终端变成可管理资源） |
| `task` | （可选）启动子代理 | pi 默认砍掉，我们按需开启 |

**核心 4 个 + 终端管理 1 个 + 可选 1 个。** 系统提示里每个工具的描述不超过 6 行——够模型用了。

### 2.1 为什么 `bash` 与 `terminal` 要分开

执行和生命周期是两件不同的事，合并会让参数形状变糊：

```ts
// 分开（推荐）：两个动词，两个工具
bash({ command: 'npm test', terminal: 't_build' })
terminal({ action: 'kill', id: 't_build' })

// 合并（不推荐）：模型很容易传错
bash({ command?: string, action?: 'create'|'kill', terminal?: string })
```

判据还是那条：**如果删掉 LLM 之后这段逻辑还成立，它就该在自己的工具里。**
「杀掉一个终端」和「往终端里敲一行」没有任何关系。

---

## 3. `bash`：同名，不同基底

这是整个课题的落点，也是唯一一个「名字一样但实现完全不同」的工具。

| | pi / Claude Code 的 `bash` | 我们的 `bash` |
|---|---|---|
| 执行基底 | 每次 `spawn` 一个新子进程 | **写入一个持续存在、人与共享的 PTY 会话** |
| cwd / 环境变量 | 每次调用独立，需要 `cd xxx && ...` | **跨调用保持**（同一个 shell） |
| 状态 | 无状态 | 有会话状态：`prompt` / `running` / `done` |
| 人能否看见 | 不能（只有工具结果） | **能**，那就是他面前的终端 |
| 人能否介入 | 不能 | **能**，接管 stdin |
| 输入来源 | 只有模型 | **模型 + 人**，由 floor control 仲裁 |

**一句话**：pi 的 `bash` 是「执行一个命令」，我们的 `bash` 是「在一个你和 agent 共用的 shell 里敲一行」。

### 3.1 输入输出契约

```ts
bash({
  command: string,        // 要键入的一行（不自动加 & 或 ;）
  terminal?: string,      // 省略=默认；'new'=新建；或已有 id/name
  timeout_ms?: number,    // 默认 30_000，上下限 [1_000, 120_000]
}): Promise<ToolResult>
```

**实际返回给模型的是文本块（不是 JSON）**，首行固定为：

```
terminal_id=s_xxx  state=prompt|running|done  exit_code=0|null
waiting_for_input=true|false  cwd=...  output_log=.harness/logs/<id>-<ts>.log
--- output ---
<屏幕尾部（默认 120 行）>
```

- 超时 / 仍在跑：`state=running` + `waiting_for_input`，模型再调用一次 `bash` 即向同一进程续写输入；
- 被拦：`state=blocked reason=...`（`guard:*` / `mode:propose` / `mode:observe` / `floor:*`），`isError=true`，
  并附「不要用等价改写绕过」的提示（见 §3.5）；
- **`edited_by_human` 字段最终未采用**：提案模式下命令**根本不执行**（返回 `blocked`），
  人改完回车后，模型下一轮通过终端屏幕/工具结果看到结果，不需要一个额外的返回字段。

### 3.2 等待策略

复用终端层的 `state.ts`（OSC 633 状态机）：

```
键入 + 回车
  ├─ 收到 OSC 633;D  → state=done，带 exit_code
  ├─ 到达 timeout_ms → state=running，返回当前屏幕尾部
  └─ 被 guard / 人拦截 → state=blocked，带原因
```

**超时不等于失败。** 返回 `running` 是正常语义：模型看到 `waiting_for_input: true` 就知道该给输入，看到 `state: 'running'` 就知道还在跑。

### 3.3 交互式程序怎么办（关键简化）

传统做法要加 `write_stdin` / `term.send` 之类的工具。**我们不加**，因为：

> **同一个 `bash` 工具再次调用，就是「继续往那个还在运行的进程里敲一行」。**

```text
模型: bash("psql -h localhost -U postgres")
     → state: running, output: "Password for user postgres:", waiting_for_input: true
模型: bash("mypassword")        ← 同一个工具，往 psql 的 stdin 里敲
     → state: running, output: "postgres=#"
模型: bash("\\dt")
     → 输出表列表
```

对行式的交互（`[y/N]`、REPL、密码提示、`git rebase -i` 的编辑器）**全部自然覆盖**。
只有全屏 TUI（`vim`、`htop`）不行——那种场景本来就是人的活，`/take` 接管。

**不新增工具就解决了一个真实问题**，这就是「相信模型」的具体收益。

### 3.4 输出会滚掉怎么办：落盘

PTY 的屏幕是有界的，长输出会被覆盖。硬截断会丢信息，而「给模型一个 `tail` 工具」又是加工具。

**解法：复用 `read`。**

```
把本次 bash 的完整输出写进 <logDir>/<terminal_id>-<ts>.log   （默认 .harness/logs/）
返回值里给 output_log 路径 + 尾部 120 行
模型觉得不够 → read(output_log, offset=...)
```

零新工具，且天然支持「回看 3000 行的构建日志」。这条我认为是设计的亮点之一。

### 3.5 提案拦截对模型是透明的

`propose` 模式下危险命令被拦 → **不会执行**（`state=blocked reason=mode:propose`，`isError=true`）→ 命令被预填到人的输入行，
人可编辑后回车。模型收到的是「未执行 + 交给用户处理，不要重试、不要换等价命令」的提示。

模型不需要知道背后是「审批通道」，它只看到「我发了 A，被拦下并交给用户」。**这就是机制与策略分离的好处：策略不污染工具契约。**
（v1.0 设想的 `edited_by_human: true` 字段未采用，理由见 §3.1。）

---

## 4. 被删掉的工具，以及它们去哪了

| 原计划 | 现在 | 理由 |
|---|---|---|
| `glob` | `bash("rg --files")` / `bash("ls")` | shell 本来就会 |
| `grep` | `bash("rg ...")` | 同上，且 ripgrep 比手写好 |
| `ls` | `bash` | 同上 |
| `term.send` | 合并进 `bash` | 一行命令就是一次 send |
| `term.submit` | 合并进 `bash` | 不再需要单独提交 |
| `term.read` | 合并进 `bash` 的返回值 + `read(output_log)` | 读屏不是模型该关心的抽象 |
| `term.snapshot` | 只有 `cli` 用（`/screen`），不给模型 | 人需要看，模型不需要 |
| `skill.load` | `read(".harness/skills/x/SKILL.md")` | 见 §5 |
| `mcp.*` | 动态注册，不算核心工具面 | 见 §6 |
| `todo.write` / `plan` | 不做 | 过度设计 |

**净减 5 个工具，净减约 400 行代码。**

---

## 5. 为什么 Skill 不是工具

Skill 的本质是「一段在特定场景该被读到的说明」，不是「一个能力」。

```
.harness/skills/
└── run-tests/SKILL.md
```

系统提示里只放目录：

```
可用技能（需要时用 read 加载正文）：
- run-tests: 本项目测试怎么跑、失败怎么定位  → .harness/skills/run-tests/SKILL.md
- release:   发版流程与检查清单              → .harness/skills/release/SKILL.md
```

模型判断需要时，自己 `read` 正文。**两级加载（先目录、后正文）用 0 个新工具实现**，而且比 `skill.load` 更透明——模型清楚知道自己在读什么文件。

### 5.1 目录规范（T10 实现约定）

一个技能 = **一个目录**。目录里可以只有一段话，也可以带代码和资源：

```
<workspace>/.harness/skills/
├── run-tests/                 ← 形态 A：只有说明
│   └── SKILL.md
└── csv-summarize/             ← 形态 B：说明 + 代码 + 资源
    ├── SKILL.md               ← 唯一入口
    ├── summarize.mjs          ← 代码：模型用 bash 跑
    └── examples/sales.csv     ← 资源：模型用 read / bash 看
```

**harness 不区分这两种形态**——它只做三件事：扫描目录、解析 frontmatter、把「名字 + 一句话 + 路径」
写进系统提示。目录里的东西**不枚举、不校验、不执行**。

| 约定 | 规则 |
|---|---|
| 入口 | `SKILL.md` 优先；不存在且**目录顶层恰好一个** `.md` 时回退用它（并提示改名）；其余情况跳过 |
| frontmatter | 只认三个扁平字段：`name`（缺省=目录名）、`description`（缺省=正文首个非空行）、`allowed-tools`（行内数组 `[read, bash]`，**仅展示、不强制收窄**） |
| 资源自述 | **SKILL.md 必须自己说明「目录里有什么、怎么用」**——这是 harness 不枚举资源的代价，也是它的好处（零代码、不会过时） |
| 代码怎么跑 | 用现成的 `bash` 工具，不引入任何 skill runtime |
| 系统提示 | 每个技能一行：`- name: description → .harness/skills/<name>/SKILL.md` |

**三级加载**（全部用现有工具）：

| 级 | 内容 | 谁触发 | 工具 |
|---|---|---|---|
| 1 | 目录（名字 + 描述 + 路径） | harness 自动放进系统提示 | — |
| 2 | 正文（步骤 / 方法） | 模型判断需要 | `read` |
| 3 | 资源（脚本 / 样例 / 模板） | 正文里指路 | `bash` / `read` |

**共享终端带来的写作约束**：`bash` 是写进共享 PTY 的，裸 `cd` 会改掉后续所有命令的 cwd。
所以技能文档里**禁止写单独的 `cd` 步骤**，要换目录只能写成单行 `cd x && 命令`。
这条约束是「共享终端」这个设计对生态提出的真实要求，答辩时是个好细节。

实现：`src/harness/capability/skill.ts`（解析 + 扫描）、`skill.promptSection()`（系统提示段）；
样例见 `sandbox/.harness/skills/`（run-tests 形态 A、csv-summarize 形态 B）。

---

## 6. MCP 工具是动态的，不进核心工具面

MCP 进来的工具按 `mcp__<server>__<tool>` 命名动态注册，不占「我们的 5 个工具」名额。

关键是**权限与提示要统一**：MCP 工具和内置工具走同一个注册中心、同一套策略。答辩时可以说：「我的工具面是 5 个，但可扩展——MCP 工具会动态进入同一个注册中心，受同一套权限管辖」。

### 6.1 实现要点（T11）

三个角色别混：**host**（我们的 harness 进程，M1 已有）/ **client**（`capability/mcp.ts`，每个 server 一条 1:1 的 stdio 连接）/ **server**（外部进程，我们只写演示用的 fixture）。

| 项 | 约定 |
|---|---|
| 传输 | **stdio + 换行分隔的 JSON-RPC 2.0**（不是 LSP 的 `Content-Length`） |
| 最小协议集 | `initialize` → `notifications/initialized` → `tools/list`（跟 `nextCursor`，≤10 页）→ `tools/call`；`notifications/tools/list_changed` 时重列 |
| 明确不做 | resources / prompts / sampling / roots / elicitation / HTTP 传输 / OAuth / cancellation / progress；server 反向请求一律回 `-32601` |
| 工具命名 | `mcp__<server>__<tool>`，清洗到 `[A-Za-z0-9_-]`、≤64 字符；**前缀保证绝不与内置 5 个撞名** |
| 权限 | 工具面由 `capability/registry.ts` **单一组装**；`ask` 名单里的工具在外面包一层确认（`policy.confirmTool`）：`share` 问人、`delegate`/`propose`/`observe` 直接拦、**没有交互通道一律拒绝**（fail-closed）。权限是装饰器，**权限逻辑不进 `loop`** |
| 信任模型 | `trust` 默认 **false**（fail-closed）：没声明信任的 server 连都不连 |
| 结果 | text 块拼接；**图片/音频只留占位**（base64 不进上下文）；超 8KB 落 `.harness/logs/`，返回值给路径，模型用 `read` 回看 |
| 子进程 env | **最小白名单 + 配置 `env`**，绝不 `{...process.env}`（否则可能把 API key 交给第三方 server） |
| Windows | `command:"node"` → `process.execPath`；`.cmd`/`.bat` 走 `cmd.exe /d /s /c`（Node ≥18.20 不能直接 spawn）；`mcp.json` 里的相对 `args` / `cwd` 按**工作区**解析（不是启动目录） |
| 失败 | 超时只失败该次调用；server 退出 → 工具从工具面摘除、状态 dead、`/mcp restart` 可重连 |

**演示与测试共用一个 server**：`sandbox/mcp-demo-server.mjs`（6 个工具，含 `sleep` 测超时、`crash` 测崩溃恢复、`big_output` 测截断）。现场断网也能演——这正是「不把验收押在第三方 server 上」的原因。

---

## 7. `task`：唯一的**可选**（第 6 个）工具

> **状态：M3 已实现**（`src/harness/subagent.ts`）。默认不注册，`--subagents` 才进工具面；
> 工具面裁剪为 `read/write/edit/bash`（无 `task`，不可递归）；独立 `messages` + 独立 `TerminalManager`；
> 复用同一个 `Policy`（子代理终端也装 `BeforeSubmit` 钩子）。

子代理必须有入口，这是唯一值得新增的工具。

```ts
task({ description: string, prompt: string }): Promise<{ summary: string }>
```

- 子代理有**独立的 PTY**（不与主会话共享，避免争用）；
- 工具面裁剪为 `read` / `write` / `edit` / `bash`（不给它 `task`，禁止递归）；
- 只回摘要，不回完整轨迹。

**默认不注册**：`--subagents` 打开才出现。固定工具面严格是 5 个，加上 `task` 共 6 个。

---

## 8. 诚实的能力损失（写进论文「局限」）

| 损失 | 影响 | 缓解 |
|---|---|---|
| `bash` 本身不能发控制键（只能键入一行） | 单靠 `bash` 停不掉长驻进程 | agent 用 `terminal({action:'keys'})` 发 `ctrl+c`/`enter`/方向键/`esc`；人也可在 chat 模式按 `Ctrl+C` |
| 不能操作全屏 TUI（vim/htop） | 编辑类交互做不了 | `/take` 接管，就是给人做的 |
| stdout/stderr 合流 | 无法区分 | 真实终端的本来语义，保留并在系统提示里说明 |
| 无 `glob`/`grep` 结构化返回 | 依赖 shell 里是否装了 `rg` | 提示里写明优先用 `rg`，无则用 `findstr`/`grep` |

**这些损失都是「相信模型」的代价，也都是可以讲清楚的取舍。** 评委问「为什么没有 X 工具」时，答案不是「没做完」，而是「用 bash 能表达，加工具会让工具面膨胀」。

---

## 9. 这个决定对论文的价值（意外收获）

**核心 4 个工具与 pi 一致**（`read/write/edit/bash`；`bash` 同名不同基底），**另加第 5 个 `terminal`**，意味着：

> **两套系统在「模型能看到的核心工具」上基本相同，主要变量是 `bash` 的执行基底。**

于是对比实验变干净了：同一个任务、同一套工具描述、同一模型，pi 组和本系统组的任何行为差异，都可以归因到「共享 PTY vs 独立子进程」这一个变量上。

**这是一个方法论层面的收益**，比多实现几个工具值钱得多。审稿/答辩时，「控制变量」这个词比「功能丰富」有分量。

顺带，`bash` 的跨调用状态保持（cwd、环境变量）是 pi 的已知短板（所以才有人写 `pi-persistent-term`），可以作为**次要收益**列出来。

---

## 10. 代码量（v1.0 估算 vs 实际）

> 总量口径见 [`16-verification`](../testing/16-verification.md)（旧 02 计划已删除）；本节只记**工具面相关**部分。

| 模块 | v1.0 估算 | 实际（2026-11-03） |
|---|---|---|
| 工具实现（5 个固定 + `task`） | ~720 行（6 个） | `src/harness/tools.ts` **454 行** + `subagent.ts` **89 行** |
| 其中 `bash` | ~180 行 | 约 95 行（等待/落盘/状态与 blocked 文案映射，`tools.ts` 内） |
| 终端层 | 1,650 行 | **≈ 2,280 行**（含 manager / env / events） |
| `src/` 合计 | ~5,650 | **≈ 6,840 行** |

> 行数为含注释与空行的物理行数；数字会随代码变化，**以 `AGENTS §2` 的测试数为稳定基线**。

---

## 11. v1.0 待确认（**均已落地，保留为决策溯源**）

| # | 问题 | 结果 |
|---|---|---|
| 1 | `bash` 的 `timeout_ms` 保留吗？ | **保留**：默认 30_000，上下限 [1_000, 120_000]（`tools.ts`） |
| 2 | `task` 默认关闭（`--subagents` 才注册）？ | **已落地**：M3 默认关闭，`--subagents` 打开 |
| 3 | 系统提示里列「输出过长用 `read` 读 `output_log`」？ | **已写进系统提示**（`loop.ts` 第 7 条），否则模型不会用 |
