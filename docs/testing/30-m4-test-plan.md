# 30 · M4 验收测试计划（交付层）

> M4 与前三个里程碑不同：**不新增 agent 能力**，验的是「**可重复演示、可量化、可交付**」。
> 所以本计划不测功能正确性（那由 261 条单测兜底），只测**交付路径**：
> 一条命令能不能全绿、指标能不能出对、演示能不能连跑、文档与实现是否一致。
>
> 配套：`docs/testing/27-demo-checklist.md`（五剧本记录表）、`docs/handoff/26-m4-kickoff.md`（契约）、
> `docs/handoff/29-m4-handoff.md`（状态与边界）、`docs/eval-cases.md`（T20 数据）。

---

## 0. 为什么是这 9 条

| 只剩这些要人验 | 原因 |
|---|---|
| `npm run check` 真能一键全绿 | 单测只测自己，测不了「串起来的四条命令」 |
| `demo:check` 的 5 个 marker | 机制层已被单测覆盖，但「演示路径」只有脚本能守 |
| 指标 CSV 口径对不对 | 数字算错不会报错，只会让论文数据错 |
| 12 组走查**可复跑** | 复现性要人看两次结果是否同量级 |
| 五剧本**连跑 3 次** | 演示可靠性只有重复跑才暴露（Windows/PTY 时序偶发） |
| 已知边界是否被如实记录 | 答辩前确认「文档说的 = 实现做的」 |

---

## 1. 前置

```powershell
cd E:\HarnessWithTerminal
npm run typecheck          # 无输出
npm test                   # 261 passed / 25 files
git status --porcelain     # 应为空
git tag --list             # m1-accepted / m2-accepted / m3-accepted（m4 未打）
```

- **测试期间冻结代码/文档**：发现问题先记录（§9），全部跑完再改；
- **不要并发**跑 `sandbox:reset` 或别的 agent/eval（会造成假阴性，M3 的教训）；
- 建议用 **Windows Terminal 独立窗口**（接管/raw mode 需要真 TTY）。

---

## 2. 判定口径

1. **只看结构 marker**（行/文件/数字），不判模型措辞；
2. 「已知边界」不算失败：G2 未实现（人动作不自动注入）、模式不约束工具面、`terminal create` 的 `cwd` 不受限
   （见 `29 §5`）——测到这些应判**通过**，只要表现与文档一致；
3. 用例里标「可选」的跳过不算失败（要有记录）；
4. 每个用例前建议 `npm run sandbox:reset`（保留 `sessions/` 与 `records/`）。

---

## 3. 用例总览（9 条，4 条可选）

| 组 | 编号 | 内容 | 必做 |
|---|---|---|---|
| A 自检 | **A1** | `npm run check` 全绿 | ✅ |
| | **A2** | `npm run demo:check` 5/5 | ✅ |
| B 指标 | **B1** | `npm run metrics` 表格 + CSV 表头/行数 | ✅ |
| | B2 | 抽一行人工核对（事件 → 延迟数字） | 可选 |
| C 复跑 | **C1** | `npm run eval` 重跑 12 组，对比量级 | ✅ |
| D 演示 | **D1** | 五剧本 A–E 连跑 3 次（填 27 表） | ✅ |
| E 边界 | **E1** | G2 边界：接管→交还，agent 靠读屏答对 | ✅ |
| | E2 | observe 下 `write/edit` 照常执行（工具面边界） | 可选 |
| | E3 | `terminal create` 的 `cwd` 越界**不拦**（已知边界；M5 撤销临时校验） | 可选 |
| F 交付 | **F1** | 文档基线数字/状态/链接一致（261/25、M4 状态、G2 说明） | ✅ |
| | F2 | 三个 tag + 工作树干净 + 无 key 泄漏（目视） | ✅ |

---

## 4. A 组：一键自检

### A1 `npm run check`

```powershell
npm run check
```

**预期**：依次看到 `typecheck` → `unit tests` → `terminal demo` → `demo path check`，
最后 `✓ ALL CHECKS PASSED`；总耗时约 **50–70s**；无红字、无 `✗`。

**失败信号**：任一步 `✗`、或 demo-check 出现 `FAIL`；把整段贴给测试助手。

### A2 `npm run demo:check`

```powershell
npm run demo:check
```

**预期**：五行 `PASS` + `ALL PASS（5/5）`，约 10s。五行分别是：
真实 PTY 提交/`detectedBy=osc`、接管 blocked→handback、记忆 roundtrip、录制→离线回放、工具面 5+`task`。

---

## 5. B 组：指标

### B1 `npm run metrics`

```powershell
npm run metrics
npm run metrics -- --out=metrics-check.csv
Get-Content metrics-check.csv | Select-Object -First 2
(Get-Content metrics-check.csv).Count
```

**预期**：
1. 终端打印会话表 + `totals: sessions=… events=… human_submits=… takeovers=… blocked=…`；
2. CSV **表头 21 列**（`session_id … rewrites`），行数 = **会话数 + 1**（表头）；
3. `sessions` 等于当前 `sandbox\.harness\sessions` 里的文件数（最近 10 个以内）；
4. totals 里 `human_submits` / `takeovers` 与「你之前做过的接管次数」量级吻合（允许历史会话混入）。

> 若 `events=0`：说明当前 `sandbox/.harness/events` 为空（reset 会删它），这不影响 CSV；
> `tokens` 需要 `records/` 里有录像（演示过 `--record` 才有）。

### B2（可选）抽一行人工核对

让测试助手给一条 PowerShell：取某个会话的 events 文件，算 `preempted → handback` 的毫秒差，
与 CSV 里该会话的 `handback_total_ms` 对比（应相同或包含在总时长内）。

---

## 6. C 组：12 组走查可复跑

```powershell
npm run eval
```

**预期**：
1. 终端打印 `▶ [1/12] …` 到 `[12/12]`，全部 `exit=0`；
2. 末尾 12 行表 + `CSV：…\.harness\eval\metrics.csv`；
3. 与 `docs/eval-cases.md §3` 的既有结果**同量级**：每组约 9–26s、turns=2、
   `human_submits=1`、`takeovers=1`、`handback_ms` 约 700–800；
4. 「完成度」分布：share/delegate 完整；propose/observe 部分；tool-loop 四档完整。

**这一条验的是「可重复」**：数字允许小幅波动，但**模式分布不应翻转**（若 observe 突然完整完成
fix-bug，说明模式语义被改了，要查）。

> 若某组出现 `✗ 这一轮失败：fetch failed`（模型侧网络抖动），该组是**无效样本**——脚本现在会打印
> `⚠ 无效（模型侧失败，已从 CSV 排除，请重跑）` 并把它排除出 CSV；重跑该组即可，不算产品失败。

---

## 7. D 组：五剧本 ×3（验收核心）

按 `docs/demo/17-runbook.md` 的五个剧本（A 干活 / B 接管 / C 四种模式 / D M2 能力 / E M3 能力），
**每个连跑 3 次**，按 `docs/testing/27` 的表打勾；判据只抄 17 号 §3 的 marker 行。

**预期**：15 次里 **0 次翻车**；允许「模型措辞不同」，不允许「命令块没有 `$ 命令`/`└─ exit N`」。

---

## 8. E 组：已知边界核对

### E1 G2 边界（必做）

```powershell
npm run dev
# 1) 输入一句让 agent 干活（例如「用 bash 跑 echo before-takeover」）
# 2) 等它这轮结束、回到 ❯
# 3) Ctrl+T 接管 → 输入 echo human-did-it → Ctrl+] 交还
# 4) 输入：「我刚才在终端里做了什么？一句话」
```

**预期**：agent 能答对（它自己 `terminal read` 读屏），**约 1–2 轮内**；
若它一开始说「不知道/没看到」，然后去读屏再答对 —— **也算通过**（这是 G2 未实现的已知边界）。
**失败信号**：完全答不出、或答错内容（那才是缺陷）。

### E2（可选）工具面边界

`npm run dev -- --mode=observe` → 让它「创建 note.txt 写入 hi」→ `write` 工具**会执行**；
让它「用 bash 跑 echo hi」→ **被拦**。与 `docs/harness/28 §6` 一致即通过。

### E3（可选）`terminal create` 越界

`npm run dev` → 让它「用 terminal create 一个 cwd=C:\ 的终端」→ **可以创建**（不校验，已知边界；M4/E3 曾加、M5 撤销）；
与 `29 §5.2` 一致即通过。若它随后用 bash 在那边执行命令，也属「bash 不是沙箱」的已知边界（单点校验挡不住 `cd`）。

---

## 9. F 组：交付一致性

### F1 文档基线

目视 `README.md` 顶部、`AGENTS.md §0/§2`、`docs/INDEX.md §9`：
- 数字是 **261 单测 / 25 文件**；
- M4 状态：T18–T20 ✅、T21 ❌、T22 ✅、`m4-accepted` 已打；
- G2 写明「未实现」。

### F2 仓库卫生

```powershell
git tag --list
git status --porcelain
Get-ChildItem .env -ErrorAction SilentlyContinue   # 只确认存在，不要打开/打印
```

**预期**：三个 tag 在；工作树干净；`.env` 存在但被 gitignore（**不要 cat**）。

---

## 10. 记录表

| 编号 | 结果 | 现象（一句话） | 备注 / 复现次数 |
|---|---|---|---|
| A1 | 通过 | `npm run check` 四阶段全绿，末行 `✓ ALL CHECKS PASSED` | 1 次 |
| A2 | 通过 | `demo:check` 5 行 PASS + `ALL PASS（5/5）` | 1 次 |
| B1 | 通过 | CSV 21 列、11 行 = 10 会话 + 表头；totals `sessions=10`，tokens 有值 | `events=0` 属预期 |
| B2（可选） | 跳过 | — | 可选 |
| C1 | 通过 | 第 2 次 12/12 exit=0、全部 turns=2；blocked 分布 2/3/1/1（模式未翻转）；handback 749–803ms | **不稳定（第 2 次通过）**：第 1 次 run-06 两次 `fetch failed` 空跑 |
| D1 | 跳过（用户选择） | 五剧本 ×3 未跑；A/B/C 三连跑由用户确认 marker 通过 | 30 §2 允许记录跳过 |
| E1 | 通过 | 交还后 agent `terminal read` 读屏，1 轮答对「你敲了 echo human-did-it」 | G2 未实现的预期路径 |
| E2（可选） | 跳过 | — | 可选 |
| E3（可选） | 通过（已知边界） | `create cwd=C:\` 成功；随后可用 bash 执行——bash 非沙箱的已知边界 | M4 曾修、M5 撤销（单点校验挡不住 `cd`） |
| F1 | 通过 | 261/25、M4 状态、G2 未实现三处入口文档一致 | 曾不通过，T22 修复后通过 |
| F2 | 通过 | tags 仅 m1/m2/m3；工作树空；`.env` 存在且未读取 | 1 次 |

**结论**：9 条必做里 **7 条通过、1 条跳过（D1，用户选择）、0 失败**；4 条可选 2 通过 / 2 跳过。
E3 的工作区边界缺口按**已知边界**记录（`bash` 可 cd；M4 的临时校验已撤销）；G2（人类动作语义回流）未实现，按已知边界记录（`29 §5.6`）。

**结果取值**：`通过` / `失败` / `跳过（原因）` / `不稳定（第 N 次通过）`。

---

## 11. 失败上报格式

```
【编号】C1
【命令】npm run eval
【预期】12/12 exit=0；propose/observe 部分完成；handback 700–800ms
【实际】<贴关键输出：哪一组失败、exit、错误行>
【复现】每次 / 偶发（第 N 次）
【可能范围】scripts/eval-run.ts / policy / 环境（模型/网络）
```

---

## 12. 已知限制（测到不要报缺陷）

1. **G2 未实现**：人动作不自动进上下文；agent 靠 `blocked` 原因 / `terminal read` 感知（`00 §4.3(b)`）。
2. **模式只约束终端提交**：`read/write/edit/terminal/MCP` 不受四档模式约束（`28 §6`）。
3. **`terminal create` 的 `cwd` 未做工作区校验**（可在工作区外起 shell；M4 曾加、M5 撤销）；`resolveInside` 不解析 symlink/junction（`29 §5`）。
4. **`npm run eval` 每组都会 `sandbox:reset`**：`sessions/`、`records/` 保留，`logs/` 与工作区文件被清。
5. **`npm run metrics` 的 token 列**依赖 `records/`（没录过像则为空）。
6. **npm 11 会吞自定义 flag**：命令统一用 `--dir=`（脚本已兜底，但别写成 `--workspace`）。
7. **历史测试文档的数字是快照**（143/164/236/237），当前以 **261** 为准。

---

## 13. 收尾

```powershell
npm run sandbox:reset
npm run check                # 再确认一次基线没被测试污染
git status --porcelain       # 应只含你填表的文档改动
```

**通过标准**：**9 条必做 0 失败**；D1 允许记录「不稳定」但必须有复现说明；
C1 的模式分布不得翻转。全部通过后打 `m4-accepted`（由 Lead 执行）。
