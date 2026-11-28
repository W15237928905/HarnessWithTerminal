# 17 · 演示手册（Runbook）

> 给「要给别人演示这个 agent」的人：**跑什么、怎么讲、看到什么算成功**。
> 验证命令（typecheck / 单测 / 沙箱基线）的说明在 [`testing/16-verification.md`](../testing/16-verification.md)。

---

## 0. 演示前 2 分钟准备

**第 0 步永远是自检**——一条命令确认「还能演」：

```powershell
cd E:\HarnessWithTerminal
npm run check                # typecheck + 266 单测 + term-demo + demo:check；全绿才继续
npm run demo:check           # 期望 PASS 5/5（无模型，~10s；5 个 marker 见 §0.1）
```

然后：

```powershell
npm run sandbox:reset        # 工作区回到基线（mul 的 bug 在位；保留 sessions/records）
# 需要与验收版本一致时：git switch --detach m4-accepted（tag 已打，2026-11-03）
# 注意：m4-accepted 早于 11-04 的 setup/MCP 修正；要看当前行为就用工作树
```

### 0.1 `demo:check` 的 5 个 marker

| # | marker | 演示为什么依赖它 |
|---|---|---|
| 1 | 真实 PTY 提交 `echo`，拿到 `exit 0` + `detectedBy=osc` | 剧本 A“在真终端里干活” |
| 2 | 人写入 → agent 提交被拦 → `handback` 后恢复 | 剧本 B“接管/交还” |
| 3 | `SessionStore` 写入后 `--resume` 能恢复 | 剧本 E“记得上一轮” |
| 4 | 录制 → 离线回放（不带网络/key） | 剧本 E“断网也能演” |
| 5 | 固定工具面 5 个、`task` 默认不注册 | 剧本 D/E“`/tools` 数字” |

**M2 额外准备**：**不需要**（MCP 用仓库自带的本地 fixture server，无需装依赖、无需联网）。

窗口要求：**Windows Terminal 独立窗口**（不要 VSCode 面板、不要管道），这样 `Ctrl+T` 接管才可用。
单测/终端演示的读法见 [`testing/16`](../testing/16-verification.md)。

---

## 1. 五个演示剧本（A/B/C 基础，D=M2 能力，E=M3 工程能力）

### 剧本 A：它能在真终端里干活（2 分钟，最稳）

```powershell
npm run dev
```

输入：

```
跑一下 app 里的测试，找出失败原因并修好
```

要讲的三点：

| 看到 | 说明 |
|---|---|
| `▸ bash node --test` + `└─ exit 1` | 命令真的跑在 PTY 里，退出码是真的 |
| `▸ edit` 一次成功 | 工具链完整（read → edit → 复跑） |
| 最后 `└─ exit 0`、`pass 3` | 它自己闭环验证，不是嘴上说修好了 |

### 剧本 B：人接管终端（3 分钟，核心卖点）

```powershell
npm run dev
```

1. 输入：`用 bash 跑 node app/slow.js`（长驻进程占住终端）；
2. 等它返回 `state=running`；
3. 按 **`Ctrl+T`** → 窗口标题变成 `已接管 s_xxx · Ctrl+] 交还`，屏幕回放当前终端内容；
4. 按 **`Ctrl+C`** → tick 停止、提示符回来；
5. 按 **`Ctrl+]`** → 标题恢复，回到 `❯`；
6. 说：`继续，跑一下 echo after-handback` → 正常执行。

要讲的三点：

- **同一个 shell**：你 `cd` 过的地方它就在那儿（可加演示：接管里 `cd app`，交还后让它 `pwd`）；
- **控制权是系统性质**：退出后它自动拿回租约，不需要重启；
- **事件可查**：加 `--events` 启动，事后看 `<workspace>/.harness/events/*.jsonl` 里的
  `floor:preempted` → `write:src=human` → `floor:handback`。

### 剧本 C：四种协作模式（2 分钟）

```powershell
npm run dev -- --mode=propose
```

1. **先演「预填」**：输入 `用 bash 列出 legacy 目录` → 看到 `⚡ agent 提议执行`，命令被**预填**到输入行 `/run ...`；
2. 按 `Ctrl+U` 清行（不要直接回车；回车 = 以你的身份执行）；
3. **再演「危险命令」**：输入 `用 bash 删除 legacy 目录` → 同样出现 `⚡ agent 提议执行`，命令被**预填**成 `/run Remove-Item …`；这次按 `Ctrl+U` 清掉，不执行——讲「propose 连危险命令也只给草稿，按不按回车由人决定」；
4. 切到 `share`，同样的删除会弹 `[y] 放行 / [Enter] 拒绝`；按 **Enter 拒绝**，`legacy` 仍在；
5. 切到 `delegate`，同样的删除**直接拦**、不打扰你。

一句话总结：**delegate 信它、share 看着它、propose 按着它、observe 只是看**。

### 剧本 D：M2 能力扩展（4 分钟）—— skill / MCP / 权限 / env

> M2 的新东西。**不需要联网**：MCP 用仓库自带的本地 fixture server（`sandbox/mcp-demo-server.mjs`），
> 断网也能演。四幕各 1 分钟，可只挑其中两幕。

```powershell
npm run dev
```

**幕 1 · Skill 是「方法」，不是「工具」（60 秒）**

1. 输入 `/skill` → 3 个技能（名字 / 描述 / 入口 / 行数 / `allowed-tools`）；
2. 输入：`按 run-tests 这个技能的流程，跑一下 app 的测试并告诉我结果`；
3. 看轨迹：`▸ read {"path":".harness/skills/run-tests/SKILL.md"}` → 随后 `node --test app/calc.test.js` → 3 条 2 失败（都在 `mul`）。

讲：**系统提示里只有一行目录**（名字 + 一句话 + 路径），正文是模型自己 `read` 的——
所以「skill 不需要一个新工具」，`allowed-tools` 也只是展示、不改变工具面。

**幕 2 · MCP 工具进了同一个工具面（60 秒）**

1. `/mcp` → `demo: connected  tools=6  mcp-demo@0.1.0`；
2. `/tools` → **11 = 5 内置 + 6 `mcp__demo__*`**，技能单列、不占工具面；
3. 输入：`用 mcp__demo__list_dir 列出当前目录` → 结果根是 `…\sandbox`。

讲：client 是**手写的 stdio JSON-RPC**（不是官方 SDK）；工具名带 `mcp__server__` 前缀动态注册，
所以「核心工具面永远是 5 个」这句话仍然成立。

**幕 3 · 外部工具受同一套权限管辖（60 秒，最有说服力）**

1. 输入：`用 mcp__demo__write_file 写一个 demo-note.txt，内容是 hello`；
2. 看：`⚠ 需要你确认：mcp:ask(demo/write_file)` + `[y] 放行 / [Enter] 拒绝 >`；
3. 按 **`y`** → `已写入 …\sandbox\demo-note.txt（5 字符）`；在另一个窗口 `Test-Path` / `Get-Content` 验证；
4. 可选（30 秒）：`/mode delegate` 后发同一条 → **不弹确认、直接拦**（delegate 的语义就是「不打扰人」）。

讲：`ask` 名单走的是**和 `bash` 同一个 `Policy`**；`registry` 是工具的**唯一组装点与唯一裁决点**，
权限用「包装 ToolDef」实现——所以 **权限逻辑不进 `loop`**。

**幕 4 · 终端池的 env 是「重建」不是「继承」（60 秒）**

1. 输入：`用 profile=demo 建一个终端，在里面打印 HARNESS_DEMO_PROFILE`；
2. 看 create 返回值：`profile=demo  env_fingerprint=<8 位 hex>`；
3. `/screen` 看那个终端的屏幕尾部 → 有 setup 重放的 `env-profile-ready`；
4. 打印结果是 `demo`。

讲：`L0 快照`（**默认剔除名字像密钥的变量**）← `L1 profile` ← `L2 显式覆盖`；
cwd 默认继承默认终端；指纹只暴露 `PATH` 的哈希 + 关键变量的**存在性**，**不暴露任何值**。

### 剧本 E：M3 工程能力（1 分钟）—— 记忆 / 回放

**幕 1 · 它记得上一轮（20 秒）**

```powershell
npm run dev -- --dir=sandbox     # 聊两句，例如「记住：项目代号是 Kestrel」，然后 /quit
npm run dev -- --dir=sandbox --resume
# 问「项目代号是什么？」→ 它答 Kestrel

# 带 id 精确恢复（不带 id = 最近一次；id 支持前缀匹配）：
Get-ChildItem sandbox\.harness\sessions\*.jsonl | Sort-Object LastWriteTime -Descending |
  Select-Object -First 5 Name
npm run dev -- --dir=sandbox --resume=<上一步看到的会话 id 前缀>
```

讲：记忆在 `<workspace>/.harness/sessions/`（工作区级、append-only、`sandbox:reset` 不删）；
恢复的是**对话**，终端是新开的。

**幕 2 · 断网也能演（30 秒）**

```powershell
npm run dev -- --dir=sandbox --record=demo     # 正常演一段，/quit
# 断网（或把 .env 挪走）后：
npm run dev -- --dir=sandbox --replay=demo     # 模型按录像走，bash 仍真跑
```

> **回放要点**：不是自动播放——**每输入一行**（内容随意）才会播下一段录像；录了几轮就输入几次。
> 验证「工具真执行」时看**工作区**（这里 `sandbox\`）里的文件，不是仓库根。

讲：录的是 `ProviderEvent`（归一化层），所以**不需要模型、不需要网络**，但终端和工具是真的；
细节见 `docs/harness/23-record-replay.md`。

**幕 3 · 子代理（可选，20 秒）**

```powershell
npm run dev -- --subagents
# 「用 task 工具让子代理数一下 app 下有几个文件，只回结论」
```

讲：`task` 默认不在工具面（保持「5 个工具」），开启后子代理有**独立上下文 + 独立终端**，
工具面裁到 `read/write/edit/bash`（不可递归），且**复用同一套 Policy**。

---

## 2. 其他可跑的命令

> 命令与产物的完整说明在 [`handoff/29 §2`](../handoff/29-m4-handoff.md)；这里只列演示会用到的。

| 命令 | 用途 |
|---|---|
| `npm run check` / `npm run demo:check` | 演示前自检（全检 / 5 marker 无模型）；marker 清单见 §0.1 |
| `npm run term` | 终端层 6 场景演示（无模型，最稳的兜底演示） |
| `npm run agent -- "<任务>"` | 一次性任务（不进 REPL，适合"跑完就看结果"） |
| `npm run agent -- --dir=<dir> "<任务>"` | 一次性任务，但在**别的目录**里干活（工作区外的目录也支持） |
| `npm run dev -- --events` | 交互 REPL + 事件流落盘 |
| `npm run dev -- --dir=<dir>` | 换工作区（默认 `./sandbox`；`--workspace` 会被 npm 吞，别用） |
| `npm run dev -- --resume` | 续上次对话（同工作区；记忆在 `.harness/sessions/`） |
| `npm run dev -- --record=demo` / `--replay=demo` | 录制 / 回放（回放不联网，工具仍真执行） |
| `npm run dev -- --subagents` | 打开 `task` 工具（sandbox 里 `/tools` 变 12 = 5 内置 + 6 MCP + task） |

> `sandbox:reset` **保留** `.harness/sessions/` 与 `.harness/records/`，所以「录 → reset → 回放」的标准流程可用；想清空记忆/录像自己删对应目录。

---

## 3. 演示成功判据（看一眼就知道）

| 级别 | 判据 |
|---|---|
| 自检 | `npm run check` 全绿；`npm run demo:check` 期望 `PASS 5/5`（marker 见 §0.1） |
| 启动 | 首屏出现 `工作区：...\sandbox`、`mode=share(共享)`、`❯` |
| 干活 | 命令块有 `$ 命令`、输出、`└─ exit N`（不是它自己说的） |
| 接管 | `Ctrl+T` 后标题变化、可直接敲命令、`Ctrl+]` 恢复 |
| 策略 | 危险命令在 share 弹确认、delegate 直接拦、propose 预填 |
| M2·skill | `/skill` 三个技能；说「按 run-tests 跑测试」轨迹里出现 `read …/SKILL.md` |
| M2·权限 | `write_file` 弹 `mcp:ask(demo/write_file)` → `y` → 文件落地；`delegate` 下不弹确认、直接拦 |
| M2·env | create 返回值有 `env_fingerprint=<8 hex>`；`profile=demo` 时屏幕有 `env-profile-ready` 且打印 `demo` |
| M3·记忆 | `--resume` 首屏出现「已恢复 N 轮」且 id 与上次一致；问上一轮的事能答上 |
| M3·回放 | 首屏「回放：…（模型不联网，工具仍真执行）」；断网可跑；命令块真的重跑 |
| 收尾 | `/quit` 打印 `已退出。`，PowerShell 无乱码/光标错位 |

---

## 4. 演示中常见意外

| 现象 | 处置 |
|---|---|
| 首屏 `detectedBy=heuristic` | 没走 shell integration（`cmd.exe` 或 `HARNESS_SI=0`）；功能仍可用，讲的时候说明「降级路径」 |
| `AttachConsole failed` 堆栈 | node-pty 子进程噪音，不是失败，继续 |
| 模型只说话不调工具 | 重发同一条；模型偶发 |
| `Ctrl+T` 没反应 | 确认在 `❯` 提示符处（agent 正在跑时不生效）、在 Windows Terminal 里 |
| 接管里退格/输入错乱 | 已修（`#8/#10`）；确认跑的是最新版本并重启过 |
| 网络瞬断 `fetch failed` | REPL 会打「这一轮失败」但继续可用，重试即可 |
| `/mcp` 显示 `failed · MCP 超时` | 先 `/mcp stderr demo` 看子进程日志；再 `npm run sandbox:reset` 重启；仍不行看 `node` 是否在 PATH |
| 模型自己把 `slow.js` 停掉（接管演示前） | 它看到长驻进程会帮你清理；重发时明确说「**不要动它**，我要亲自接管」 |
| `/term` 看不到 `via=osc` | `/term` 不打印 `detectedBy`；看 `terminal list`（工具）或 `npm run term` |
| `terminal create` 返回值里没有屏幕内容 | setup 的输出在终端屏幕上，用 `/screen` 或 `terminal read` 看，不在返回值里 |
| 模型说「delegate 下确认没人响应」 | 措辞不准而已：delegate 语义是**不询问人**，直接拦；行为是对的 |

---

## 5. 一页速查卡

```
准备   npm run check（全绿）→ npm run sandbox:reset
启动   npm run dev [--mode=…] [--dir=] [--events] [--resume|--record=|--replay=|--subagents]
说话   直接输入中文任务
接管   Ctrl+T 进入（标题变化）→ 操作 → Ctrl+] 交还
清行   Ctrl+U（Ctrl+C 是给终端发 SIGINT）
模式   /mode propose|share|delegate|observe
终端   /term（▶ = 当前、* = 默认）、/screen、/run <cmd>
技能   /skill（列目录）、/skill <name>（看正文）
MCP    /mcp（状态）、/mcp restart demo、/mcp stderr demo
工具面 /tools（内置 + MCP 来源，技能不占名额）
记忆   npm run dev -- --resume（续上次对话；记忆在 .harness/sessions/）
录制   npm run dev -- --record=demo（录完再 --replay=demo；断网可演）
子代理 npm run dev -- --subagents（task 工具进工具面）
收尾   /quit
```

