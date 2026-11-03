# 03 · 终端分层：复用什么，自己实现什么

> 回答两个问题：**「Terminal + PTY + Shell」三层里我们做哪一层？** 以及 **有哪些能直接复用的成熟实现？**
> 结论：**VS Code 其实是 5 层（+1 条旁路），我们只实现第 4 层「终端服务/会话层」，其余全部复用。**
> 而且——**VS Code 判断「命令什么时候结束」不是靠猜，是靠 shell integration（OSC 633）**。这是本方案里最重要的一条可复用机制。

---

## 0. 一句话答案

| 层 | 谁做 |
|---|---|
| Shell | **复用**（操作系统：pwsh / bash，不碰） |
| PTY | **复用**（`node-pty`，它包了 Windows ConPTY 与 Unix forkpty） |
| 终端核心（VT 解析 + 缓冲 + 光标） | **复用**（`@xterm/headless`，就是 xterm.js 的 core） |
| 渲染 | **自己写**（但只是「把 buffer 渲染成文本行」，不是像素渲染） |
| **终端服务 / 会话编排** | **自己写 ← 课题的创新层就在这** |
| Shell integration（旁路） | **复用 VS Code 的脚本（MIT）+ 自己写 OSC 解析** |

> 一句话：**我们不重写终端，我们写的是终端的「会话语义」——谁在操作、做到哪一步、人怎么插进来。**

---

## 1. VS Code 实际上是 5 层，不是 3 层

| # | 层 | VS Code 的实现 | 职责 |
|---|---|---|---|
| 1 | Shell | bash / zsh / fish / pwsh | 真正执行 |
| 2 | PTY | `node-pty` → ConPTY / `forkpty`，**跑在独立的 `ptyHost` 进程里** | 伪终端，隔离崩溃 |
| 3 | 终端核心（emulator） | **xterm.js core**：VT 解析、环形缓冲、光标、alt-screen、宽字符 | 字节流 → 屏幕状态 |
| 4 | **终端服务 / 会话编排** | `TerminalInstance` / `TerminalProcess` / 命令检测 / 装饰 / 导航 | 生命周期、命令边界、cwd、exit code、attach |
| 5 | 渲染 | xterm.js DOM / WebGL renderer | 画到屏幕 |
| — | 旁路：shell integration | `shellIntegration-{bash,zsh,fish}.sh` / `shellIntegration.ps1`，注入到 shell 启动流程 | 让 shell 主动发 `OSC 633` 标记 |

**关键认知：第 3 层（VT 解析）是地狱，第 4 层（编排）才是产品差异所在。** 前者有 20 年积累的坑（Unicode 宽字符、双宽 emoji、alt-screen、bracketed paste、CSI 中间字节……），后者是「谁在执行什么」的语义问题。

---

## 2. 我们只实现第 4 层

```
Shell（复用 OS）
  ↕
PTY（复用 node-pty）
  ↕
ScreenModel（复用 @xterm/headless）  ← 字节流变屏幕
  ↕
┌──────────────────────────────────────────┐
│  会话编排（自己写，实际在 src/terminal/）  │
│   ├─ session.ts    TerminalSession 门面    │
│   ├─ manager.ts    生命周期（资源集合）     │
│   ├─ osc.ts        解析 OSC 633/133         │
│   ├─ state.ts      两级输入检测             │
│   ├─ floor.ts      持有者 / 租约 / 抢占     │
│   ├─ events.ts     带 seq 的全量事件        │
│   └─ env.ts        L0–L2 环境模型           │
└──────────────────────────────────────────┘
  ↕
cli/（自己写，纯 CLI，无 TUI 框架）
harness/ 的策略（CommandGuard / 四档模式）经 BeforeSubmit 钩子注入，不放进终端层
```

> **实际命名**：v1.0 原图叫 `TerminalBroker`，落地为 `TerminalManager` + `TerminalSession`
> （见 [05 §2.2](05-project-structure.md)、[08](08-terminal-model.md)）；`CommandGuard` 在 `harness/guard.ts` + `policy.ts`，
> 通过 `BeforeSubmit` 注入——这正是「机制在终端、策略在 harness」。
> 原图的 `PromptDetector` 不是一个独立类，两级检测落在 `state.ts`（shell 级 OSC 状态机 + 进程级启发式）。

**分工判据：能买到成熟实现的（VT 解析、平台 PTY 差异、协议注入）一律复用；只有在「人机共享一个会话」这件事上没有任何成熟实现，所以自己写。**

---

## 3. 可直接复用的清单

| 用途 | 项目 | 许可 | 用法规格 |
|---|---|---|---|
| PTY | [`node-pty`](https://www.npmjs.com/package/node-pty) 1.1.0 | MIT | `npm i`，**自带 win32-x64 预编译**（已在你这台机器验证） |
| PTY 备选 | `@homebridge/node-pty-prebuilt-multiarch` 0.15 | MIT | 若某平台缺预编译时替换 |
| VT 解析 + 缓冲 | [`@xterm/headless`](https://www.npmjs.com/package/@xterm/headless) 6.0.0 | MIT | `new Terminal({cols,rows})` + `term.write(chunk)` |
| 屏幕快照 | `@xterm/addon-serialize` 0.14（**未引入**） | MIT | 快照直接从 buffer 取行文本（`translateToString`）；依赖清单只允许 `node-pty` + `@xterm/headless`（AGENTS §5） |
| **shell integration 脚本** | VS Code 内置脚本 | **MIT**（文件头明确写着） | 见 §4.5，可 vendor；**实际不 vendor**，运行时用 `code --locate-shell-integration-path` 定位 |
| 协议规范 | OSC 633（VS Code）/ OSC 133（FinalTerm）/ OSC 1337（iTerm2） | 公开 | 自己写解析（~150 行） |

**已在你机器上确认可用**（不是推测）：

```
code --locate-shell-integration-path pwsh
→ c:\Program Files\Microsoft VS Code\...\terminal\common\scripts\shellIntegration.ps1
```

本机现有脚本（v1.0 曾规划复制进仓库 `vendor/shell-integration/`；**实际不 vendor**——`pty.ts` 运行时定位并注入，结果缓存）：

| 文件 | 大小 |
|---|---|
| `shellIntegration.ps1` | 28 KB |
| `shellIntegration-bash.sh` | 14.6 KB |
| `shellIntegration-rc.zsh` | 10.8 KB |
| `shellIntegration.fish` | 8.1 KB |

文件头版权声明：

```
Copyright (c) Microsoft Corporation. All rights reserved.
Licensed under the MIT License. See License.txt in the project root for license information.
```

> **合规做法**：vendor 时保留文件头，在仓库 `NOTICE` 里注明来源与版本；不要删版权注释。这一点写进论文「实现说明」反而显得规范。

---

## 4. 关键发现：VS Code 靠 OSC 633，不靠 idle 猜

这是本次调研最重要的一条。VS Code 官方文档《Terminal Shell Integration》明确列出了它注入的自定义转义序列：

### 4.1 协议内容

| 序列 | 含义 |
|---|---|
| `OSC 633 ; A ST` | **提示符开始**（prompt start） |
| `OSC 633 ; B ST` | **提示符结束**（prompt end）→ shell 在这里等你输入 |
| `OSC 633 ; C ST` | **命令即将执行**（pre-execution） |
| `OSC 633 ; D [; <exitcode>] ST` | **执行结束**，可带退出码 |
| `OSC 633 ; E ; <commandline> [; <nonce>] ST` | **明确告知完整命令行**（含转义规则，nonce 用于防伪造） |
| `OSC 633 ; P ; Cwd=<path> ST` | 当前工作目录 |
| `OSC 633 ; P ; IsWindows=True ST` | 是否 Windows 后端（ConPTY/winpty） |
| `OSC 633 ; P ; HasRichCommandDetection=True ST` | 是否具备富命令检测 |

同时兼容 **FinalTerm 的 OSC 133 A/B/C/D** 与 **iTerm2 的 OSC 1337 CurrentDir / SetMark**。

支持情况（官方原文）：
> Linux/macOS: bash, fish, pwsh, zsh；**Windows: Git Bash, pwsh**。
> `cmd.exe` **不在支持列表** —— 我们正好要处理这个缺口。

### 4.2 对我们意味着什么

命令边界这件事，从「启发式猜」变成「事件驱动」：

```ts
type SessionState =
  | { kind: 'prompt';  cwd?: string }                 // 收到 B：等你敲
  | { kind: 'running'; command: string; since: number }// 收到 C（+E）
  | { kind: 'done';    exitCode?: number }             // 收到 D
```

- `isWaitingForInput`（shell 层）= 最近一次是 `B` 且之后没有 `C`。
- `command` 的精确文本来自 `E`，**不用从屏幕上扒**（屏幕上扒会被换行、颜色、PSReadLine 重绘搞乱）。
- `exitCode` 来自 `D`，**这是 agent 判断「测试挂了没」最可靠的信号**。

### 4.3 但要分两级：shell 层 vs 进程层

`OSC 633` 只告诉你 **shell** 在干什么。命令在跑的时候，stdin 归子进程（`vim`、`ssh`、`psql`、`git rebase -i`），这些程序**不会**发 OSC。所以：

| 级别 | 判据 | 用途 |
|---|---|---|
| **shell 级**（准） | OSC 633 状态机 | 命令开始/结束/退出码/cwd |
| **进程级**（启发式） | 静默时长 + 光标位置 + 末行模式（`[y/N]`、`Password:`、`Continue?`）+ 屏幕未变化 | 判断「子进程是不是在等人」 |

**这两级合起来才是完整的 detector**，也是我们比「只靠 idle 猜」的实现更可靠的地方。

### 4.4 Windows / ConPTY 的坑（官方承认）

> 「Windows 使用 ConPTY……它需要兼容 Windows Console API，因此 pty 会对渲染做特殊处理，**导致标识命令的 shell integration 序列在终端 buffer 里可能位置错乱**。当命令装饰跳动时，通常是命令执行完之后 VS Code 的启发式介入了。」

对我们的启示（一条架构决策）：

> **不要依赖「OSC 序列在 buffer 里的位置」，只依赖「事件到达的顺序」。**

因为我们是**在字节流上解析**（喂给 xterm 之前/同时），而 VS Code 是在 **buffer 里找标记**。前者天然不受 ConPTY 重绘错位影响。这是「自己实现第 4 层」带来的一个真实技术优势，可以写进论文。

### 4.5 注入方式

三种，按可靠性排序：

1. **VS Code 脚本 + 环境变量**：把 `shellIntegration.ps1` vendor 进仓库，启动时 `-NoExit -Command ". <path>"`；bash 用 `--rcfile` 指向包装脚本。**最快可用。**
2. **自己写最小注入**：pwsh 包装 `function prompt {}`；bash 用 `PROMPT_COMMAND` + `DEBUG` trap。约 100–150 行/种 shell，完全自主，论文可写成「自己实现的 shell integration」。
3. **setUp 在 shell 的 rc 里**，但用户环境不可控，不推荐默认。

**建议**：默认路线 1，把路线 2 作为「论文里的参考实现」写一节，时间富余再替换。
注意 VS Code 脚本里有 `$TERM_PROGRAM == "vscode"` 之类的判断，若 vendor 需改成一个自己的标识（MIT 允许修改，保留声明即可）。

> **实际落地（M1，2026-10-30 验证）**：走的是**路线 1 的变体**——不把脚本复制进仓库，
> 而是启动时用 `code --locate-shell-integration-path pwsh` 定位 VS Code 安装内的脚本并注入（结果缓存）；
> `HARNESS_SI=0` 可强制关闭，缺 `code` 或 `cmd.exe` 时自动降级为启发式。见 [AGENTS §3](../../AGENTS.md)、`src/terminal/pty.ts`。

### 4.6 已在本机验证（2026-10-30）

不是推测，已跑通（**默认就注入 shell integration**；想对比启发式时用 `--no-si`）：

```powershell
npm run term
npm run term -- --no-si   # 强制启发式，对比两条路径
```

输出关键行：

```
shell integration: c:\Program Files\Microsoft VS Code\...\shellIntegration.ps1
[echo]        state=prompt  detectedBy=osc  exit=0
[waiting]     state=running detectedBy=osc  exit=-
最终状态: state=prompt detectedBy=osc waitingForInput=true
shell integration 已生效（检测来源为 OSC）
```

结论：

1. **VS Code 的 `shellIntegration.ps1` 可以脱离 VS Code 使用**，只需 `pwsh -NoExit -Command ". <脚本路径>"`。
2. `detectedBy=osc` 说明序列确实出现在 PTY 字节流里，且被我们的 `osc.ts` 解析到。
3. `exit=0` 说明 **`OSC 633;D` 的退出码拿到了**——agent 判断「测试过没过」不用再猜。
4. 未注入时同一套代码自动降级为 `detectedBy=heuristic`，演示与单测都不受影响。

这条验证把 P1 阶段（原本的最大风险）降成了常规工作。

---

## 5. 最终「复用 vs 自研」结论表

| 能力 | 决策 | 理由 |
|---|---|---|
| Shell 进程 | 复用 | 无可替代 |
| PTY / ConPTY | 复用 `node-pty` | 平台差异 + 原生绑定，自己写不值 |
| VT 解析、缓冲、光标、宽字符、alt-screen | 复用 `@xterm/headless` | **20 年坑，自己写必翻车** |
| 屏幕快照 | 自研（读 buffer 行文本） | 不引入 `addon-serialize`（依赖清单固定为 `node-pty` + `@xterm/headless`） |
| 渲染到 CLI | 自研（文本层） | 我们不是图形终端，只需把 buffer 变 `string[]`；无 TUI 框架（见 04） |
| shell integration 脚本 | 复用（MIT）+ 可选自研最小版 | 省 2 周 |
| OSC 633/133 解析 | 自研（~150 行） | 极简，且是后续一切语义的基础 |
| **会话状态机 / 命令边界** | **自研** | 复用协议，但状态机是我们的 |
| **两级输入检测** | **自研** | 论文里的设计点之一 |
| **FloorControl / 抢占 / 事件化** | **自研** | 课题核心 |
| **CommandGuard（submit 前）** | **自研** | 课题核心 |
| 独立 ptyHost 进程隔离 | **不做** | 单进程够用，写进「简化」 |

---

## 6. 对 02 计划的增量（模块与工期微调）→ **已落地，路径以实际为准**

| v1.0 计划文件 | 实际落地 | 说明 |
|---|---|---|
| `src/broker/osc.ts` | `src/terminal/osc.ts` | 增量 OSC 扫描器（633 + 133 + 1337），输出 `OscEvent[]` ✅ |
| `src/broker/session-state.ts` | `src/terminal/state.ts` | `prompt / running / done` 状态机 + 命令边界事件 ✅ |
| `src/broker/prompt-detect.ts` | **并入 `state.ts`** | 进程级启发式（`inferWaitingForInput`）不再单列文件 ✅ |
| `vendor/shell-integration/*` | **不 vendor** | 运行时定位 VS Code 脚本（见 §4.5） ✅ |

P1（W3–W5）实际任务顺序：

1. `pty.ts` + `screen.ts`
2. **`osc.ts` + `state.ts`** ← 先于启发式
3. `state.ts` 内的进程级启发式
4. **`bash` + `terminal` 两工具**（v1.0 写的 `term.*` 四工具未采用，见 [06](../harness/06-tool-surface.md)）

**这不是加工作量，是减工作量**：有了 OSC，`read({until:'prompt'})` 不必再靠「静默 400ms」猜，多数场景直接等事件。

---

## 7. 论文里怎么写这段（可直接用）

> 本系统不重新实现终端仿真。终端仿真（VT 解析、缓冲、宽字符、备用屏）与伪终端抽象分别复用 xterm.js 的 headless 实现与 node-pty，二者均为工业级成熟组件，自研风险与收益不成比例。
> 我们实现的层次是**终端服务层**：会话生命周期、人机共享下的控制权仲裁、命令边界与输入状态的判定、以及面向模型的事件化表示。
> 其中「命令边界」的可靠性来自 Shell Integration 协议（OSC 633 / OSC 133）而非轮询启发式；由于本系统在字节流层解析该协议，不依赖标记在屏幕缓冲中的位置，因此在 ConPTY 重绘导致标记错位的环境下仍然稳定。

这段话把「用了别人的东西」变成了「有依据的工程取舍」，是这个毕设最容易得分的一节。
