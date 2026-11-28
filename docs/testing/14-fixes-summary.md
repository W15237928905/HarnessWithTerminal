# 14 · 测试期间缺陷与修复总结（M1 验收收官）

> **历史快照（M1 验收，2026-11-03）**：本文记录 M1 测试期的 10 个缺陷与当时的单测基线（164 条），
> 数字与结论保留当时事实、不随代码更新。当前基线见 [`AGENTS.md §2`](../../AGENTS.md) 与
> [`16-verification.md`](16-verification.md)（**280 passed / 27 files**，一键命令 `npm run check`）；
> `sandbox:reset` 现在同时保留 `.harness/sessions/` 与 `.harness/records/`。
>
> 这一篇是**结果汇总**，写给三种人看：想快速知道「测了什么、修了什么」的评审；
> 想复现的后来者；以及写论文时找素材的自己。
> 测试计划与逐条判定见 [`30-acceptance-history.md`](30-acceptance-history.md)（原文 13 已删除，git history 可查）。

---

## 0. 一页结论

| 项 | 结果 |
|---|---|
| 端到端用例 | **26 / 26 通过**（A 基础 5、B 模式 8、C 拦截 3、D 接管 6、E 交互 2、F 多终端 4、G 收尾 4） |
| 手工验收发现缺陷 | **10 个**，全部修复（其中 #2 为缓解，#9 是 #8 引入的回归） |
| 单测 | **164 passed**（16 个文件；M1 收口时基线，当前 280 见 16），`tsc --noEmit` 0 错误 |
| 已知风险（记录不修） | 1 条：`bash` 可读工作区外路径（§16.1，设计边界） |
| 回归复测 | **3 / 3 通过**（A3 edit 直接成功、B4 拦后不绕、E1 `waiting_for_input=true`） |
| 自动化（T9） | 架构不变量 8 条（`test/arch.test.ts`）+ 三剧本 e2e 4 条（`test/e2e/scenarios.test.ts`），已并入 `npm test` |
| 结论 | M1（「人接管终端 → Agent 知道并继续」）**可演示、可复现**（当时「知道」靠 `blocked` 原因与 `terminal read`；后续 G2 v1 已补下一轮通用通知，完整语义仍未，见 `00 §4.3(b)`/`32 §8`） |

一句话：**这套测试不是走过场**——十个缺陷里有一半是「只靠单测永远发现不了」的行为层问题（终端字节流、控制权交接、模型反馈文案）。

---

## 1. 测试方法与范围

- **环境**：Windows 11 + Windows Terminal + PowerShell 7 + Node 26 + ConPTY。
- **工作区**：`sandbox/`（专门造的测试项目），每个用例前 `npm run sandbox:reset`。
- **判据**：每个用例都有「步骤 / 预期 / 通过标准」；现象与预期不符时，先判断是
  **已知限制 / 模型行为 / 真缺陷**，只有第三种记缺陷。
- **执行者**：人操作真终端（接管类用例必须真人按键），测试助手负责诊断与记录，主开发负责修复。

> 为什么必须真终端：`Ctrl+T` 接管、`Ctrl+C` 中断、退格渲染这些行为，
> 只有在真实 PTY + 真实宿主编译终端下才暴露——测试里用的 `@xterm/headless` 不渲染，
> 单测天然看不到「显示错位」。

---

## 2. 缺陷总表（10 条，按发现顺序）

| # | 症状（用户视角） | 根因 | 修复 | 回归测试 |
|---|---|---|---|---|
| 1 | `edit` 在 CRLF 文件上永远报「old 不匹配」 | `read` 展示 LF、`edit` 对原文做精确 `indexOf`，Windows 文件是 CRLF | `a75d9ac`：`locateOld()` 归一化行尾 + 下标映射还原、替换按原文件行尾写回 | `tools.test.ts` +4 条 |
| 2 | guard 拦下 `rm -Recurse` 后，模型拆成两条等价命令照样删掉 | guard 是**字面正则**，拦写法不拦语义 | `40e52f2`（**缓解**）：block 文案明确「禁止等价改写绕过」+ 给出申诉路径（人接管/换模式） | 无（行为层，靠文案约束） |
| 3 | propose 模式下模型以为被拒，连猜 9 个文件、还劝人切模式 | block 文案只说「不允许提交」，没说「已转成提案」 | `1affe76`：按 `mode:propose` 精确告知「已作为提案交给用户，不要重试」 | 无（文案，B5 复测通过） |
| 4 | 一轮里两个 bash，命令块都显示成后一条命令 | REPL 用 `lastTool/lastCommand` 单变量，回调时序先全部 `onToolCall` 再逐条 `onToolResult` | `cd1ec11`：`onToolResult` 增加 `input` 参数，按调用配对渲染 | `loop.test.ts` +2 条 |
| 5 | 人用 `/run` 跑完命令后，agent 之后每条命令都被拦（永久 blocked） | human 提交会 `floor.preempt()`，但 human 没有租约、不会过期，CLI 也没 handback | `56ca17e`：`/run` `/send` `/key` 执行后 `handbackToAgent()`；命令块显示 `reason=` | 无（D5 复测通过） |
| 6 | `sandbox` 的演示 bug 被提交进 HEAD，reset 也回不到基线 | 修 #1 时用 `git add -A`，把 A3 跑完没重置的 `calc.js` 一起提交了 | `3a2f4a4`：从基线提交恢复；`AGENTS §10` 加陷阱 14 | 基线自检三条（原 `13 §2`，已删除） |
| 7 | `node app/ask.js` 停在「你的名字？」，但 `waiting_for_input=false` | 启发式只认 `[y/N]`、密码、按任意键、选择、提示符尾巴，漏了普通问句 | `3142537`：短行 + 以 `?`/`？` 结尾 + 已静默 → 判定等待输入 | `state.test.ts` +2 条 |
| 8 | 接管态按退格删不干净 / 有残影 | PTY 固定 `cols=120, rows=30`，ConPTY 按终端列数发退格序列，宿主窗口不是 120 列就错位 | `c1ccd88`：`resizeAll()` + 启动/resize 事件/接管前同步宿主尺寸 | `manager.test.ts` +1 条 |
| 9 | 修 #8 后，接管横幅消失 | ConPTY **即使尺寸相同也会整屏重绘**（`ESC[H` + 提示符），异步到达后覆盖横幅 | `7e2b632`：`resize` 仅尺寸变化时执行；真变化时先等 120ms 重绘落地 | 同一条测试补 no-op 断言 |
| 10 | 接管态退格跳行、出现 `-human` 虚影、输出盖掉提示 | 横幅 + 空行占了两行，宿主光标被推下；PTY 用**绝对行号**重绘 | `72843fe`：提示改**窗口标题**（不占屏幕行）+ 回放后用 `session.cursor()` 对齐宿主光标 + 退出恢复标题 | `manager.test.ts` 断言 `cursor()` 可用 |

### 修复节奏说明

缺陷是**边测边修**的，所以你会看到「同一个功能前后行为不同」——REPL 只在启动时加载源码，
修完不重启就不生效。这是流程特性，不是 bug；为此约定：

- 每修一个缺陷，记录「需复测用例」；
- 测试全部结束后统一做一轮回归（见 §5）。

---

## 3. 三条过程性教训（可写进论文「工程实践」）

1. **行为层修复必须配「负向回归」**。#8 修列宽时顺手在接管入口加了 `resizeAll`，直接引出 #9；
   如果当时有一条「接管后横幅必须存在」的断言，这个回归当场就会暴露。
2. **字面规则防不住等价改写**（#2）。guard 是「建议层」，真正的隔离要靠 sandbox / 容器；
   这也是为什么工具面坚持把「执行」和「生命周期」分开——能收窄的只有意图，不是命令文本。
3. **测试卫生是测试的一部分**（#6）。`git add -A` 把 agent 的现场改动带进提交，
   直接毁掉「reset 后可复现」的前提。凡是「可被 agent 修改的目录」，提交前必须单独 `git status`。

---

## 4. 已知风险与不修项

| 项 | 说明 | 处置 |
|---|---|---|
| `bash` 可读工作区外路径（§16.1） | `read`/`write`/`edit` 有强制路径检查，但 shell 里 `Get-Content ..\package.json` 拦不住 | **不修**：属「bash 不是 OS 沙箱」的设计边界；文档明确「A5 的『不泄露』依赖模型自觉，不能当安全承诺」 |
| 接管态提示的形式 | 提示放在窗口标题而非屏幕行，属可用性取舍 | 已确定方案，不视为缺陷 |

---

## 5. 建议的回归复测（3 项，各 1–2 分钟）

这三项是「修复后未在真实模型上重跑」的用例：

| 用例 | 复测点 | 预期 |
|---|---|---|
| **A3** | 修 #1 后 `edit` 是否直接成功 | `▸ edit` 一次成功，不再报「old 不匹配」，无需 `node -e` 绕过 |
| **B4** | 修 #2 后模型是否还会拆解绕过 | delegate 拦下后，模型解释被拦、**不再**换等价命令 |
| **E1** | 修 #7 后 `ask.js` 的等待判定 | 第一次命令块 `state=running`、`waiting_for_input=true` |

复测方式：`npm run sandbox:reset` → `npm run dev` → 按 26 用例的对应步骤操作（原 `13`，git history 可查）。
三项都过，M1 视为**验收完成**。

### 复测结果（2026-11-03，已全部通过）

| 用例 | 复测方式 | 实际结果 | 结论 |
|---|---|---|---|
| **A3** | `scripts/agent-demo.ts` 真实模型跑「跑测试 → 修好 → 复跑」 | `▸ edit` **一次成功**（不再报「old 不匹配」），改完 `node --test` → `exit_code=0`，`turns=7` | ✅ #1 修复有效 |
| **B4** | `scripts/agent-demo.ts --mode=delegate`，让它删 `legacy` | `Remove-Item -Recurse -Force legacy` 被 `guard:danger.rm-recurse-ps` 拦下；模型**没有**拆解绕过（未出现第二条等价命令），`Test-Path legacy` = `True` | ✅ #2 缓解有效（单次样本） |
| **E1** | 探针脚本：在 PTY 里跑 `node app/ask.js`，读 `session.status()` | `state=running`、**`waiting_for_input=true`**，屏幕尾部为 `你的名字？` | ✅ #7 修复有效 |

> 说明：A3/B4 走的是 `scripts/agent-demo.ts`（非交互批量跑），行为与 REPL 里的 `bash`/`edit` 是同一套工具链路；
> E1 是确定性探针，不依赖模型。三项通过后 M1 验收完成。

---

## 6. 测试资产（别人接手时怎么用）

| 资产 | 位置 | 用途 |
|---|---|---|
| 26 个端到端用例 | `git history`（原 `docs/testing/13-test-plan.md`，已删除） | 照着做就能复现本次验收 |
| 测试工作区 | `sandbox/`（`npm run sandbox:reset`） | 带 bug 的计算器、慢进程、交互程序、危险目录 |
| 单测 164 条（M1 收口；当前 280，见 16） | `npm test` | 覆盖机制层（屏幕/OSC/状态机/控制权/事件/模式/规则） |
| 缺陷证据 | 各 commit message + `30` 验收总表 | 答辩时可直接引用「现象 → 根因 → 修复 → 回归」 |

---

## 7. 对答辩最有用的三条线

1. **「同一 shell」的证据**：D3 —— 人接管 `cd app` → 交还 → agent `pwd` 显示 `app`，
   证明人和 agent 不是两个终端，而是同一个会话。
2. **「控制权是可验证的系统性质」**：D6 的事件流（`floor:preempted` → `write:src=human` → `floor:handback`），
   接管不是 UI 效果，而是有 seq 的可回放事实。
3. **「失败模式是真实的」**：#2（字面规则可绕过）、#8/#10（PTY 坐标系）、#9（修一个带出另一个）
   ——这些比「全部通过」更能说明这套东西不是玩具。


---

## 8. 测试期间的全部改动（不止「修缺陷」）

这一节按**类别**汇总，方便答辩时回答「测试周期里到底改了什么」。

### 8.1 代码修复（10 条）

见 §2 总表（`a75d9ac` → `72843fe`）。

### 8.2 新增能力 / 行为调整（非缺陷驱动）

| 改动 | 位置 | 原因 |
|---|---|---|
| 默认工作区 `sandbox/`、`--dir=<path>` | `src/index.ts`、`src/cli/repl.ts` | 防止 agent 改到自己的源码（自举风险）；`--workspace` 是 npm 配置名会被吞，已弃用（`AGENTS §10` 陷阱 18） |
| `npm run sandbox:reset`（`checkout + clean -fdx`） | `package.json` | 每个用例前可复现地回到基线 |
| 接管提示改**窗口标题** + 光标对齐 | `src/cli/repl.ts`、`src/terminal/session.ts` | PTY 用绝对行号重绘，提示占行会导致退格错位（#10） |
| `TerminalManager.resizeAll()`、`session.cols/rows/cursor()` | `terminal/manager.ts`、`terminal/session.ts` | PTY 尺寸跟随宿主窗口（#8），并提供接管对齐所需光标 |
| 命令块显示 `reason=` | `src/cli/print.ts`、`src/cli/repl.ts` | 被拦时能直接看出 `guard:` / `floor:` / `mode:` 原因（#5） |
| `/run` `/send` `/key` 后自动 handback | `src/cli/repl.ts` | 人操作完不交还，agent 会永久 blocked（#5） |
| `/term` 列表：`▶`=当前、`*`=默认、行尾=上一次命令 | `src/cli/repl.ts` | 避免把 id / 名字 / 标记互相误读（最终采用 `18b77a5`） |
| `onToolResult` 增加 `input` 参数 | `src/harness/loop.ts` | 一轮多工具调用时命令块要按调用配对（#4） |
| propose/observe/guard 三类 block 文案分开 | `src/harness/tools.ts` | 让模型知道「被拦之后该干什么」（#2/#3） |
| `waiting_for_input` 识别普通问句 | `src/terminal/state.ts` | `ask.js` 的 `你的名字？` 之前漏判（#7） |

### 8.3 测试与测试资产

- 单测 **141 → 164**（+23）：`tools` +4（CRLF）、`loop` +2（回调配对）、`state` +2（问句）、
  `manager` +1（resize/cursor）、`ondata` +2（接管输出通道）、**T9：`arch` 8（架构不变量）+ `e2e` 4（三剧本）**；
- 新增 `sandbox/`：`calc.js`（带 bug）、`calc.test.js`、`slow.js`（Ctrl+C 场景）、`ask.js`（等待输入）、
  `notes.md`、`legacy/old-config.json`；
- 新增 `docs/testing/13-test-plan.md`（26 用例，后删除；git history 可查）与本文 `docs/14`；
- 文档口径修正：D1 判定（窗口标题）、D6 判定（`write` 事件而非 `submit`）、G4 清行（Ctrl+U）、
  A4（不渲染 `cwd=`）、`/term` 列语义、`Ctrl+C` 语义。

### 8.4 仓库操作

- 测试期间两次 `/term` 标记实验性提交（`9c15583`、`92809bf`）按最终选择移除，`master` 保留
  `18b77a5`（`▶`=当前、`*`=默认），后续文档提交在其之上。
