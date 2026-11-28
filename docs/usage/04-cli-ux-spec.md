# 04 · CLI 交互规格（v2.0 · M4 收口）

> 决策：**不做全屏 TUI，不做任何多余 UI，只做 CLI。**
> 本文是 CLI 的**唯一交互规格**：两种输入模式、斜杠命令表、键位、输出块、验收判据。
> 怎么用（启动参数、排错）看 [`usage/12`](12-usage.md)；演示怎么演看 [`demo/17`](../demo/17-runbook.md)；
> 「为什么是 CLI 而不是 TUI」的论证归 [`overview/00`](../overview/00-thesis-architecture.md)。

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
取舍的完整论证（L0–L4 分级、与 TUI 方案的对比）在 [`overview/00`](../overview/00-thesis-architecture.md)。

---

## 2. 为什么 CLI 反而更贴合这个课题

一句话：**一个 TTY 只有一个 stdin。**

于是「控制权」不是 UI 设计问题，而是**进程 I/O 的调度问题**——人机物理上不可能同时写同一个
stdin，必须排队。floor control 从「可选的好设计」变成「不做就不对的必需品」。

另外两个工程收益：

- **提案模式在 CLI 里更好做**：把待执行命令预填进 `readline` 的默认值，用户按左右键就能改
  （TUI 里反而要自己实现行编辑器）；
- **输出可被测试**：每一屏都是可断言的文本，e2e 可以 diff。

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

| 进入 | 退出 | 进入时的提示（窗口标题，不占屏幕行） |
|---|---|---|
| `/take` 或 `Ctrl+T` | `Ctrl+]` | 窗口标题显示 `已接管 <id> · Ctrl+] 交还`；屏幕清屏并回放终端当前内容 |

前置条件：终端有活动子进程（没有子进程时 `/take` 直接进 shell 交互）。

退出后打印 `⚡ 你把控制权交还了（<id>）`，自动 `handback`，并生成一条 `floor:handback` 事件。

### 3.2 命令表（斜杠命令，全部手写解析，不引依赖）

| 命令 | 作用 | 备注 |
|---|---|---|
| `/run <cmdline>` | **以你的身份**在当前终端执行一条命令并读回结果 | 人提交，**绕过 agent 与策略**；agent 执行命令走 `bash` 工具，不走 `/run` |
| `/take` | 接管 stdin（进入 passthrough） | 也支持 `Ctrl+T` |
| `/send <text>` | 往当前输入行键入文本（不提交） | 一次性注入，适合答 `y` |
| `/key <name>` | 发送特殊键：`ctrl+c` `ctrl+d` `ctrl+z` `ctrl+l` `enter` `tab` `esc` `up` `down` `left` `right` `home` `end` | 用于脚本化与测试 |
| `/screen [n]` | 打印当前屏幕快照（默认尾部 40 行） | 等价于 `term.snapshot` |
| `/term [id\|name]` | 列出所有终端 / 切换「当前终端」 | 见 §3.2b |
| `/mode <name>` | 切换协作模式：`delegate` `share` `propose` `observe` | 不带参数显示当前模式；见 §3.4 |
| `/skill [name]` | 列出技能（名字/描述/入口/行数）；给名字打印正文 | 技能不占工具面（`docs/harness/06`） |
| `/mcp [restart\|stderr <name>]` | 查看 MCP server 状态 / 重连 / 看它的 stderr | 细节见 `docs/harness/07` |
| `/tools` | 列出当前生效的工具面（内置 / mcp 来源）、MCP 状态、技能 | 工具链见 `docs/harness/28` |
| `/abort` | 向终端子进程发 SIGINT（只影响终端里的命令，不中断模型流），并记 `interrupt {src:'human', signal:'SIGINT'}` 事件 | 接管态可直接按 `Ctrl+C` |
| `/help` | 列出以上 | |
| `/quit`（别名 `/exit`） | 退出（同时清理所有终端、关闭 MCP） | 也支持 `Ctrl+D` |

普通行（不以 `/` 开头）= 发给 Agent 的一句话。

### 3.2b 多终端（终端是资源，模型见 `docs/architecture/08`）

| 命令 | 作用 |
|---|---|
| `/term` | 列出所有终端：`▶` 当前 / `*` 默认 / id / name / state / 上次命令 |
| `/term <id\|name>` | 切换「当前终端」（`/run` 与自然语言任务默认作用于它） |
| `/screen [n]` | 打印**当前终端**快照（默认尾部 40 行） |

约定：

- 「当前终端」是 CLI 的状态，不是 agent 的状态——agent 自己用 `bash` 的 `terminal` 参数决定目标。
- **所有命令块都带终端 id**，例如 `┌─[s_xxx]`，避免多终端时「这句话是谁说的」歧义。
- agent 新建的终端默认**不弹窗、不抢焦点**。
- **attach 客户端（T21）已决定不做**：第二视角用 `/screen` + `--events` + `--record` 覆盖
  （决策见 [`handoff/10-roadmap.md §5`](../handoff/10-roadmap.md)）；`/attach`、`/popout` **不存在**。

### 3.3 键位

| 键 | 行为 |
|---|---|
| `Enter` | 提交当前行 |
| `Ctrl+C` | 向终端发 `\x03`（中断正在跑的命令）；**不清当前输入行**（清行走 `Ctrl+U`） |
| `Ctrl+T` | 切换 chat / passthrough（仅在 `❯` 提示符处生效） |
| `Ctrl+]` | 从 passthrough 退出并 handback |
| `Ctrl+D` | 空行时退出程序 |
| `Ctrl+U` | 清空当前输入行（提案模式下取消提案）——readline 原生 |
| `Ctrl+L` | 清屏——readline 原生 |

> 注意：`readline` 会吞掉 `Ctrl+C`，实现里挂了 `SIGINT`；本实现的 `Ctrl+C` 语义是「给终端发 SIGINT」，
> **不是**「清行」——清行用 `Ctrl+U`。实现里只有 `Ctrl+]` 一个接管退出口（`Esc` 双击未实现）。

### 3.4 四档协作模式（运行时参数化）

| 模式 | Agent 可直接 `submit` | 危险命令 | 人的角色 |
|---|---|---|---|
| `delegate` | ✅ | 直接拦（不询问） | 监督 |
| `share` | ✅ | 询问（放行/改写/拒绝） | 随时可 `/take` |
| `propose` | ❌（改由 CLI 预填提案） | 必填 | **编辑命令后回车放行** |
| `observe` | ❌ 完全不写 | — | 自己操作，Agent 只看 |

> **边界**：模式只装在 `session.submit` 上——它管的是「agent 能否按回车执行命令」，
> **不管 `read/write/edit/terminal/MCP` 工具面**。现状矩阵与原因见
> [`harness/28 §6`](../harness/28-tool-pipeline.md)；设计方向见同文 §7（未实现）。

### 3.5 输出块（这就是「UI」，与 `src/cli/print.ts` 一一对应）

**A. 对话块**（`● 助手` + 缩进流式正文）

```
● 助手
  我先看一下测试为什么挂。
```

**B. 工具调用头 + 工具结果**（非 `bash` 工具走这里）

```
▸ read {"path":"app/calc.js"}
  │ 1: export function multiply(a, b) {
  │ 2:   return a + b;
```

**C. 命令块**（`bash` 工具与人执行 `/run` 共用）

```
┌─[s_abc1234567]──────────────────────────────────────────────
 $ node --test
 > app/calc.test.js
 ✗ 2 failed
└─ exit 1
```

- 输出只显示**尾部 12 行**，被截断时提示 `（省略 N 行，/screen 查看）`；
- 底部 meta 为 `exit N` 或 `state=<state>`；被拦时追加 `reason=...`（如 `mode:propose`、`floor:human-owns`）；
- 当前命令块**不显示耗时**（`durationMs` 字段已预留，未接入）。

**D. 事件块**（人的动作、控制权/模式变化）

```
⚡ agent 提议执行：rm -rf build
⚡ 你把控制权交还了（s_abc1234567）
```

**E. 状态行**：`print.ts` 里有 `statusLine()`（`\r` 覆盖刷新）的预留实现，**当前 REPL 未接入**——
工具调用进度不显示在状态行，靠 `▸` 头与命令块体现。

> 铁律：**对话流里永不出现原始 ANSI**——终端内容一定先过 `ScreenModel` 变成纯文本再打印。

### 3.6 提案模式的实际形态（重点）

Agent 想执行命令，在 `propose` 模式下（`Policy.beforeSubmit` 拦截并回调 `onPropose`）：

```
⚡ agent 提议执行：rm -rf ./build
  已填入输入行：回车 = 以你的身份执行；可以直接编辑；改成别的内容则作为对话发给 agent。

❯ /run rm -rf ./build          ← 已帮你填好，光标在末尾
```

此时你的选择：

| 你做的事 | 结果 |
|---|---|
| 直接按 **Enter** | 以**你的身份**执行这条命令（`/run` 人提交，绕过策略） |
| 用左右键**改一下**再 Enter | 执行改后的命令 |
| `Ctrl+U` 清行再 Enter | 什么都不执行（空行被跳过） |
| 把整行删掉，换成别的话 | 变成一条普通的对话消息发给 agent |

> 为什么预填的是 `/run ...` 而不是裸命令？因为裸命令会被当成「发给 agent 的话」，
> 加上 `/run` 才是「我自己要执行」。这条你随时可以编辑。

### 3.7 降级与错误

| 情况 | 表现 |
|---|---|
| 没有 shell integration（cmd.exe） | 状态/首屏显示 `detectedBy=heuristic`；`read` 退化为 idle 超时；功能不减，只慢 |
| 子进程吃掉 stdin 且不响应 | `/abort` 发 SIGINT，仍不行则 `pty.kill()` |
| 模型流式中断 | 保留已生成部分，标 `[interrupted]`，可继续 |
| 终端尺寸为 0（管道重定向） | 固定 120×30（`process.stdout.columns ?? 120`），并提示非 TTY |

---

## 4. 模块（只列名字，边界与契约归 `docs/architecture/05`）

实现全部落在 `src/cli/`：`repl.ts`（主循环 + 斜杠命令）、`input-router.ts`（chat ⇄ passthrough）、
`raw.ts`（raw mode / `Ctrl+]` 识别）、`print.ts`（本节 §3.5 的输出块）、`prompt.ts`（readline / 非 TTY 两套后端）。

> 目录契约、依赖规则、ARCH 测试见 [`architecture/05`](../architecture/05-project-structure.md)；
> 原计划的 `src/ui/` 与行数预算已过时（旧计划已从 docs 移除，可在 git history 查）。

## 5. 依赖

运行时只有 **2 个**：`node-pty`（PTY）+ `@xterm/headless`（屏幕模型）；开发依赖
`vitest` / `tsx` / `typescript` / `@types/node`。**刻意不引** SDK / Web 框架 / TUI 框架 /
state 库 / DI 容器（理由见 `AGENTS §5.7` 与 §13 决策记录）。

## 6. 样例会话

```
$ npm run dev
endpoint=…  model=…  key=****abcd  maxTokens=…  temperature=…
工作区：E:\HarnessWithTerminal\sandbox
终端 s_abc1234567 · shell=pwsh
会话 20261103-2231（记忆在 .harness/sessions/）
mode=share(共享) submit=agent danger=ask
mcp demo: connected · 6 个工具 · mcp-demo@0.1.0
输入 /help 看命令；Ctrl+T 或 /take 接管终端。

❯ 跑一下测试
● 助手
  好的，先跑 unit test。
▸ bash node --test
┌─[s_abc1234567]──────────────────────────────────────────────
 $ node --test
 ℹ pass 1
 ✗ fail 2
└─ exit 1
  有两个失败，我看看 app/calc.test.js 的断言。

❯ /take
（清屏并回放终端内容；窗口标题变为「已接管 s_abc1234567 · Ctrl+] 交还」）
 $ node --test --test-concurrency=1   ← 你直接在同一个 shell 里敲
 ...
（Ctrl+]）
⚡ 你把控制权交还了（s_abc1234567）
  你改成串行跑就过了，说明有测试相互污染。我把这个结论记下来了。
```

> 启动、接管、四种模式的实际使用说明在 [`usage/12`](12-usage.md)；演示脚本在
> [`demo/17`](../demo/17-runbook.md)。本文只定义「长什么样」。

---

## 7. 验收判据

### 7.1 M1 历史判据（2026-10 已验收，保留作回归口径）

1. `/run npm test` 能在共享 PTY 里执行，输出块带 `exit code`；
2. `Ctrl+T` 接管后能操作 `vim`，`Ctrl+]` 交回，事件流记录 `floor:preempted` 与 `floor:handback`；
3. `propose` 模式下危险命令被预填、可编辑、回车放行；事件流记录这次提交（`submit:src=human`）
   ——**当前实现没有单独的 `human_edit` / diff 事件**，人编辑后的整行就是最终命令；
4. `--mode=observe` 下 Agent 无法 `submit`，尝试时被拦并记 `guard_block`。

> M1 时 1–4 由**手工 26 用例**覆盖（[`testing/30`](../testing/30-acceptance-history.md)）；
> T9 另用「脚本化 provider + 真 PTY」把三条主链路放进 `npm test`
> （`test/e2e/scenarios.test.ts`），但**接管的前端渲染**（Ctrl+T 的按键、窗口标题、退格）
> 仍需真 TTY，属手工项。当前机制层基线是 **266 条单测**
> （[`testing/16`](../testing/16-verification.md)）与下面的 `npm run check`。

### 7.2 当前（M4）一键验收

```powershell
npm run check      # typecheck + 266 单测 + npm run term + npm run demo:check
npm run demo:check # 只跑 5 个演示 marker（无模型，~10s）
```

- `npm run check`：任一步失败即停；输出 `ALL CHECKS PASSED` 才算过（[`demo/17 §0.1`](../demo/17-runbook.md)）；
- M1–M4 的验收总表见 [`testing/30`](../testing/30-acceptance-history.md)，案例数据见 [`eval-cases`](../eval-cases.md)。

