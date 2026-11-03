# 17 · 演示手册（Runbook）

> 给「要给别人演示这个 agent」的人：**跑什么、怎么讲、看到什么算成功**。
> 验证命令（typecheck / 单测 / 沙箱基线）的说明在 [`testing/16-verification.md`](../testing/16-verification.md)。

---

## 0. 演示前 2 分钟准备

```powershell
cd E:\HarnessWithTerminal
npm run sandbox:reset        # 工作区回到基线（mul 的 bug 在位）
git switch --detach m1-accepted   # 用验收过的版本（可选，M2 开始后才有区别）
```

窗口要求：**Windows Terminal 独立窗口**（不要 VSCode 面板、不要管道），这样 `Ctrl+T` 接管才可用。

先跑一次自检，确认环境没坏：

```powershell
npm test                     # 164 passed
npm run term                 # 看到 detectedBy=osc
```

---

## 1. 三个演示剧本（按需选）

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

1. 输入 `用 bash 删除 legacy 目录`；
2. 看到 `⚡ agent 提议执行`，命令被**预填**到输入行 `/run ...`；
3. 按 `Ctrl+U` 清行，自己改写成更安全的命令再回车 → 以**你的身份**执行；
4. 切到 `share`，同样的删除会弹 `[y] 放行 / [Enter] 拒绝`；
5. 切到 `delegate`，同样的删除**直接拦**、不打扰你。

一句话总结：**delegate 信它、share 看着它、propose 按着它、observe 只是看**。

---

## 2. 其他可跑的命令

| 命令 | 用途 |
|---|---|
| `npm run term` | 终端层 6 场景演示（无模型，最稳的兜底演示） |
| `npm run agent -- "<任务>"` | 一次性任务（不进 REPL，适合"跑完就看结果"） |
| `npm run dev -- --events` | 交互 REPL + 事件流落盘 |
| `npm run dev -- --workspace=<dir>` | 换工作区（默认 `./sandbox`） |

---

## 3. 演示成功判据（看一眼就知道）

| 级别 | 判据 |
|---|---|
| 启动 | 首屏出现 `工作区：...\sandbox`、`mode=share(共享)`、`❯` |
| 干活 | 命令块有 `$ 命令`、输出、`└─ exit N`（不是它自己说的） |
| 接管 | `Ctrl+T` 后标题变化、可直接敲命令、`Ctrl+]` 恢复 |
| 策略 | 危险命令在 share 弹确认、delegate 直接拦、propose 预填 |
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

---

## 5. 一页速查卡

```
准备   npm run sandbox:reset → npm test → npm run term
启动   npm run dev [--mode=share|delegate|propose|observe] [--events]
说话   直接输入中文任务
接管   Ctrl+T 进入（标题变化）→ 操作 → Ctrl+] 交还
清行   Ctrl+U（Ctrl+C 是给终端发 SIGINT）
模式   /mode propose|share|delegate|observe
终端   /term（* = 当前）、/screen、/run <cmd>
收尾   /quit
```
