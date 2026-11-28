# 12 · 使用手册（How to use this agent）

> 面向使用者。想改代码/接手项目看 `AGENTS.md`；想懂设计取舍看 `docs/00`–`docs/11`。
> 这一篇只回答：**怎么启动、怎么说话、怎么接管、四种模式分别什么时候用。**
> 脚本与参数的完整清单以 [`脚本参数速查.md`](../脚本参数速查.md) 为准；本篇只保留使用流程所需的最少参数。

---

## 1. 30 秒理解它是什么

它不是一个聊天窗口，而是一个**在你终端里干活的 agent**：

```
你输入一句话  →  agent 决定跑什么命令  →  命令打在一个「真实的 shell」里
                      ↑                          │
                      └──── 你随时可以和它抢这个 shell ────┘
```

三个关键点，决定了它和其他 agent 用起来的区别：

1. **它跑命令的终端是持久的**：`cd` 过去就一直在那儿，环境变量不会丢（不用写 `cd x && y`）。
2. **那个终端你也能用**：按 `Ctrl+T` 就能接管，敲的每个字节直达同一个 shell。
3. **谁在按回车是可控的**：四种模式决定「agent 能否自己提交命令」——这就是 `/mode`。

---

## 2. 启动

```powershell
cd E:\HarnessWithTerminal
npm run dev
```

| 参数 | 说明 |
|---|---|
| `--mode=delegate\|share\|propose\|observe` | 启动时的协作模式，默认 `share` |
| `--dir=<dir>` | agent 的工作区（工具读写 + shell 的 cwd）；默认 `./sandbox`，缺失时自动创建 |
| `--events` | 把事件流落盘到 `<workspace>/.harness/events/*.jsonl` |
| `--resume[=<id>]` | 续上一次对话（省略 id = 最近一个会话；记忆在 `<workspace>/.harness/sessions/`） |
| `--record=<name>` | 把模型事件录到 `<workspace>/.harness/records/<name>.jsonl` |
| `--replay=<name>` | 用录像回放：**不联网、不需要 key**；`bash`/MCP 仍真执行 |
| `--subagents` | 把 `task` 工具加入工具面（默认不加，保持「5 个工具」） |

⚠️ **必须在真正的 TTY 里跑**（推荐独立 Windows Terminal 窗口）。管道/重定向输入没有 raw mode，
接管与行编辑会降级；`cmd.exe` 能跑但没有 shell integration（`detectedBy=heuristic`，见 §15）。

启动后第一屏会显示：配置（key 已脱敏）、**工作区**、终端 id、会话 id、当前模式。看到 `工作区：...\sandbox` 就对了。

---

## 3. 工作区与安全边界

- 默认工作区是 `sandbox/`：一个带 bug 的小项目，随便折腾，坏了 `npm run sandbox:reset`；如果它不存在，启动时会自动创建。
- `read / write / edit` **只能**在工作区内读写（越界直接拒绝）。
- shell 的 cwd 初始在工作区；但 **bash 不是 OS 级沙箱**——guard 只有一条匹配 `cd ..` / `cd C:\` 形态的 `danger.cd-outside`（share 会问、delegate 直接拦），`Set-Location ..`、`cd..` 这类写法可绕过；写全路径同样能访问工作区外。
- 想换工作区：`npm run dev -- --dir=E:\my-project`。
- 把工作区指到项目根（`--dir=.`）会打印警告：agent 可能改到自己的源码。
- 已知边界：`terminal create` 的 `cwd` **未做工作区校验**（可在工作区外起 shell；M4/E3 曾加、M5 撤销——
  单点校验挡不住 `cd`）；`bash` 仍可用 `Set-Location C:\` 离开工作区——见上一条「bash 不是沙箱」。
  另外四档模式**只约束终端提交**，不约束 `read/write/edit`/MCP 工具面（矩阵见 `docs/harness/28 §6`）。
- **记忆与工作区绑定**：换 `--dir` = 换一份会话记忆；`sandbox:reset` 不会删记忆与录像。

---

## 4. 基本用法：直接说话

在 `❯` 后面用中文/英文说要做什么：

```
跑一下 app 里的测试，看看哪个挂了，然后修好
把 src 里所有 console.log 删掉
用 git 看看最近三次提交改了什么
起一个本地服务器，端口 3000，然后 curl 一下首页
```

它会：

- 先说话（流式输出，`● 助手` 下面是它的话）；
- 需要动手时显示 `▸ bash <命令>`，然后打印命令块：

```
┌─[s_xxx]──────────────────────────────────────────────
 $ node --test
 ℹ pass 1   ℹ fail 2
└─ exit 1
```

- 命令块里的 `exit N` 来自终端真实的退出信息，不是它自己说的。

退出：`/quit` 或 `Ctrl+D`。

---

## 5. 四种模式：`/mode` 到底在控制什么

> 模式的参数化定义与「模式 vs 工具面」的边界在 [`usage/04 §3.4`](04-cli-ux-spec.md) 与
> [`harness/28 §6`](../harness/28-tool-pipeline.md)；这里只讲**什么时候用哪个**。

**唯一的核心区别：agent 能不能自己按下回车。**

| 模式 | agent 能自己提交命令？ | 危险命令 | 适合什么 |
|---|---|---|---|
| `delegate` 委托 | ✅ 完全自主 | **直接拦**（不打扰你） | 信任它、只想看结果；或跑批处理 |
| `share` 共享 | ✅ 自主 | **问你**（放行/改写/拒绝） | 默认，日常使用 |
| `propose` 提案 | ❌ **每条都要你按回车** | 交给你 | 不确定它要干什么、想逐条过目 |
| `observe` 观察 | ❌ 完全不写 | 交给你 | 你自己操作，它只看屏幕给建议 |

### `/mode propose` 是做什么用的

一句话：**agent 负责想，你负责按回车。**

它解决的是「我信它的判断，但我不想让它自己就把命令跑出去」这个场景——比如：

- 第一次在一个陌生项目里让它动手；
- 要删文件、改配置这种不可逆操作；
- 你想顺手改一下它的参数（路径、端口、环境变量）。

**实际流程**：

```
你说：删除 build 目录
agent：▸ bash rm -rf build
       ⚡ agent 提议执行：rm -rf build
       已填入输入行：回车 = 以你的身份执行；可以直接编辑；改成别的内容则作为对话发给 agent。

❯ /run rm -rf build          ← 已经帮你填好，光标在末尾
```

此时你有四个选择：

| 你做的事 | 结果 |
|---|---|
| 直接按 **Enter** | 以**你的身份**执行这条命令（绕过所有策略） |
| 用左右键**改一下**再 Enter | 执行改后的命令，比如改成 `rm -rf build/*.tmp` |
| **Ctrl+U** 清掉这一行再 Enter | 什么都不执行（空行被跳过） |
| 把整行删掉，换成别的话 | 变成一条普通的对话消息发给 agent |

> `Ctrl+C` 在本实现里是「给终端发 SIGINT」，**不清输入行**；清行用 `Ctrl+U`。

> 为什么预填的是 `/run ...` 而不是裸命令？因为裸命令会被当成「发给 agent 的话」，
> 加上 `/run` 才是「我自己要执行」。这条你随时可以编辑。

### 什么时候用哪个

- 日常：`share`（默认）。
- 让它独立跑长任务、你只想知道结果：`delegate`。
- 危险/陌生/想逐条审：`propose`。
- 你自己操作、让它当顾问：`observe`。

切换：`/mode propose`，或启动时 `npm run dev -- --mode=propose`。`/mode` 不带参数会显示当前模式和可选项。

---

## 6. 接管终端（这是它和别的 agent 最大的不同）

agent 跑命令的那个 shell，你随时可以抢过来用。

| 操作 | 按键 |
|---|---|
| 进入接管 | **`Ctrl+T`**（等价 `/take`） |
| 退出接管 | **`Ctrl+]`** |

接管时：

- 屏幕会**清屏并回放当前终端内容**；提示放在**窗口标题**（`已接管 <id> · Ctrl+] 交还`），不占屏幕行——PTY 用绝对行号重绘，屏幕多一行就会导致退格跳行/虚影（缺陷 #10）；
- 你敲的**每个字节**直达那个 shell，并且**回显正常**（我们只转发字节，渲染由宿主终端完成）——方向键、`Ctrl+C`、`vim`、`ssh` 全部正常；
- 此时 agent 的控制权被抢占；它下一轮会被拒绝提交，并**知道**是你接管了。

退出接管时会**自动把控制权交还**给 agent（这一步很关键，不然 agent 会一直被 blocked）。

> 按键语义提醒：接管态里 **`Ctrl+C` = 给终端发 SIGINT**（中断正在跑的命令），
> **不清输入行**；要清行用 **`Ctrl+U`**。这和很多 REPL 的习惯不同，是本实现的有意取舍。

**典型用法**：agent 跑的命令卡在密码提示 / 确认框，或者参数写错了 ——
按 `Ctrl+T`，自己敲完，`Ctrl+]`，然后跟 agent 说「我处理好了，继续」。

> **G2 v1**：交还后，**下一次**普通任务的 prompt 会自动带一条中性 `[Human Intervention]` 通知（终端 id + 状态可能变化）；
> agent 是否 `terminal read` 由它自己决定。`runTurn` 执行期间无法中途接管，因此通知不会实时进入当前 loop
> （`Ctrl+C` 的 SIGINT 也只在下次任务通知）。见 [`32 §8`](../handoff/32-repo-improvements.md)。

接管里可以做的事就是 shell 能做的事：`cd`、`export`、改文件、`Ctrl+C` 停掉前台进程。

---

## 7. 斜杠命令全表

> 命令的**规格**（键位、输出块、提案形态）在 [`usage/04 §3`](04-cli-ux-spec.md)；这里只列怎么用。

| 命令 | 作用 | 例子 |
|---|---|---|
| `/run <命令>` | **以你的身份**在终端执行一条命令（不经过 agent/策略） | `/run node --test` |
| `/take` | 进入接管（等价 `Ctrl+T`） | `/take` |
| `/screen [n]` | 打印当前终端的快照（默认 40 行） | `/screen 80` |
| `/term` | 列出所有终端；`/term <id\|name>` 切换当前终端 | `/term t_build` |
| `/skill [name]` | 列出可用技能（名字/描述/入口/行数/目录内资源）；给名字则打印该技能正文 | `/skill run-tests` |
| `/mcp` | 列出 MCP server 的状态与工具数；`/mcp restart <name>` 重连；`/mcp stderr <name>` 看它的错误输出 | `/mcp restart demo` |
| `/tools` | 列出当前生效的工具面（内置 / mcp 来源）、MCP 状态、可用技能 | `/tools` |
| `/mode [name]` | 查看/切换协作模式 | `/mode propose` |
| `/send <文本>` | 向终端键入文本（不回车），适合回答 `y` | `/send y` |
| `/key <name>` | 发特殊键：`ctrl+c` `ctrl+d` `ctrl+z` `ctrl+l` `enter` `tab` `esc` `up` `down` `left` `right` `home` `end` | `/key ctrl+c` |
| `/abort` | 向终端发 SIGINT（中断正在跑的命令；事件流记 `interrupt`） | `/abort` |
| `/help` | 帮助 | `/help` |
| `/quit` | 退出（也会清理所有终端） | `/quit` |

---

## 8. 多终端

agent 自己会开新终端（`terminal create`），一般用于：

- 起一个长驻进程（dev server、watch），不占用主终端；
- 隔离环境（不同 `cwd` / 不同 shell）；
- 并行做两件事。

你可以：

```
/term                    # 看有哪些终端：▶ = 当前、* = 默认、名字、id、state、上次命令
/term t_server           # 切到那个终端
/screen                  # 看它的屏幕
/take                    # 进去操作，Ctrl+] 出来
```

agent 创建终端时你也可以看：它会先 `▸ terminal {"action":"create","name":"server"}`。

---

## 9. 危险命令与确认

内置 **21 条**命令规则（`src/harness/guard.ts` 的 `DEFAULT_RULES`：6 拒绝 / 12 需确认 / 3 只记录），分三级：

| 级别 | 行为 | 例子 |
|---|---|---|
| 拒绝 | 直接拦，任何模式都不问 | `rm -rf /`、`mkfs`、`shutdown`、`dd of=/dev/sda` |
| 需确认 | share 问你、delegate 直接拦 | `rm -rf ./build`、`git reset --hard`、`sudo`、`npm publish`、`curl ... \| bash` |
| 记录 | 只记录不拦 | 全局安装、docker、pip install |

**share 模式下被拦时会问你**：

```
⚠ 需要你确认：递归/强制删除
    rm -rf ./build
  建议改成：...
  [y] 放行 / [Enter] 拒绝 >
```

输入 `y` + 回车放行，直接回车拒绝。

**一个自动改写**：`git push --force` 会建议 `--force-with-lease`（更安全，不会覆盖别人的提交）。

---

## 10. 事件与回放（做实验/写论文用）

加 `--events` 启动，或 `npm run agent -- "..." --events`：

```
<workspace>/.harness/events/
├── __manager__.jsonl        # 终端创建/销毁
└── s_xxx.jsonl              # 每个终端的完整事件流
```

每行一个事件：

```json
{"seq":31,"at":...,"stream":"s_xxx","type":"osc","payload":{"kind":"command_start","code":633}}
{"seq":32,"at":...,"stream":"s_xxx","type":"state","payload":{"state":"running",...},"screenHash":"..."}
{"seq":55,"at":...,"type":"floor","payload":{"type":"preempted","owner":"human","reason":"cli-takeover"}}
{"seq":56,"at":...,"type":"submit","payload":{"src":"human","text":"npm test"}}
```

**「人接管过」在这份数据里是可查的**——这就是答辩/论文里那张时间线的数据来源。

---

## 11. 三个典型场景

### 场景 A：让它修 bug（日常）

```
你：跑一下 app 里的测试，找失败原因并修好
它：▸ bash node --test        → 1 passed, 2 failed (exit 1)
    ▸ read app/calc.js
    ▸ edit app/calc.js        （把 a + b 改成 a * b）
    ▸ bash node --test        → 3 passed (exit 0)
```

### 场景 B：接管救场（它的核心卖点）

```
它：▸ bash npm run dev
    （前台进程占着终端，它没法继续）
你：Ctrl+T            ← 接管
    自己 Ctrl+C 停掉它，改成 npm run dev -- --port 4000
    按 Ctrl+]
它：知道你接管过，接着往下做
```

### 场景 C：提案放行（不想让它自己乱删）

```
你：/mode propose
你：把临时文件清理掉
它：▸ bash rm -rf ./*.tmp
    ⚡ agent 提议执行：rm -rf ./*.tmp
    ❯ /run rm -rf ./*.tmp      ← 你把它改成 rm -rf ./build/*.tmp 再回车
```

---

## 12. 已知限制（先别当 bug 报）

| 限制 | 说明 |
|---|---|
| 接管只能在 `❯` 提示符处触发 | agent 正在跑时按 `Ctrl+T` 不生效；先等它这一轮结束（`Ctrl+C` 只会中断终端里的命令，**不会结束这一轮**） |
| `/key`、`/abort` 不转移控制权 | 只发按键 / SIGINT，不调用 `preempt`；只有 `write`/`submit`（`/send`/`/run`）与 `/take` 会改变 floor owner |
| `Ctrl+C` 只停终端命令，不停模型流 | 打断模型生成还没做 |
| propose 下危险命令**也会预填** | `policy.beforeSubmit` 先判模式、再走 guard；propose 下所有命令都返回 `mode:propose` 并预填，**执行与否由你按回车决定** |
| `--replay` 回放要手动触发 | 每输入一行才播下一段录像（录像不含请求体）；录了几轮就输入几次 |
| **`npm run dev` 里 `Ctrl+C` 不退出 REPL** | 被 readline 拦截并转发给终端（停当前命令），REPL 继续；退出用 `/quit` 或 `Ctrl+D`。一次性模式（`npm run agent` / `npm run term`）按 `Ctrl+C` 才会直接结束进程 |
| bash 不是 OS 级沙箱 | 见 §3；真正隔离需要容器 |
| 非 TTY 没有行编辑/接管 | 管道输入时退化成逐行读取，设计如此 |
| `/attach` / `/popout` 第二窗口 | **已决定不做**（T21 砍，见 `docs/handoff/29-m4-handoff.md §3 D1`）；看别的终端用 `/screen` |
| 四档模式**只管终端提交** | `observe` / `propose` 下 agent 仍能 `read`/`write`/`edit`/调 MCP 工具（实测见 `docs/eval-cases.md §4`）；矩阵与设计见 `docs/harness/28 §6–§7` |
| 记忆按**工作区**隔离（M3） | 换 `--dir` 就换一份记忆；`--resume` 只恢复对话，**终端是新开的** |
| 压缩对屏幕**不可见**（M3） | 只压「喂给模型」的那份；落盘与 `--resume` 仍是完整历史 |
| `--replay` 时**工具仍真执行**（M3） | 录像里的写/删会真的发生；回放前先 `npm run sandbox:reset` |
| 子代理单层、串行、只回结论（M3） | 不可递归；途中不能插话；看不到它的中间轨迹 |

---

## 13. M3 新能力：记忆 / 压缩 / 子代理 / 录制回放

### 13.1 续上上一次对话

```powershell
npm run dev -- --resume          # 最近一个会话
npm run dev -- --resume=20261103-172309   # 按 id 前缀
```

记忆在 `<workspace>/.harness/sessions/<id>.jsonl`（meta + 每轮完整 messages，append-only）；
`sandbox:reset` **不会删**它。首屏会显示「已恢复 N 轮」。

### 13.2 长会话自动压缩

超过 60 条消息时，喂给模型的会裁到最近 40 条（在开头加一行「已省略 N 条较早的对话」）。
**不调模型、不改落盘**，纯确定性截断。屏幕上看不到，属正常。

### 13.3 子代理（`task`）

```powershell
npm run dev -- --subagents
# 然后：「用 task 工具让子代理数一下 app 目录有几个文件，只回结论」
```

`task` 默认不在工具面（保持 5 个内置工具）；开启后 `/tools` 会多 1 个
（默认 sandbox 里还挂着 demo MCP server：5 内置 + 6 MCP + `task` = 12）。
子代理有自己的对话与自己的终端，主会话只看到一行 `▸ task` 和最终结论。

### 13.4 录制 / 回放（断网兜底）

```powershell
npm run dev -- --record=demo     # 录一段 → /quit
npm run sandbox:reset            # 可选：让现场与录制时一致（录像不会被删）
npm run dev -- --replay=demo     # 回放：不联网、不需要 key
```

回放只替换**模型**：`bash`/MCP 仍真执行（所以命令会真的跑）。原理与代码解析见 [`docs/harness/23`](../harness/23-record-replay.md)。

> 回放**不是自动播放**：每输入一行（内容随意）才会播下一段录像；录了几轮就输入几次。
> 验证工具真执行时看**工作区**里的文件（`--dir` 指向哪就在哪）。

---

## 14. M4 交付层：自检 / 指标 / 案例走查

M4 没有新增 agent 能力，只加了三类「可重复演示 / 可量化」的工具。**命令细节与产物说明以
[`handoff/29`](../handoff/29-m4-handoff.md) 为准**，这里只写什么时候用：

| 命令 | 什么时候用 | 一句话 |
|---|---|---|
| `npm run check` | 改完代码 / 演示前 | typecheck + 280 单测 + `npm run term` + `npm run demo:check`，失败即停 |
| `npm run demo:check` | 1 分钟自检（无模型，~10s） | 5 个演示 marker：真 PTY / 接管 / 记忆 / 回放 / 工具面（清单见 [`17 §0.1`](../demo/17-runbook.md)） |
| `npm run metrics` | 想要运行数据 | 离线解析 `<workspace>/.harness/` 出指标表；`--out=metrics.csv` 落盘，不改运行时 |
| `npm run eval` | 写论文「评估」章 | 3 任务 × 4 模式 = 12 组走查；数据与结论见 [`eval-cases`](../eval-cases.md) |

> 答辩前的推荐顺序：`npm run check` → `npm run demo:check` → 按 [`demo/17`](../demo/17-runbook.md)
> 的五剧本走一遍。`npm run eval` 会产生真实模型调用（费用与时间都比前两条高）。

---

## 15. 排错

| 现象 | 原因 / 处理 |
|---|---|
| 卡在 `❯` 不动 | 先 `Ctrl+C`；还不行就 `/screen` 看终端是不是在等输入 |
| 终端里等密码/确认 | agent 一般会自己答；答不了就 `Ctrl+T` 自己来 |
| 启动显示 `detectedBy=heuristic` | 没有 shell integration（`cmd.exe` 或设了 `HARNESS_SI=0`），功能不减，只是命令边界靠推测 |
| 退出后终端乱码 | raw mode 没恢复（异常退出）。新开一个终端窗口即可；正常 `/quit` 不会 |
| 提示 `工作区：...\sandbox` 但你想改别的项目 | `npm run dev -- --dir=<你的目录>` |

---

## 16. 一页速查

```
启动        npm run dev [--mode=share] [--dir=] [--events]
            [--resume] [--record=] [--replay=] [--subagents]
自检        npm run check（全绿）/ npm run demo:check（5 marker，无模型）
退出        /quit 或 Ctrl+D
接管        Ctrl+T  →  Ctrl+]         （= /take）
执行命令    /run <cmd>                 （以你的身份）
看屏幕      /screen [n]
终端        /term  /term <id>
模式        /mode [delegate|share|propose|observe]
提案模式    agent 提议 → 命令预填在输入行 → 回车执行 / 编辑 / 换掉
中断        /abort 或 Ctrl+C（接管中直接 Ctrl+C）
恢复沙箱    npm run sandbox:reset
```

---

## 17. 想系统验收？看测试计划

[docs/testing/30-acceptance-history.md](../testing/30-acceptance-history.md) 是 M1–M4 的验收总表：

- 26 个用例（A 基础 / B 四种模式 / C 危险命令 / D 接管 / E 交互程序 / F 多终端 / G 收尾）
- 每个用例都有「步骤 / 预期 / 通过标准 / 失败上报内容」
- 开头写明了**每个用例前必须重置 sandbox** 的协议

当前自动化基线是 **280 条单测 / 27 个测试文件**（`npm test`）；M1–M4 验收结论见
`docs/testing/30-acceptance-history.md`，演示自检见 `docs/demo/17-runbook.md §0.1`。
