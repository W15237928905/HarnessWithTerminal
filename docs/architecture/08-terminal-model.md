# 08 · 终端模型：资源、进程与显示

> 回答四个问题，并把「终端与 Agent 解耦、终端管理本身是工具」这个要求落成架构。
> 本文取代 [05 §2](05-project-structure.md) 里「只有一个 TerminalSession」的假设。

---

## 0. 四个问题的短答案

| # | 问题 | 答案 |
|---|---|---|
| 1 | 对话和终端在一个窗口怎么区分？ | **模态互斥**：`chat` 模式只渲染净化过的文本块；`attach` 模式独占输出、原样透传。同一时刻只有一种。绝不把原始 ANSI 塞进对话流 |
| 2 | 每次新终端还是一个？ | **默认一个 + 按需新建**。`bash` 不指定就用默认会话（cwd/env 跨调用保持）；显式 `terminal:'new'` 才新开 |
| 3 | 终端是子进程吗？ | **终端 ≠ 子进程**。终端 = `PTY（内核对象） + shell（子进程） + 会话对象（内存）`。对外暴露的是会话对象，不是 pid |
| 4 | 要不要分两个窗口？ | **单窗口**（`Ctrl+T` 模态接管）。原设想的 attach 客户端**已决定不做（T21，2026-11-03）**：成本高，且会破坏「一个 TTY 一个 stdin」的可验证性；第二视角用 `/screen` + `--events` + `--record` 覆盖（见 §5） |

---

## 1. 终端到底是什么：一个被管理的资源

```
TerminalManager                        ← 唯一持有生命周期的地方
├── t_default   TerminalSession ──┬── PtyProcess      （真实 PTY + shell 子进程）
├── t_build     TerminalSession ──┤── ScreenModel     （@xterm/headless）
└── t_server    TerminalSession ──┴── OscScanner + StateMachine + Floor + EventLog
```

```ts
class TerminalManager {
  create(opts?: { name?: string; cwd?: string; shell?: string; cols?: number; rows?: number }): Promise<TerminalSession>;
  list(): TerminalInfo[];              // id / name / state / command / cwd / createdAt
  get(id: string): TerminalSession | undefined;
  default(): TerminalSession;          // 懒创建
  kill(id: string, signal?: 'SIGINT' | 'SIGTERM' | 'SIGKILL'): Promise<void>;
  killAll(): Promise<void>;
  on(type: 'created' | 'closed' | 'data', fn): () => void;
}
```

**解耦的三条判据**（可写进架构测试）：

1. `terminal` 层不认识 agent / message / token——只认识「会话」。
2. agent 手里只有 `TerminalManager`，**拿不到 `node-pty` 的句柄**，也拿不到 pid。
3. 终端可以比一个 agent 回合活得更久：回合结束不杀终端；终端只由 `kill` / `killAll` / 进程退出回收。

---

## 2. 一个还是多个：默认 + 按需

| 策略 | 场景 | 代价 |
|---|---|---|
| **永远一个** | 简单 | 跑 dev server 就占死唯一的终端；两个任务互相污染 cwd/env；无法隔离 |
| **每次新建** | 干净 | 丢 cwd/env（这正是 pi 的痛点，社区才去写 `pi-persistent-term`）；人没法接管同一个会话；启动开销 |
| **默认一个 + 按需新建** ✅ | 两者兼得 | 需要管理生命周期（就是我们正在做的） |

**`bash` 的解析规则**：

```ts
bash({ command, terminal?: string, timeout_ms? })
//  terminal 省略        → 用默认会话（没有就创建）
//  terminal: "new"      → 新建一个会话并在其中执行，返回新 id
//  terminal: "<id|name>"→ 在指定会话执行
```

返回里始终带 `terminal_id`，模型后续可以指向它。

**默认会话必须保持存活**——这是相对 pi 的核心优势：

```text
bash("cd src")            → 默认会话 cwd 变了
bash("ls")                → 列的是 src 里的内容（pi 里这里会回到根目录）
```

---

> **环境变量怎么来**（新终端能否「从默认终端 fork」继承 env）见 [11-env-model.md](11-env-model.md)：
> 能可靠继承的是 **cwd**，env 要声明式重建。

## 3. 进程形态：PTY 是内核对象，shell 才是子进程

```text
我们的进程
  │  node-pty.spawn(shell)
  ▼
PTY master ◄──────► PTY slave ──► shell（子进程）──► 用户程序
        （Windows 上是 ConPTY：pseudoconsole + 管道）
```

- **PTY**：一对设备/句柄（Unix `forkpty`；Windows ConPTY）。它不是进程，是内核提供的通道。
- **shell**：真正的子进程，它的 stdin/stdout/stderr 都接到 PTY slave。
- **会话对象**：我们内存里的 `TerminalSession`，持有 PTY master、屏幕模型、状态机。

所以「终端是子进程还是别的形式」这个问题本身要拆开：**通道是内核对象，进程是 shell，概念是会话**。

### 为什么不做独立的 pty host 进程（VS Code 的做法）

VS Code 把 PTY 放在独立进程里，收益是崩溃隔离与多窗口共享。对本项目的取舍：

| | 单进程（本项目） | 独立 pty host |
|---|---|---|
| 崩溃隔离 | 无（一个终端崩不影响别的会话，都是子进程） | 有 |
| 复杂度 | 低 | 要高一套 IPC + 生命周期 |
| 多客户端 attach | 进程内 socket 即可 | 天然支持 |
| 毕设收益 | **够用** | 不明显 |

**结论：单进程 + `TerminalManager`。** 写进论文「相关工作/简化」一节即可。
如果将来要做跨机器 attach，再抽 pty host——接口已经把这个可能留出来了。

---

## 4. 显示：怎么保证对话和终端不混杂

### 4.1 三条铁律

1. **对话流里永不出现原始 ANSI 字节。** 所有进对话的终端内容必须先过 `ScreenModel` 变成纯文本。
   （原始 ANSI 会破坏渲染、把行宽算错、甚至改掉终端标题。）
2. **终端内容在对话里只有三种形态**：
   - **命令块**：`$ <command>` + 尾部 N 行 + `exit 0 · 1.2s`（超出部分省略，提示 `/screen` 或 `read output_log`）
   - **事件行**：`⚡ 终端 t_build 已创建` / `⚡ 你在 t_default 接管了终端`
   - **快照**：`/screen <id>` 主动打印
3. **输入串行化**：键盘永远先经过 `InputRouter`，由它决定这一下是给 readline 还是给 PTY。
   不允许多个读者直接抢 `process.stdin`。

### 4.2 两种模态（互斥，切换即清屏）

```text
┌─ chat 模式 ────────────────────────────────
│  ▸ 对话块 / 命令块 / 事件行
│  ❯ 输入行（斜杠命令 + 自然语言）
└────────────────────────────────────────────

┌─ 接管态（Ctrl+T；`/attach <id>` 是未实现的旧命名）─────
│  （清屏，独占 stdout，原样透传该终端的输出到你的屏幕）
│  你的每个按键 → 转发给该 PTY
│  提示放窗口标题：`已接管 s_xxx · Ctrl+] 交还`（不占屏幕行）
└────────────────────────────────────────────
```

> **实际落地**：接管用 `Ctrl+T` 进入、`Ctrl+]` 交回；提示放**窗口标题**而不是屏幕行（ConPTY 绝对行号重绘，
> 屏幕横幅会导致光标错位，见 `AGENTS §10` 第 15 条）。`/attach` 独立客户端**未实现**（T21 砍）。

因为**模态互斥**，所以不会混杂。混杂只会发生在「两个来源同时往 stdout 写」的实现里——
那正是必须禁止的做法。

### 4.3 多个终端时

`/term` 列出所有会话（**已实现**）；`/attach <id>` 切换是原设计（**未实现，T21 砍**）。
对话流里出现的命令块一律带终端 id 前缀（`t_build $ npm test`），保证「这句话是哪个终端说的」无歧义。

---

## 5. 单窗口 vs 双窗口（**双窗口已决定不做——T21**）

> **状态（2026-11-03）**：本节是设计留存。T21 attach 客户端**已决定不做**（见 [10-roadmap §5](../handoff/10-roadmap.md)、`AGENTS §13`）；
> 理由：成本高，且会破坏「一个 TTY 一个 stdin」这一让控制权可验证的系统性质。
> 第二视角（「看」而不「写」）用现有能力覆盖：`/screen` 快照 + `--events` 事件流 + `--record` 录像。
> 论文里写「未来工作」，不要承诺已实现。

| | 单窗口（模态切换） | 双窗口（agent 窗口 + attach 窗口） |
|---|---|---|
| 实现成本 | 低 | 中（要一条 IPC + 快照回放） |
| 实时性 | attach 时实时 | 始终实时 |
| 演示稳定性 | **高**（不用解释两台终端） | 中（窗口切换可能翻车） |
| 答辩观感 | 「一个界面里既能看到 agent，又能进终端」 | 「像 tmux 一样旁听」 |
| 开发调试 | 一般 | **好**（一边看 agent 思考，一边看终端） |

**结论：单窗口为主，双窗口作为可选能力。**

因为项目已经是「终端可管理」的模型，加一个 attach 客户端成本很低：

```
npm run agent            # 进程 A：agent + 默认终端
npm run attach -- t_build   # 进程 B：连上去看同一个终端（只读或可写）
```

实现要点（约 150 行）：

1. 进程 A 起一个 **本地回环 socket / 命名管道**（`\\.\pipe\harness-<pid>`）。
2. 客户端连上后，先收一份**屏幕快照**（纯文本 + 光标位置），再收**增量原始字节**。
3. 客户端按键 → 回传给 A → 写进对应 PTY（`Origin: human`，并记事件）。
4. 快照用纯文本即可（丢颜色，但接上之后的新输出是有颜色的）；追求完美再上 `addon-serialize`（**实际未引入**）。

> 这条建议原留给 P5（打磨阶段）；**T21 已决定不做**（2026-11-03）。M1 只需要单窗口的 `Ctrl+T`，已交付。

---

## 6. 由此产生的接口变化（**T4 已全部落地**）

### 6.1 `TerminalSession` 与 `TerminalManager` 拆开 ✅

**已落地**：`session.ts` 只负责单个会话；多实例由 `manager.ts` 注册与回收。

| 之前 | 之后（现状） |
|---|---|
| `TerminalSession.start()` 静态工厂 | 会话仍可独立 `TerminalSession.start()`；管理器用 `TerminalManager.create()` |
| 全局唯一 | 多个实例，由 Manager 注册（`list()` / `get(id)`） |
| `session.id` | `session.id`（保留）+ `manager.get(id)` |

`TerminalSession` 内部基本不变（pty + screen + osc + state + floor + events），只是不再负责「自己是不是唯一」。

### 6.2 `ToolContext` 变化 ✅

```ts
// 之前
interface ToolContext { term: TerminalSession; ... }

// 之后（现状）
interface ToolContext { terminals: TerminalManager; ... }
```

**已落地**：`tools.ts` / `loop.ts` 透传 / `agent-demo.ts` 都已改为 `terminals`。

### 6.3 工具面：4 → 5 ✅

你的要求「终端管理本身是提供给 agent 的工具」和之前的「只给 4 个工具」有冲突，必须做取舍。
**结论（已落地）：加到 5 个，新增 `terminal`，职责严格限定在生命周期，不碰「执行」。**

> 具体工具语义、参数与「为什么执行/生命周期要分开」，**见 [06 §2–§3](../harness/06-tool-surface.md)**，本文不重复。
> 一句话：`bash` = 执行（在指定会话键入一行并等待），`terminal` = 生命周期（create/list/read/keys/kill）。

**为什么值得破一次「4 个工具」的约定**：执行与生命周期是两种不同的操作，硬塞进 `bash` 会让
它的参数变成 `{ command?, action? }` 这种含糊形状，模型很容易用错。**两个动词两个工具，反而更简单。**
（历史备选：4 个工具的退路——`bash` 加 `terminal: 'new' | id`、`kill` 用 `bash({command: '\u0003'})`；
能跑，但「销毁终端」没有语义。**未采用。**）

---

## 7. 对既有文档的影响（**已全部同步**）

| 文档 | 结果 |
|---|---|
| [06-tool-surface.md](../harness/06-tool-surface.md) | ✅ 5 个工具、`bash` 带 `terminal` 参数、`terminal` 一节 |
| [05-project-structure.md](05-project-structure.md) | ✅ 契约 = `TerminalManager` + `TerminalSession` |
| [04-cli-ux-spec.md](../usage/04-cli-ux-spec.md) | ✅ `/term` 已实现；`/attach` **未实现**（T21 砍） |
| [AGENTS.md](../../AGENTS.md) | ✅ §5 工具面、§2 状态表、§12 任务顺序 |

---

## 8. 实施顺序（原 §12 之前插一步）→ **已完成（除 attach）**

```
0. ✅ terminal/manager.ts + 拆分 session        ← T4，先做（改写 ToolContext）
1. ✅ 事件流 terminal/events.ts                  ← T1
2. ✅ 控制权 terminal/floor.ts                   ← T2
3. ✅ 门面接线（submit 前钩子）                  ← T3
4. ✅ 策略 harness/policy.ts + guard.ts          ← M1
5. ✅ CLI（含 /term；/attach ❌ 不做）
6. ❌ attach 客户端（T21 已砍，不作 P5 项）
```

**第 0 步是这次讨论带来的唯一结构改动**，而且越早做越便宜——当时只有 4 个调用点
（`tools.ts` 的 bash、`loop.ts` 透传、两个 demo）。

---

## 9. 一句话总结

> **终端不是「agent 的执行通道」，而是「agent 可以创建、使用、销毁的资源」；
> agent 不是「终端的宿主」，而是「终端的一个使用者」。**
>
> 人也是使用者。两者通过 `TerminalManager` 拿会话，通过 `FloorControl` 争控制权，
> 通过 `EventLog` 互相看见。
