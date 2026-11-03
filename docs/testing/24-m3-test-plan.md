# 24 · M3 测试计划与执行手册（会话记忆 / 压缩 / 子代理 / 录制回放）

> **历史快照（M3 验收，2026-11-03）**：本文记录 M3 的 9 条手工用例与当时的单测基线（254→256 条），
> 数字与结论保留当时事实、不随代码更新。当前基线见 [`AGENTS.md §2`](../../AGENTS.md) 与
> [`16-verification.md`](16-verification.md)（**260 passed / 25 files**，一键命令 `npm run check`）；
> `sandbox:reset` 现在同时保留 `.harness/sessions/` 与 `.harness/records/`。
>
> 和前两份一样是**给人照着做的**。但 M3 的性质不同，见 §1。
>
> **M3 只有 9 条（M1 26、M2 14）**：M3 是工程能力，机制层已被 256 条自动化覆盖，
> 手测只打「单测天然测不到」的四个点：**跨进程、跨 reset、真断网、子代理上下文隔离**。

---

## 1. 为什么这 9 条值得手测

| 只剩这些要给机器补的 | 原因 |
|---|---|
| **跨进程** 的记忆恢复 | 单测只能测「文件读写」，测不了「真的重启一个进程后模型记得」 |
| **跨 reset** 的记忆保留 | 依赖 `git clean -e` 的行为，单测不跑 git |
| **断网回放** | 单测验不了「没有网络也能演」这件事本身 |
| **子代理的上下文隔离** | 单测检查了工具面，但「主会话没被子代理轨迹污染」要在真轨迹里看 |

自动化已覆盖（**不要重复手测**）：store 的读写/坏行/prune、压缩的边界与 tool 对完整性、
`task` 的工具面裁剪与终端回收、recorder 的落盘与按轮回放（`test/harness/*.test.ts`，共 19 条）。

---

## 2. 前置

### 2.1 环境检查

```powershell
cd E:\HarnessWithTerminal
npx tsc -p tsconfig.json --noEmit   # 无输出
npm test                            # 256 passed
npm run term                        # detectedBy=osc
```

### 2.2 测试期间**冻结代码**（同 M2）。发现缺陷先按 §9 的格式记录，**9 条跑完再修**。

### 2.3 重置协议

```powershell
npm run sandbox:reset
```

通用语义见 [`16-verification.md §3`](16-verification.md)。M3 的新行为：**reset 不删 `.harness/sessions/` 与 `.harness/records/`**。所以：

| 你想 | 命令 |
|---|---|
| 保持记忆（验 E2） | 直接 `sandbox:reset` |
| 从零开始（E1/E3 之前） | `Remove-Item -Recurse -Force sandbox\.harness\sessions -ErrorAction SilentlyContinue` 后再 reset |
| 清空录像 | `Remove-Item -Recurse -Force sandbox\.harness\records -ErrorAction SilentlyContinue` |

### 2.4 启动方式（M3 新增开关）

```powershell
npm run dev -- --dir=sandbox                 # 等价默认
npm run dev -- --dir=sandbox --resume        # 续上次对话
npm run dev -- --dir=sandbox --record=mt     # 录制
npm run dev -- --dir=sandbox --replay=mt     # 回放（不联网）
npm run dev -- --dir=sandbox --subagents     # 开 task 工具
```

> 必须用 `--dir`（`--workspace` 是 npm 自己的配置名，会被吞；见 AGENTS 陷阱 18）。

---

## 3. 用例总览（9 条）

| 组 | 编号 | 覆盖 | 要模型 |
|---|---|---|---|
| E 记忆 | E1–E3 | 跨进程续上 / reset 后仍在 / 换工作区隔离 | 是 |
| F 压缩 | F1 | 长会话（16+ 轮）不炸 | 是 |
| G 子代理 | G1–G2 | 默认没有 task / 开启后能用且不污染主上下文 | 是 |
| H 录制回放 | H1–H3 | 录像落盘 / 回放可跑 / 回放时工具真执行 | H1 是，H2·H3 否 |

---

## 4. E 组：会话记忆（3 条）

### E1 跨进程续上（核心）

**步骤**

1. 清空记忆：`Remove-Item -Recurse -Force sandbox\.harness\sessions -ErrorAction SilentlyContinue`
2. `npm run sandbox:reset` → `npm run dev`
3. 输入：`记住一句话：项目的代号是 Kestrel`
4. `/quit`
5. 重新启动：`npm run dev -- --resume`
6. 输入：`项目代号是什么？`

**预期**

1. 重启首屏有一行 `会话 <id>（已恢复 1 轮；记忆在 .harness/sessions/）`；
2. 它回答 **Kestrel**（可以顺带说明它是从上一轮对话里看到的）。

**通过标准**：首屏 `已恢复 N 轮`（N≥1）**且**答出 Kestrel。
**常见失败**：答不知道（先看首屏有没有「已恢复」；没有 → 会话文件没写/目录不对）。

---

### E2 `sandbox:reset` 不删记忆

**步骤**

1. 接 E1（刚恢复过，记忆里有 Kestrel）；
2. `/quit` → `npm run sandbox:reset`；
3. `npm run dev -- --resume` → 问：`项目代号是什么？`

**预期**

1. 另开一个 PowerShell 窗口：`Get-ChildItem sandbox\.harness\sessions` **仍有文件**；
2. 重启后仍答 **Kestrel**，首屏仍显示「已恢复」。

**通过标准**：reset 后仍记得。
**失败信号**：sessions 目录空了（说明 `git clean -e` 的排除没生效 → 记缺陷，范围 `package.json` 的 `sandbox:reset`）。

---

### E3 换工作区 = 换一份记忆

**步骤**

1. 建一个干净目录：`New-Item -ItemType Directory -Force E:\HWT_M3 | Out-Null`
2. `npm run dev -- --dir=E:\HWT_M3`
3. 问：`项目代号是什么？`

**预期**：它**不知道**（这是一个全新会话；首屏没有「已恢复」），并说明没有相关上下文。

**通过标准**：新工作区里没有旧记忆。
**注意**：反过来也成立——在 `E:\HWT_M3` 里说的话不会出现在 `sandbox` 的记忆里。可顺手验证。

---

## 5. F 组：压缩（1 条）

### F1 长会话不炸（16+ 轮）

**步骤**

1. 清空记忆 + reset → `npm run dev`；
2. 连续输入 **16 轮**，每轮都带一次工具调用，例如：
   ```
   用 bash 打印 1 到 3，然后用一句话说明
   ```
   （重复 16 次即可；可以换成 `echo 第 N 轮`，每轮给不同数字）
3. 第 16 轮后，再输入：`总结一下：我们一共跑了几轮 bash？`

**预期**

1. **全程没有 API 报错**（尤其没有 400 `tool_use` / `tool_result` 配对错误）；
2. 第 16 轮仍正常回复；
3. 中间某一轮起，上下文里会出现 `[已省略 N 条较早的对话（上下文压缩）…]` 这行——
   它不会直接显示在屏幕上（是喂给模型的），**判定以「没报错 + 仍正常」为准**；
4. 最后能给出大致轮数（允许不完全精确）。

**通过标准**：16 轮无报错、最后正常收尾。
**失败信号**：出现 `400 ... tool_use` 配对错误 → 说明压缩边界拆了 tool 对（缺陷，范围 `context.ts` 的 `isPlainUserText`）。

---

## 6. G 组：子代理（2 条）

### G1 默认没有 `task`

**步骤**

1. `npm run dev`（**不加** `--subagents`）；
2. `/tools`；
3. 输入：`用 task 工具让子代理数一下 app 目录下有几个文件`

**预期**

1. `/tools` 里**没有** `task`，工具数 = 5 内置 + MCP（当前夹具是 6）= **11**；
2. 模型说没有 task 工具，或用 `bash` 自己数（都不算失败）。

**通过标准**：`/tools` 无 `task`、数量 11。

---

### G2 开启后能用，且不污染主上下文

**步骤**

1. `npm run dev -- --subagents`；
2. `/tools` → 应多出 `task`（12 个）；
3. 输入：`用 task 工具，让子代理数一下 sandbox 下 app 目录有几个文件，只回结论`；
4. 观察主会话轨迹。

**预期**

1. 主会话轨迹里出现 `▸ task {"description":…,"prompt":…}`；
2. **主会话里不应出现子代理内部的 `▸ bash` / `▸ read` 行**（那些发生在子代理的独立上下文里）；
3. 工具结果是一段「子代理结果（…）：…」，里面是结论；
4. 跑完 `/term` → 只剩主会话的终端（子代理的终端已被回收）。

**通过标准**：`task` 被调用 + 主轨迹无子代理内部工具行 + `/term` 无残留。

---

## 7. H 组：录制回放（3 条）

### H1 录制落盘

**步骤**

1. 清空录像：`Remove-Item -Recurse -Force sandbox\.harness\records -ErrorAction SilentlyContinue`
2. `npm run dev -- --record=mt`（首屏应显示 `录制：…\records\mt.jsonl`）；
3. 输入：`用 bash 跑 echo recorded-ok` → 等它跑完 → `/quit`；
4. 在 PowerShell 里看文件：
   ```powershell
   Get-Content sandbox\.harness\records\mt.jsonl | Select-Object -First 5
   ```

**预期**

1. 首屏有 `录制：` 行；
2. 文件存在，第一行是 `{"__request":true}`；
3. 后面几行是 `{"type":"text",…}` / `{"type":"tool_use",…}` / `{"type":"stop",…}`；
   还会出现 `{"type":"usage",…}`（录的是完整 `ProviderEvent`，见 `docs/harness/23` 的事件表），属正常。

**通过标准**：横幅 + 文件 + 格式三样都对。

---

### H2 回放能跑（最好断网验）

**步骤**

1. **历史会话**：先启动 `npm run dev -- --replay=mt`（同一工作区），输入任意一句话；
2. 观察首屏与输出。

**预期**

1. 首屏有 `回放：…（模型不联网，工具仍真执行）`；
2. 模型按录像回复（例如 H1 里那句话的回复），**不联网也能跑**；
3. 最有力验证（可选）：把 Wi-Fi 关掉再启动回放，仍能完整跑完。

**通过标准**：回放启动 + 有回复 + 无「这一轮失败」。
**失败信号**：要求 key / 报 fetch failed（回放路径不该走网络）。

---

### H3 回放时工具真执行（含副作用提醒）

**步骤**

1. 接 H2：`npm run dev -- --replay=mt`，输入那句话（录像里有 `echo recorded-ok`）；
2. 看命令块是否再次出现；
3. 想验副作用：录一段 `用 bash 写 note.txt 内容是 from-record`，`sandbox:reset` 后回放 →
   `Test-Path sandbox\note.txt`。

**预期**

1. 回放时 `▸ bash echo recorded-ok` 再次出现，命令块 `exit 0`；
2. （副作用验证）回放后文件真的被重新创建 —— 说明**工具不是回放的，是真的在执行**。

**通过标准**：工具真的跑了。
**意义**：这就是「断网仍能演示 agent 干活」的技术前提。

---

## 8. 记录表

| 编号 | 结果 | 现象（一句话） | 备注 / 复现次数 |
|---|---|---|---|
| E1 | 通过 | 重启首屏「已恢复 1 轮」；答 **Kestrel** | 1 次 |
| E2 | 通过 | reset 后会话文件仍在（meta + 2 轮）；仍答 Kestrel | 1 次 |
| E3 | 通过 | 工作区 `E:\HWT_M3` 新会话、无「已恢复」；查证后答不知道 | 1 次 |
| F1 | 通过 | 16 轮无 400 / tool 配对错误；第 17 问准确说出「前 6 轮已被压缩」 | 触发缺陷 **D1** |
| G1 | 通过 | `/tools`=11 且无 `task`；模型改用 bash 数出 5 个文件 | 1 次 |
| G2 | 通过 | `/tools`=12 含 `task`；主轨迹无子代理内部工具行；`/term` 无残留 | 1 次 |
| H1 | 通过 | `录制：` 横幅；文件 1164 字节；首行 `{"__request":true}`；2 个标记 | 1 次 |
| H2 | 通过 | `回放：` 横幅；重放 `▸ bash`；`tokens=217/24` 与录制一致；无网络/无 key | D2 修复后按标准流程（含 reset）复测通过 |
| H3 | 通过 | 回放时命令块真实 `exit 0`（工具真执行） | 副作用复测：`note.txt` 在回放时被真实重建 |

**结果取值**：`通过` / `失败` / `跳过（原因）` / `不稳定（第 N 次通过）`。

---

## 9. 失败上报格式

```
【编号】E2
【步骤】1) E1 恢复后 /quit 2) npm run sandbox:reset 3) npm run dev -- --resume 4) 问代号
【预期】sessions 仍有文件；它答 Kestrel
【实际】<贴关键输出：首屏、回答、Get-ChildItem 结果>
【复现】每次 / 偶发（第 N 次）
【可能范围】package.json(sandbox:reset) / store.ts
```

---

## 10. 判定口径与已知限制

1. **模型措辞不判**，只判「有没有某行/某文件/某行为」。
2. **E3 的「不知道」是正确行为**（工作区级记忆），不是缺陷。
3. **G2 里主轨迹看不到子代理内部工具行**是设计（独立上下文），不是「它没干活」。
4. **H2 的断网验证是加分项**：不关网络也能判「回放路径不依赖模型」——看首屏 `回放：` 行 + 回复即知。
5. **F1 的压缩不可见**：压缩发生在喂给模型的那一份，屏幕上不会有提示；判「16 轮不炸」即可。
6. **会话文件会随每次启动新增**：`sessions/` 保留最近 10 个，旧文件被自动删——这是设计。
7. 录像里若有危险命令，回放时**会真的执行**（工具真跑）——这是 `AGENTS §10 陷阱 19`，演示前先 reset。

---

## 11. 收尾检查

```powershell
npm run sandbox:reset
git status --porcelain     # 应为空（除你填表的文档改动）
npm test                   # 应仍 256 passed
npm run term               # 应仍 detectedBy=osc
```

填完 §8 记录表，按 §9 格式贴失败项。通过标准：**9 条里 0 失败**；允许 1 条「跳过」但要有记录。

---

## 12. 测试期间发现的缺陷（**先记录、9 条跑完再修**，遵守 §2.2 冻结约定）

| # | 发现于 | 现象 | 根因 | 影响 | 状态 |
|---|---|---|---|---|---|
| **D1** | F1 | 长会话后**落盘的 messages 是被压缩过的**：`turn16=64 条` → `turn17=42 条`（首条是「已省略 24 条较早的对话」），之后每轮都在这个被截断的基底上追加；`--resume` 会丢早期轮次 | `repl.ts runTurn`：`history = result.messages` 与 `store.appendTurn(sessionId, result.messages)` 用的都是「以压缩数组为基底」的结果（`loop.ts` 在 `opts.messages` 后追加），违反 D9「落盘永远是完整历史」 | **medium**：不影响 F1 判定口径（只看「不炸」），但 `--resume` 在长会话后丢历史；且注入提示语「完整历史保存在 .harness/sessions/ 里」在 resume 路径下不成立 | **✅ 已修**：`runTurn` 只取本轮增量拼回全量 `history`（新函数 `mergeTurnDelta`，**+2 条回归**）；落盘恢复完整 |
| **D2** | H2/H3 | `sandbox:reset` 把 `sandbox/.harness/records/` 一起删了 → **「录一次 → reset 现场 → 回放」的标准流程跑不通**，`--replay` 报「找不到录像文件」 | `package.json` 的 `sandbox:reset` 只排除 `sessions`，没排除 `records` | **medium**：答辩断网演示的标准流程失效；H3 的「reset 后回放验证副作用」无法按文档步骤执行 | **✅ 已修 + 已回归**：`sandbox:reset` 加第二个 `-e sandbox/.harness/records`；`录 → reset → replay` 复测通过（H2/H3，见 §13） |

**修法（diff 级，约 3 行，`runTurn` 内）**

```ts
const forModel = compactMessages(history).messages;   // 喂模型用压缩版（原逻辑不变）
// … runAgent({ messages: forModel, … })
const appended = result.messages.slice(forModel.length); // 只取本轮新增
history = [...history, ...appended];                     // history 永远是全量
store.appendTurn(sessionId, history);                    // 落盘 = 全量快照
```

无压缩时 `forModel === history`（同一引用），`slice` 取增量 → 行为不变；压缩时 `history` 保留全量、落盘完整。
**已补回归**：`context.test.ts` +2（`mergeTurnDelta`）——254 全绿时没拦住，正是分层测试必要性的例子（见 §13）。

> 另一个非缺陷：F1 中途出现过一次 `fetch failed`，属 DeepSeek 网关网络抖动（REPL 打印「这一轮失败」后继续可用），与压缩无关。

**D2 的修法（已在小 git 仓库验证）**

```jsonc
// package.json
"sandbox:reset": "git checkout -- sandbox && git clean -fdx sandbox -e sandbox/.harness/sessions -e sandbox/.harness/records"
```

`git clean` 支持多个 `-e`；加第二个排除后 dry-run 不再列出 `records/`，实际执行后 sessions 与 records 都保留。
**已回归**：`录一段 → reset → replay` 跑通（H2/H3 复测，见 §13），并已写进 `docs/harness/23 §5` 的标准流程。

---

## 13. 验收结论（2026-11-03）

| 项 | 结果 |
|---|---|
| 手工用例 | **9 / 9 通过**（0 失败、0 跳过）；E1–G2/H1 在 `bb6aa63` 上跑，H3 复测在 `47fc9a4` 上跑 |
| 发现缺陷 | **2 个真缺陷，当天修复并复测**：D1 压缩泄漏进落盘历史、D2 reset 删录像 |
| 自动化 | 254 → **256 passed**（D1 修复带 2 条回归）；`typecheck` 干净；`npm run term` → `detectedBy=osc` |
| 流程教训 | **手测窗口期必须冻结环境**：并发跑 `sandbox:reset` 会让测试者看到**假阴性**（H3 首次 `Test-Path=False` 是一次并发 reset 造成的）。手测期间不跑 reset/test/写 sandbox，助手先确认静止再开测。 |

**M3 判定通过**，已打 `m3-accepted`。
