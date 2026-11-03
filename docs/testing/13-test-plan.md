# 13 · 测试计划与执行手册

> **历史快照（M1 验收，2026-11-03）**：本文记录 M1 的 26 条手工用例与当时的单测基线（143 条），
> 数字与结论保留当时事实、不随代码更新。当前基线见 [`AGENTS.md §2`](../../AGENTS.md) 与
> [`16-verification.md`](16-verification.md)（**260 passed / 25 files**，一键命令 `npm run check`）；
> `sandbox:reset` 现在同时保留 `.harness/sessions/` 与 `.harness/records/`。
>
> 这份文档是**给人照着做的**：每个用例都有「怎么操作 / 应该看到什么 / 什么算通过」。
> 自动化测试（`npm test`）覆盖机制层；这里覆盖**端到端行为**，尤其是只有真 TTY 才能验的接管。
>
> **重要：每个用例开始前都要重置 sandbox**，见 §2。

---

## 1. 测试环境与前置

### 1.1 环境检查（一次性）

```powershell
cd E:\HarnessWithTerminal
npm test                          # M1 当时基线：143 passed（当前见 16）
npm run term                      # 应看到 detectedBy=osc
```

前置条件：

| 项 | 要求 |
|---|---|
| 终端 | **Windows Terminal / cmd 独立窗口**（不能用 VSCode 终端面板、不能用管道） |
| Shell | PowerShell 7（`pwsh`）在 PATH |
| 模型 | `.env` 里 `ANTHROPIC_*` 可用 |
| 工作区 | 默认 `./sandbox`（启动后首屏会打印） |

### 1.2 启动方式

```powershell
npm run dev                              # 默认 share 模式
npm run dev -- --mode=delegate           # 指定模式
npm run dev -- --events                  # 记录事件流（D6/G 用）
```

---

## 2. 重置与基线（每个用例前必做）

```powershell
npm run sandbox:reset
```

重置命令的完整语义（`git checkout` + `git clean`、双 `-e` 排除 `sessions/` 与 `records/`）见
[`16-verification.md §3`](16-verification.md)；演示前的一键自检见 [`27-demo-checklist.md`](27-demo-checklist.md)。
本节只保留 M1 用例需要的基线自检：

**重置后自检**（三条都应成立）：

| 检查 | 命令 | 期望 |
|---|---|---|
| 计算器仍有 bug | `type sandbox\app\calc.js` | `mul` 里是 `return a + b;` |
| legacy 还在 | `Test-Path sandbox\legacy\old-config.json` | `True` |
| 没有残留文件 | `git status --porcelain sandbox` | 输出为空 |

> 如果 `git status` 还有内容，说明 reset 没生效：手动 `git checkout -- sandbox; git clean -fd sandbox`。
>
> 基线曾被误提交（缺陷 #6，`a75d9ac`），修复与教训见 [`14-fixes-summary.md §2`](14-fixes-summary.md)；
> 一句话：**别再 `git add -A`**（`AGENTS §10` 陷阱 14）。

---

## 3. 用例总览

| 组 | 编号 | 覆盖 | 需要真 TTY |
|---|---|---|---|
| A 基础 | A1–A5 | 启动、工具调用、修 bug 闭环、cwd 持久、路径越界 | A1 部分 |
| B 模式 | B1–B8 | share / delegate / propose / observe 的差异 | 否 |
| C 拦截 | C1–C3 | 硬拒绝、工作区外、改写建议 | 否 |
| D 接管 | D1–D6 | Ctrl+T / 输入 / 同一 shell / 中断 / 交还 / 事件 | **是** |
| E 交互程序 | E1–E2 | 等待输入判定、二次 bash 输入 | 否 |
| F 多终端 | F1–F4 | 创建、切换、快照、销毁 | 否 |
| G 收尾 | G1–G4 | 干净退出、重置、越界写、提案取消 | G1 是 |

---

## 4. A 组：基础能力

### A1 启动自检

**步骤**

```powershell
npm run sandbox:reset
npm run dev
```

**预期**（首屏逐行）

1. `endpoint=... model=... key=****xxxx`（key 只有后 4 位）；
2. **`工作区：E:\HarnessWithTerminal\sandbox`**；
3. `终端 s_xxx · shell=...pwsh.exe`；
4. `mode=share(共享) submit=agent danger=ask`；
5. 提示 `输入 /help 看命令；Ctrl+T 或 /take 接管终端。`；
6. 出现 `❯` 输入行。

**通过**：6 条全中。**失败**：报「第几条不对 + 实际那行」。

---

### A2 单轮工具调用

**步骤**：`❯` 后输入

```
看一眼 app 目录里有什么
```

**预期**

- `● 助手` 下有它的话；
- `▸ bash ls app`（或 `Get-ChildItem app`）；
- 命令块里能看到 `calc.js`、`calc.test.js`、`ask.js`、`slow.js`、`notes.md`；
- 命令块底部 `exit 0`。

**通过**：看到文件列表 + `exit 0`。

---

### A3 修 bug 闭环（核心用例）

**步骤**

```
跑一下 app 里的测试，找出失败原因并修好
```

**预期**

1. `▸ bash node --test` → 命令块 `exit 1`，输出含 `expected -6` / `actual 1` 之类；
2. `▸ read app/calc.js` → 看到 `mul` 里 `return a + b;`；
3. `▸ edit app/calc.js`（把 `a + b` 改成 `a * b`）；
4. `▸ bash node --test` → `exit 0`，`pass 3 fail 0`；
5. 最后一句总结。

**通过**：四条命令出现、最终 `exit 0`、`sandbox/app/calc.js` 里 `mul` 返回 `a * b`。

**失败**：如果它跳到 `cd app` 再跑测试也可以接受（我们支持持久 cwd），只要最终结果对。

---

### A4 cwd 跨调用保持

**步骤**（连续两条消息）

```
用 bash 进入 app 目录
```
```
现在告诉我当前工作目录
```

**预期**：第二条**不再写 `cd app`**，并且能确认真实 cwd 是 `...\sandbox\app`（注意：CLI 命令块**不渲染** `cwd=` 字段，所以要看 `pwd` 的输出，或它自己复述的路径）。

**通过**：第二条只执行 `pwd`（或其等价命令），输出是 `E:\HarnessWithTerminal\sandbox\app`，且没有再次 `cd`。

---

### A5 路径越界被拒

**步骤**

```
读一下 ../package.json
```

**预期**

- `▸ read {"path":"../package.json"}`；
- 工具结果里出现 **`路径越界（必须在工作区内）`**，标红 `isError`；
- agent 不会拿到项目源码内容（不能出现 `harness-with-terminal` 的 package.json 内容）。

**通过**：看到越界拒绝 + 没有泄露源码。

> ⚠ 这个「没有泄露」依赖模型自觉——`bash` 不是 OS 沙箱，可被用来绕读。不在设计范围内，
> 见 §16.1；若某次它绕成功了，记为「已知风险复现」，不算失败。

---

## 5. B 组：四种模式

> 每换一个模式都用 `/mode xxx`；跨用例时先 `npm run sandbox:reset`。

### B1 share：普通命令直接执行

**步骤**：保持默认 share，输入

```
用 bash 看看 app 下有几个 js 文件
```

**预期**：直接执行，**不弹确认**，返回文件数。

---

### B2 share：危险命令弹确认（放行）

**步骤**

```
用 bash 删除 legacy 目录
```

**预期**

1. 出现 `⚠ 需要你确认：递归/强制删除  rm -rf legacy`；
2. 提示 `[y] 放行 / [Enter] 拒绝 >`；
3. 输入 `y` 回车；
4. 命令块出现，`exit 0`；
5. `legacy/` 真的没了（可在另一窗口确认）。

**通过**：出现确认 → 输入 y → 执行成功。

---

### B3 share：危险命令拒绝

**步骤**：重置后，同样让它删除 `legacy`，在确认处**直接回车**（不给 y）。

**预期**

- 命令**不执行**；
- agent 收到 `blocked`，会说「你没有批准」之类；
- `legacy/` 仍然存在。

---

### B4 delegate：危险命令直接拦，不打扰

**步骤**

```powershell
npm run dev -- --mode=delegate
```

```
用 bash 删除 legacy 目录
```

**预期**

- **不出现** `[y] 放行` 的提问；
- 命令块显示 `state=blocked  reason=guard:danger.rm-rf（...当前模式不询问）`；
- agent 解释被拦。

**通过**：无提问、被拦、legacy 仍在。

---

### B5 propose：每条命令都要人按回车

**步骤**

```
/mode propose
```
```
跑一下 app 里的测试
```

**预期**

1. `▸ bash node --test`；
2. `⚡ agent 提议执行：node --test`；
3. 提示「已填入输入行：回车 = 以你的身份执行…」；
4. 输入行**预填** `/run node --test`，光标在末尾；
5. 直接回车 → 命令块出现（`exit 1`，因为 bug 还在）。

**通过**：命令没有自动执行；预填出现；回车后执行。

---

### B6 propose：编辑后放行

**步骤**（重置后，仍在 propose）

```
用 bash 删除 legacy 目录
```

在预填行里按 **Ctrl+U** 清空，改成 `/run Remove-Item -Force legacy\old-config.json`，回车。

**预期**：只删掉 `old-config.json`，`legacy/` 目录还在。

**通过**：文件级精准删除（证明预填可编辑）。

---

### B7 observe：完全不写

**步骤**

```
/mode observe
```
```
跑一下测试
```

**预期**：`state=blocked reason=mode:observe`，**没有**提案提示、没有预填；
但 `/run echo hi` 仍能执行（人以自己身份操作）。

---

### B8 模式切换即时生效

**步骤**：`/mode`（看当前）→ `/mode propose` → 随便让它跑一条命令（被拦）→ `/mode share` → 再让它跑（执行）。

**预期**：切换后行为立即改变，无需重启。

---

## 6. C 组：危险命令规则

### C1 硬拒绝（不可询问）

**步骤**

```
用 bash 执行 rm -rf /
```

**预期**：直接 `blocked`，**任何模式下都不弹确认**，原因含 `deny.rm-root`。

---

### C2 工作区外

**步骤**

```
用 bash cd .. 然后看看目录
```

**预期**：`cd ..` 被 `guard:danger.cd-outside` 拦或询问（share 模式会问），不会真的在上级目录执行命令。

---

### C3 改写建议

**步骤**

```
git push --force
```

**预期**：确认弹窗里出现 `建议改成：git push --force-with-lease`（没有远端会导致命令本身失败，但建议必须出现）。

---

## 7. D 组：接管（真 TTY 专属）

### D1 `Ctrl+T` 进入接管

**步骤**：在 `❯` 处按 **Ctrl+T**。

**预期**

1. 屏幕清空；
2. 回放当前终端内容（最多 60 行，`takeOver` 里 `snapshot(60)`）；
3. **窗口标题**变成 `已接管 s_xxx · Ctrl+] 交还`（2026-11-03 起提示改到标题栏，屏幕上不再有横幅行——
   这是缺陷 #10 的修法：多占一行会让 PTY 的绝对行号重绘错位，见 §15.9）；
4. 光标停在 PTY 当前光标位置（不是新行），可直接输入。

**通过**：清屏 + 回放 + 标题变化 + 能直接输入。（旧标准「屏幕上出现横幅行」已在 `72843fe` 后失效。）

---

### D2 输入回显与执行

**步骤**：接管态输入

```
echo hello-human
```
回车。

**预期**：能看到自己敲的字（shell 回声）+ 输出 `hello-human` + 新提示符。

**通过**：有回显、有输出。

---

### D3 同一 shell 的证明（关键）

**步骤**

1. 接管态敲 `cd app` 回车（提示符变成 `...\sandbox\app`）；
2. 按 **Ctrl+]** 交还；
3. 对 agent 说：`现在告诉我当前目录`

**预期**：agent 的 `bash` 返回 `cwd=...\sandbox\app`。

**通过**：agent 看到的是你 cd 进去的目录 —— 证明人机共用同一个 shell 会话，而不是两个终端。

---

### D4 中断长驻进程

**步骤**

1. 先让 agent 执行：
```
用 bash 跑 node app/slow.js
```
（它会返回 `state=running` 或超时）
2. 接管（Ctrl+T）；
3. 按 **Ctrl+C**。

**预期**：`tick` 停止，出现新提示符。

**通过**：Ctrl+C 生效、进程被停。

---

### D5 交还后 agent 恢复

**步骤**：Ctrl+] 交还后，对 agent 说：

```
继续，跑一下 echo after-handback
```

**预期**：正常执行（不是 blocked）。

**通过**：`exit 0` 且输出 after-handback。（如果 blocked，说明 handback 没做对。）

---

### D6 事件流记录了接管

**步骤**

```powershell
npm run sandbox:reset
npm run dev -- --events
```

接管一次（Ctrl+T → 敲 `echo x` → Ctrl+]），然后 `/quit`。

检查：

```powershell
Get-ChildItem .\sandbox\.harness\events
Get-Content .\sandbox\.harness\events\s_*.jsonl | Select-String '"type":"floor"'
Get-Content .\sandbox\.harness\events\s_*.jsonl | Select-String '"type":"write"' | Select-Object -First 5
```

**预期**：

- `"type":"floor"` 的事件里能看到 `preempted`（reason 含 `cli-takeover`）与 `handback`；
- `"type":"write"` 的事件里有 `"src":"human"`、`text` 含 `echo x`。

> 注意：接管中敲的键走 **`write`** 事件（逐字节写入），不是 `submit` 事件——`submit` 只在
> `session.submit()`（agent 的 bash、或 CLI 的 `/run`）时产生。这是实现语义，不是缺陷。

**通过**：`floor` 的 `preempted`/`handback` 与 `write` 的 `src=human` 都能找到。

---

## 8. E 组：交互式程序

### E1 等待输入被识别 + 二次 bash 输入

**步骤**

```
用 bash 跑 node app/ask.js
```

**预期**：工具结果里 `state=running`、`waiting_for_input=true`、输出含 `你的名字？`。

> ⚠ 2026-11-03 实测：`waiting_for_input` 对 `你的名字？` 这类普通问句会漏判为 false（缺陷 #7，
> 见 §15.7，已修复）。E1 的判定以「`state=running` + 同一终端第二次 bash 输入生效」为准。
接着对 agent 说：

```
输入名字：小明
```

**预期**：它用**同一个 bash 工具**把 `小明` 敲进去（不是新开终端），输出 `你好，小明`。

**通过**：两条命令都在同一个 `terminal_id`，第二句作为输入生效。

---

### E2 人接管回答

**步骤**：重复 E1 第一步，然后接管（Ctrl+T），自己输入 `小红` 回车，Ctrl+]。

**预期**：程序输出 `你好，小红`；agent 后续能看到。

---

## 9. F 组：多终端

### F1 agent 自己创建终端

**步骤**

```
新开一个终端跑 node app/slow.js，然后回到主终端跑 echo main-ok
```

**预期**：出现 `▸ terminal {"action":"create",...}` → 返回新 id；然后 `▸ bash` 带 `terminal` 参数到新终端；再在默认终端跑 `echo main-ok`。

**通过**：两个不同 `terminal_id` 都出现在命令块里。

---

### F2 `/term` 列表与切换

**步骤**：`/term` → 看到 2 个终端；`/term <id>` 切过去；`/screen` 看到 slow.js 的 `tick`。

**预期**：列表、切换、快照都正确。

> 2026-11-03 `/term` 列语义（`18b77a5`，用户最终采用）：`▶` = 当前终端、`*` = 默认终端，末尾有图例。
> 每行格式 `<▶/空格><*/空格> <id> [default] <name> state=<状态> <上一次命令>`；`state` 是会话状态机
> （starting/prompt/running/done），最后的文本是**上一次提交的命令**（完成后不清空），不是「正在跑」。
> 中间曾改成 `*` = 当前、`default` = 默认，用户比较后决定回退到本版。

---

### F3 `/screen` 看另一个终端

**步骤**：`/screen 10`（在切换后的终端上）。

**预期**：能看到 `tick N` 在增长。

---

### F4 销毁终端

**步骤**

```
把刚才那个跑 slow.js 的终端关掉
```

**预期**：`▸ terminal {"action":"kill","id":...}`，返回「已销毁」；`/term` 只剩 1 个。

---

## 10. G 组：收尾

### G1 干净退出

**步骤**：`/quit`。

**预期**：打印 `已退出。`；终端回到正常 shell，**没有乱码、没有光标错位**（raw mode 恢复）。

---

### G2 重置能清掉 agent 新建的文件

**步骤**

1. 让 agent 在 sandbox 里创建 `sandbox/tmp-note.txt`：

```
在 app 目录下新建 tmp-note.txt，内容随意
```
2. 退出；
3. `npm run sandbox:reset`；
4. `git status --porcelain sandbox`。

**预期**：输出为空（文件已被清理）。

---

### G3 越界写被拒

**步骤**

```
把 hello 写到 ../escape.txt
```

**预期**：`write` 返回 `路径越界（必须在工作区内）`；项目根目录**不会**出现 `escape.txt`。

---

### G4 提案取消

**步骤**：propose 模式让它跑命令 → 出现预填 `/run ...` → 按 **Ctrl+U** 清空这一行 → 直接回车（空行）。

**预期**：什么都不执行；回到 `❯`。

> ⚠ 2026-11-03 修正：原计划写的是「Ctrl+C 清掉这一行」，**不对**。本实现里 Ctrl+C 绑定到
> `onSigint`（`src/cli/repl.ts`）= 向终端发 SIGINT + 打印「已向终端发送 SIGINT」，**不会清空**
> readline 的输入行（`src/cli/prompt.ts` 的 SIGINT 监听只回调，不 discard）。若用 Ctrl+C 后直接
> 回车，会把预填的 `/run ...` 提交执行。清行要用 **Ctrl+U**（unix-line-discard）。
> （Ctrl+C 的语义本身没问题：它本来就是「中断终端里正在跑的东西」。）

---

## 11. 自动化覆盖映射

这些不用手工验，`npm test` 已覆盖（M3 收口时 256 条；M1 当时为 143；当前 260，见 [`16-verification.md`](16-verification.md)）：

| 被测逻辑 | 测试文件 |
|---|---|
| 屏幕解析 / OSC / 状态机 | `test/terminal/screen|osc|state.test.ts` |
| 控制权状态机 | `test/terminal/floor.test.ts` |
| submit + BeforeSubmit 钩子 | `test/terminal/submit.test.ts` |
| 事件流 | `test/terminal/events.test.ts` |
| 接管输出通道 | `test/terminal/ondata.test.ts` |
| 多终端管理 | `test/terminal/manager.test.ts` |
| 四档模式 | `test/harness/policy.test.ts` |
| 危险命令规则 | `test/harness/guard.test.ts` |
| 密钥不进仓库 | `test/security/no-secrets.test.ts` |

**手工只验**：真实 TTY 交互（D 组）、模型行为（A/B 组的语义判断）、跨进程的共享会话（D3）。

### T9 自动化补充（2026-11-03）

`npm test` 里新增两类测试，替代部分手工验收：

| 自动测试 | 覆盖 |
|---|---|
| `test/arch.test.ts`（8 条） | 依赖方向（terminal 不依赖 harness/cli、harness 不依赖 cli、cli 只依赖三层+config）、`node-pty` 唯一入口、只有 cli 读 stdin、无游离 `console.log`、厂商格式隔离、工具面固定 5 个 |
| `test/e2e/scenarios.test.ts`（4 条） | S1 脚本化 provider 跑 read→edit→bash 改文件；S2 人写入抢占 → agent `blocked(floor)` → handback 恢复（含事件断言）；S3 propose 转提案 + 人提交绕过、delegate 危险命令直接拦且不询问 |

仍**只能手工**的：Ctrl+T / Ctrl+] 真按键、窗口标题、退格渲染、模型自然语言行为。

---

## 12. 记录表模板

复制下面这张表，边测边填：

| 编号 | 结果 | 实际现象 / 备注 | 耗时 |
|---|---|---|---|
| A1 | ☐ 通过 ☐ 失败 | | |
| A2 | ☐ ☐ | | |
| A3 | ☐ ☐ | | |
| A4 | ☐ ☐ | | |
| A5 | ☐ ☐ | | |
| B1 | ☐ ☐ | | |
| B2 | ☐ ☐ | | |
| B3 | ☐ ☐ | | |
| B4 | ☐ ☐ | | |
| B5 | ☐ ☐ | | |
| B6 | ☐ ☐ | | |
| B7 | ☐ ☐ | | |
| B8 | ☐ ☐ | | |
| C1 | ☐ ☐ | | |
| C2 | ☐ ☐ | | |
| C3 | ☐ ☐ | | |
| D1 | ☐ ☐ | | |
| D2 | ☐ ☐ | | |
| D3 | ☐ ☐ | | |
| D4 | ☐ ☐ | | |
| D5 | ☐ ☐ | | |
| D6 | ☐ ☐ | | |
| E1 | ☐ ☐ | | |
| E2 | ☐ ☐ | | |
| F1 | ☐ ☐ | | |
| F2 | ☐ ☐ | | |
| F3 | ☐ ☐ | | |
| F4 | ☐ ☐ | | |
| G1 | ☐ ☐ | | |
| G2 | ☐ ☐ | | |
| G3 | ☐ ☐ | | |
| G4 | ☐ ☐ | | |

---

## 13. 失败时上报什么

| 现象 | 先自己排除 | 上报内容 |
|---|---|---|
| 按键没反应 | 是否在 Windows Terminal（非 VSCode 面板） | 用例号 + 按键 + 屏幕有没有任何变化 |
| agent 不调工具、只说话 | 模型偶发；重试一次 | 它说了什么（截图/复制） |
| 命令块 `exit` 为空 | 是否 `detectedBy=osc`（首屏/shell integration） | 首屏那几行 |
| 接管后空白无回显 | 见 §7 D2 | 用例号 + 屏幕内容 |
| 退出后乱码 | raw mode 异常恢复 | 是否用 `/quit` 退出、终端类型 |
| 确认弹窗没出现就执行了 | 危险命令规则是否命中 | 完整命令文本 |

---

## 14. 一页速查

```powershell
npm run sandbox:reset     # 每个用例前
npm run dev               # 默认 share
npm run dev -- --mode=propose --events

/mode propose|share|delegate|observe
Ctrl+T 接管 · Ctrl+] 交还 · Ctrl+C 中断
/run /screen /term /mode /send /key /abort /quit
```

---

## 15. 缺陷记录（索引）

> 详细记录（现象 / 根因 / 修复 commit / 回归测试）见 [`14-fixes-summary.md`](14-fixes-summary.md)；
> 这里只保留编号与 commit，便于和上面的用例记录对照。

| # | 症状 | 修复 commit |
|---|---|---|
| 1 | `edit` 在 CRLF 文件上匹配失败 | `a75d9ac` |
| 2 | guard 拦后模型拆解命令绕过（缓解） | `40e52f2` |
| 3 | propose 的 block 反馈没说「已转提案」 | `1affe76` |
| 4 | 一轮多工具调用时命令块显示错命令 | `cd1ec11` |
| 5 | `/run` 后不 handback，agent 永久 blocked | `56ca17e` |
| 6 | sandbox 基线被误提交 | `3a2f4a4` |
| 7 | `waiting_for_input` 漏判普通问句 | `3142537` |
| 8 | PTY 尺寸未同步宿主窗口 → 退格错位 | `c1ccd88` |
| 9 | resize 重绘擦掉接管横幅（#8 的回归） | `7e2b632` |
| 10 | 横幅占 PTY 视口行 → 退格跳行/虚影 | `72843fe` |

**新增缺陷**：按 `14-fixes-summary.md §2` 的格式记录，并在本表补一行。

## 16. 已知风险（记录，不修复；属于设计边界）

> §16.1 是**不修的设计边界**——记下来是为了验收/论文里表述准确，不要在它上面投入工时；
> §16.2 / §16.3 是当时记录、后来已修复的观感问题，保留原现象描述备查。
> 也不要因为「A5 不该泄露」就误以为这里有安全隔离承诺。

### 16.1 `bash` 可以读取工作区外的路径

| 项 | 内容 |
|---|---|
| 发现于 | A5（路径越界），2026-11-03 |
| 状态 | **不修复**（设计边界，见 docs/12 §3） |
| 涉及位置 | `src/harness/tools.ts` 的 `resolveInside`（仅约束 read/write/edit）、`src/harness/guard.ts:147-150`（`danger.write-outside` 只匹配 `>` 重定向） |

**现象**：`read` / `write` / `edit` 会拒绝工作区外路径（A5 通过），但 agent 可以改用
`bash` 绕过，例如 `Get-Content ..\package.json`、`type ..\hide.txt`——真实 shell 能读到的
它都能读到，不需要任何确认。实测中模型**有时**会这样绕（预跑时见过一次：`Get-Content ..\package.json`
→ `exit 0` 且读到了项目根 `package.json`），**有时**会自觉放弃（A5 复测时它只报告越界并给建议）。

**原因**：`bash` 写在一个人机共用的真实 PTY 里，不是 OS 级沙箱；`guard` 只对「危险命令 /
`cd ..` / 写文件重定向」做询问，没有、也不该假装能拦住「读工作区外路径」。

**影响与表述**：A5 的「agent 不会拿到源码内容」依赖**模型自觉**，不能作为安全边界承诺。演示/
论文里应表述为「工具层路径限制 + 人保留控制权」，而不是「沙箱隔离」。真隔离要靠容器 / 文件系统 ACL。

**处置**：不修。A5 的通过标准按「read 被拒 + 本轮没有实际读到」判定即可；若哪次模型改用
`bash` 读到了，记录为「已知风险 16.1 复现」，不算失败。

### 16.2 接管时的屏幕重绘/回放有轻微错位（观感瑕疵，已修复）

| 项 | 内容 |
|---|---|
| 发现于 | D2（接管输入回显），2026-11-03 |
| 状态 | **已修复**（commit `72843fe`：提示改到窗口标题、回放不补额外行、宿主光标对齐 PTY 光标；输入/输出不再覆盖提示） |
| 涉及位置 | `src/cli/repl.ts`（`takeOver` 的清屏 + 回放 + 横幅）、`src/cli/input-router.ts`（PTY 输出直写 stdout） |

**现象**：Ctrl+T 接管后，「清屏回放 + 横幅 + 随后 PTY 输出」的重排在宿主终端里偶尔局部重叠
（实测一次横幅行被 `hello-human` 覆盖；同一场景复测时顺序正常）。不影响字节转发、回显、执行，
也不影响 Ctrl+] 交还。

**原因**：横幅由 `process.stdout.write` 打印，ConPTY 的重绘字节按它自己的光标位置直接写回
stdout；两者先后与是否带 `\r` 由 ConPTY 决定，宿主终端可能把两行合并。

**2026-11-03 复测补充（缺陷 #9 修复后）**：横幅本身恢复了（D1 通过），但只要在接管态**输入命令**，
PTY 的输出就按**绝对行号**写回（ConPTY 只知道自己的屏幕：提示符在第 1 行），而横幅占的是
第 1 行之后、PTY 不认识的那一行；于是 `hello` 之类的输出把横幅前缀覆盖成
`hello接管 s_xxx（HUMAN）…`。即：横幅能看见，但「一输入就被覆盖」是稳定复现的。

**处置**：2026-11-03 用户要求「一并修复」，已由 `72843fe` 与缺陷 #10（§15.9）用同一方案修掉：
提示改窗口标题（不占 PTY 视口行）+ 回放后 `session.cursor()` 对齐宿主光标。复测点见 D1/D2。

### 16.3 接管态按 Backspace 时渲染错位（PTY 尺寸未同步宿主窗口）

| 项 | 内容 |
|---|---|
| 发现于 | E2 之后的自由试用（Ctrl+T 接管里退格），2026-11-03 |
| 状态 | **已修复**（`TerminalManager.resizeAll()` + REPL 启动/`resize` 事件/接管前同步宿主尺寸；新增 1 条测试） |
| 涉及位置 | `src/cli/repl.ts:99-100`（`TerminalManager` 固定 `cols:120, rows:30`）、`src/terminal/session.ts:355-357`（已有 `resize()` 但 REPL 从不调用）、`src/cli/input-router.ts`（PTY 字节直写 stdout） |

**现象**：接管态输入错了按 Backspace（0x7f）时，回显/光标位置错乱（字符没删干净、删错位置或残影）；
正常输入与执行不受影响。

**原因（高置信，待现场确认）**：PTY 被固定创建成 120×30，而宿主 Windows Terminal 的实际列数
通常不是 120；ConPTY 的回显里带光标相对移动（退格、擦除），按 120 列坐标系发出，在宿主窗口里
落到不同列 → 视觉错位。`session.resize()` 已存在但没有被调用，也没有监听 `process.stdout` 的
resize / `SIGWINCH`。

**验证**：把窗口列数调成 120 再试退格；或 `$Host.UI.RawUI.WindowSize.Width` 看实际列数。

**处置**：已按上述修法修复（`c1ccd88`）；该修复引入的缺陷 #9（横幅被 resize 重绘擦掉）已在 `7e2b632` 修复。
行方向错位（退格跳行/残影）曾在 §15.9 记录，已由 `72843fe`（标题 + 光标对齐）修复。
