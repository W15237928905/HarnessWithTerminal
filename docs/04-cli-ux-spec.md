# 04 · CLI 交互规格（v1.0）

> 决策：**不做全屏 TUI，不做任何多余 UI，只做 CLI。**
> 本文定义「CLI 到底长什么样、有哪些命令、怎么接管终端」——这是写代码时要对着实现的唯一交互规格。

---

## 0. 一句话

**单栏、行式、滚动输出、无全屏重绘。** 人的介入通过两个机制表达：

1. **输入模式切换**（`chat` ⇄ `passthrough`）
2. **命令预填**（提案模式下把待执行命令塞进 readline，人直接编辑）

---

## 1. 放弃什么 / 保住什么

| 放弃 | 保住 |
|---|---|
| 常驻分栏（左会话右终端） | **共享 PTY**（同一个人机共用的 shell 会话） |
| 鼠标、窗口、多面板 | **接管**（人能进入子进程的 stdin） |
| 全屏重绘、光标寻址 | **事件化**（人每次动作都有 seq + screenHash） |
| 人机「同时」打字 | **提案模式**（命令预填、可编辑、再放行） |
| 实时滚动终端视口 | **指标**（干预次数、交接延迟、事件流） |

**没有一项课题核心能力因为去掉 UI 而消失。** 去掉的只是「看」的排场。

---

## 2. 为什么 CLI 反而更贴合这个课题

这不是妥协，是加分项，理由很硬：

> **一个 TTY 只有一个 stdin。**

所以在 CLI 形态下，「控制权」不是一个 UI 设计问题，而是**进程 I/O 的调度问题**——人机物理上不可能同时写同一个 stdin，必须排队。于是 floor control 从「可选的好设计」变成「不做就不对的必需品」。

论文里可以这样写：

> 在图形终端中，人机共享会话的控制权问题可以被 UI 掩盖（两个输入框同时存在，冲突表现为乱码）；在线式 CLI 中，该问题退化为对单一 stdin 的分时复用，从而使控制权协议成为可观测、可验证的系统性质。

另外两个实际的工程收益：

- **提案模式在 CLI 里更好做**：把待执行命令预填进 `readline` 的默认值，用户按左右键就能改——TUI 里反而要自己实现行编辑器。
- **输出可被测试**：CLI 的每一屏都是可断言的文本快照，e2e 测试可以 diff。

---

## 3. 交互面（这就是全部要实现的）

### 3.1 两种输入模式

```
╭─ chat ──────────────────────────────────────────────
│  你敲的行 → 解析成命令 或 发给 Agent
╰─────────────────────────────────────────────────────

╭─ passthrough ───────────────────────────────────────
│  你敲的每一个字节 → 原样转发给 PTY（含方向键、Ctrl+C、vim 操作）
╰─────────────────────────────────────────────────────
```

| 进入 | 退出 | 进入时打印 |
|---|---|---|
| `/take` 或 `Ctrl+T` | `Ctrl+]` 或 连按两次 `Esc` | `── 已接管（当前持有者：HUMAN）──  Ctrl+] 交回` |
| 前置条件 | 终端有活动子进程；无子进程时 `/take` 直接进 shell 交互 | |

退出后打印 `── 已交回（当前持有者：AGENT）──`，并生成一条 `human_handback` 事件。

### 3.2 命令表（斜杠命令，全部手写解析，不引依赖）

| 命令 | 作用 | 备注 |
|---|---|---|
| `/run <cmdline>` | 让 Agent 在共享终端里执行一条命令并读取结果 | 走完整流程：`send` → `Guard` → `submit` → `read` |
| `/take` | 接管 stdin（进入 passthrough） | 也支持 `Ctrl+T` |
| `/send <text>` | 往当前输入行键入文本（不提交） | 一次性注入，适合答 `y` |
| `/key <name>` | 发送特殊键：`ctrl+c` `ctrl+d` `enter` `tab` `up` `down` `esc` | 用于脚本化与测试 |
| `/screen [n]` | 打印当前屏幕快照（默认尾部 40 行） | 等价于 `term.snapshot` |
| `/mode <name>` | 切换协作模式：`delegate` `share` `propose` `observe` | 见 §3.4 |
| `/abort` | 中断当前 Agent 回合 + 向子进程发 SIGINT | 也支持 `Ctrl+C` |
| `/quit` | 退出 | 也支持 `Ctrl+D` |
| `/help` | 列出以上 | |

普通行（不以 `/` 开头）= 发给 Agent 的一句话。

### 3.2b 多终端相关命令（终端是资源，见 docs/08）

| 命令 | 作用 |
|---|---|
| `/term` | 列出所有终端：`id / name / state / 当前命令 / cwd / 是否默认` |
| `/term <id\|name>` | 切换「当前终端」（`/run` 与自然语言任务默认作用于它） |
| `/attach <id>` | 进入 attach 模式看该终端（实时）；`Ctrl+]` 返回 |
| `/screen [n]` | 打印当前终端快照（默认尾部 40 行） |
| `/popout <id>` | **P5 可选**：在宿主终端新开窗口/标签页 attach（默认不做） |

约定：

- 「当前终端」是 CLI 的状态，不是 agent 的状态——agent 自己用 `bash` 的 `terminal` 参数决定目标。
- **所有命令块与状态行都带终端 id**，例如 `[t_build] $ npm test`，避免多终端时「这句话是谁说的」歧义。
- agent 新建的终端默认**不弹窗、不抢焦点**；要看得自己 `/attach` 或 `/popout`。

### 3.3 键位

| 键 | 行为 |
|---|---|
| `Enter` | 提交当前行 |
| `Ctrl+C` | chat 模式：中断 Agent 回合 + 向子进程发 `\x03`；passthrough 模式：原样转发 |
| `Ctrl+T` | 切换 chat / passthrough |
| `Ctrl+]` | 从 passthrough 退出 |
| `Ctrl+D` | 空行时退出程序 |
| `Ctrl+L` | 清屏 |
| `Esc` ×2 | 从 passthrough 退出 |

> 注意：`readline` 会吞掉 `Ctrl+C`，必须挂 `SIGINT` 或在 `keypress` 事件里拦截。

### 3.4 四档协作模式（运行时参数化）

| 模式 | Agent 可直接 `submit` | 危险命令 | 人的角色 |
|---|---|---|---|
| `delegate` | ✅ | 拦截并询问 | 监督 |
| `share` | ✅ | 询问 | 随时可 `/take` |
| `propose` | ❌（只能 `send` 预填） | 必填 | **编辑命令后回车放行** |
| `observe` | ❌ 完全不写 | — | 自己操作，Agent 只看 |

### 3.5 三类输出块（这就是「UI」）

**A. 对话块**
```
● assistant
  我先看一下测试为什么挂。
  ▸ 调用 term.send + term.submit
```

**B. 工具块（终端操作）**
```
┌─ term.run ────────────────────────────────────────
│ $ npm test
│ > my-project@1.0 test
│ > vitest
│ ✗ 2 failed, 126 passed            exit 1 · 4.2s
│ （已省略 18 行，/screen 查看）
└───────────────────────────────────────────────────
```

**C. 事件块（人的动作）**
```
⚡ 你在 12:03:41 接管了终端
⚡ 你改了命令： npm test → npm test -- --runInBand
⚡ 该事件已写入 Agent 上下文（第 7 轮）
```

**D. 模式行（单行，`\r` 覆盖刷新，不占滚动历史）**
```
⠹ running npm test … 4.2s │ mode=share │ holder=AGENT │ 1,842 tok
```

### 3.6 提案模式的实际形态（重点）

Agent 想执行 `rm -rf ./build`，在 `propose` 模式下：

```
⚠ 待执行命令（propose 模式，需你确认）
  ❯ rm -rf ./build
    [Enter] 执行   [直接编辑后 Enter] 改完执行   [Ctrl+C] 取消
```

实现方式：`readline.question({ default: 'rm -rf ./build' })`——**用户按左右键就能改**。回车后：
- 内容与原文相同 → 记 `human_approve` 事件，执行；
- 内容被改过 → 记 `human_edit` 事件（含 diff），执行改后的，并把事件送进 Agent 上下文。

这就是 G3「提交前可编辑」在 CLI 下的落地，**不到 40 行**。

### 3.7 降级与错误

| 情况 | 表现 |
|---|---|
| 没有 shell integration（cmd.exe） | 模式行显示 `prompt=heuristic`；`read` 退化为 idle 超时；功能不减，只慢 |
| 子进程吃掉 stdin 且不响应 | `/abort` 发 SIGINT，仍不行则 `pty.kill()` |
| 模型流式中断 | 保留已生成部分，标 `[interrupted]`，可继续 |
| 终端尺寸为 0（管道重定向） | 固定 120×30，并提示 `非 TTY，已固定尺寸` |

---

## 4. 模块与行数（替换 02 计划里的 `ui/`）

```
src/ui/
├── repl.ts              ~150   主循环：读行、分发命令、渲染结果
├── input-router.ts      ~130   chat / passthrough 切换，字节转发
├── raw.ts               ~80    进入/退出 raw mode，SIGINT/SIGQUIT 处理
├── print.ts             ~180   块渲染、颜色、宽度截断、省略行
└── prompt.ts            ~90    readline 封装：预填、多行、取消
                     ≈ 630 行（原 TUI 方案 ~1,000 行）
```

**净减 ~370 行，工期省约 1.5 周。**

---

## 5. 依赖变化

| | 之前 | 现在 |
|---|---|---|
| 运行时依赖 | `node-pty` `@xterm/headless` `@xterm/addon-serialize` `openai` `@modelcontextprotocol/sdk` `ink` `react` `zod` = **8** | `node-pty` `@xterm/headless` `openai` `@modelcontextprotocol/sdk` `zod` = **5** |
| 开发依赖 | `vitest` `tsx` | 不变 |

去掉：`ink`、`react`、`@xterm/addon-serialize`（快照直接从 buffer 取文本即可）。

> 答辩时 `package.json` 只剩 5 个运行时依赖，这是「最小实现」最直观的证据。

---

## 6. 对工期的影响

| 阶段 | 原计划 | 调整后 |
|---|---|---|
| P0 骨架 | 2 周 | 2 周（不变） |
| P1 终端原语 | 3 周 | 3 周（不变） |
| **P2 共享协作** | 3 周（TUI） | **1.5 周（CLI）** |
| P3 能力扩展 | 2 周 | 2 周 |
| P4 多代理 | 2 周 | 2 周 |
| **机动/缓冲** | 0 | **+1.5 周** |

省下的 1.5 周不要加新功能，用途优先级：① 三个剧本稳定性；② 录制回放；③ 论文。

---

## 7. M1 验收（CLI 版 Definition of Done）

1. `/run "npm test"` 能在共享 PTY 里执行，输出块带 `exit code` 与耗时；
2. `Ctrl+T` 接管后能操作 `vim`，`Ctrl+]` 交回，Agent 收到 `human_takeover` 事件；
3. `propose` 模式下危险命令被预填、可编辑、回车放行，事件含 diff；
4. `--mode observe` 下 Agent 无法 `submit`，尝试时被拦并记 `guard_block`；
5. 上述 1–4 各有一条 e2e 文本快照测试。

---

## 8. 样例会话（同时作为 e2e 快照测试的期望输出）

```
$ harness --mode share
Harness · mode=share · shell=pwsh · session=s_20261030_1201

> 跑一下测试
● 好的，先跑 unit test。
┌─ term.run ────────────────────────────────────────
│ npm test
│ > vitest run
│ ✓ 126 passed  ✗ 2 failed
│ exit 1 · 4.2s
└───────────────────────────────────────────────────
● 有两个失败，我看看 src/auth.test.ts 的断言。

> /take
── 已接管（HUMAN）· Ctrl+] 交回 ──
> npm test -- --runInBand        ← 你直接在同一个 shell 里敲
...
> (Ctrl+])
── 已交回（AGENT）──
⚡ 你在 12:03:41 接管并执行了 `npm test -- --runInBand`（exit 0）
● 你改成串行跑就过了，说明有测试相互污染。我把这个结论记下来了。
```
