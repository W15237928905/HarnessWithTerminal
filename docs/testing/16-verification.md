# 16 · 验证命令说明（一键 + 三条基础）

> 回答「怎么验证项目还能不能跑」。**首选一键命令 `npm run check`**；下文逐条解释三条基础命令，便于定位。
> **演示相关**（`npm run term` / `npm run dev` / 手工检查）见
> [`../demo/17-runbook.md`](../demo/17-runbook.md)（含 §0.1 的 5 marker）。
> 设计取舍看 `docs/00`–`docs/11`；手工验收结论看 [`30-acceptance-history.md`](30-acceptance-history.md)（M1–M4）；缺陷史看 [`14-fixes-summary.md`](14-fixes-summary.md)。

---

## 0. 一键命令与三条基础命令

在项目根目录（`E:\HarnessWithTerminal`）执行：

| # | 命令 | 验证什么 | 需要模型？ | 耗时 | 通过标准 |
|---|---|---|---|---|---|
| 0 | `npm run check` | **一键全检**：typecheck + 单测 + 终端演示 + 演示自检 | ❌ | ~1min | `ALL CHECKS PASSED`（失败即停并指明步骤） |
| 1 | `npm run typecheck` | 类型系统一致性 | ❌ | ~5s | **无输出**（0 错误） |
| 2 | `npm test` | 行为正确性（277 条） | ❌ | ~40s | `Tests 277 passed` |
| 3 | `npm run sandbox:reset` → `cd sandbox; node --test` | 演示工作区基线 | ❌ | ~2s | **pass 1 / fail 2** |

> `npm run check` = `scripts/check-all.ts`（串起 typecheck → 单测 → `term-demo` → `demo-check`）。
> `npm run typecheck` 等价 `tsc -p tsconfig.json --noEmit`。
>
> 只想分项跑三条基础命令：

```powershell
npm run typecheck; npm test
npm run sandbox:reset; cd sandbox; node --test; cd ..
```

---

## 1. `npm run typecheck` —— 类型检查

**测什么**：整个 `src/`、`scripts/`、`test/` 在 `strict` + `noUncheckedIndexedAccess` 下能否通过编译。

**为什么值**：5 秒内发现「改了接口没改调用方」「`undefined` 没处理」这类问题，是提交前最便宜的一道闸。

**预期**：**什么都不输出**（`--noEmit` 不产文件，成功即静默）。

**失败长什么样**：

```
src/harness/tools.ts(120,7): error TS2322: Type 'string' is not assignable to type 'number'.
```

→ 按 `文件(行,列)` 定位；不要用 `any` / `@ts-ignore` 绕过（唯一例外：`anthropic.ts` 的 SSE 事件体）。

---

## 2. `npm test` —— 自动化测试（277 条 / 27 文件）

### 2.1 三种测法

| 类型 | 怎么做 | 特点 |
|---|---|---|
| **纯逻辑** | 构造对象、喂合成数据 | 毫秒级、无副作用 |
| **真 PTY 集成** | 真 spawn `pwsh`，写命令读屏幕 | 秒级、依赖本机 PowerShell、跑完自动 kill |
| **静态扫描** | 读源码解析 import | 毫秒级，把架构规则变成断言 |

### 2.2 文件清单（277 条怎么分）

| 文件 | 条数 | 管什么 |
|---|---|---|
| `test/arch.test.ts` | 11 | 架构不变量：依赖方向、`node-pty` 唯一入口、只有 cli 读 stdin、provider 隔离、工具面 5 个、M3 新文件的依赖方向 |
| `test/terminal/state.test.ts` | 19 | 状态机、两级「是否在等输入」（含中文问句） |
| `test/terminal/floor.test.ts` | 19 | 控制权：租约 / 抢占 / handback / 过期 / 事件 |
| `test/terminal/submit.test.ts` | 13 | `submit` + `BeforeSubmit` 钩子（allow/block/rewrite/异常/人绕过）+ 钩子期间抢占/释放/过期的竞态回归 |
| `test/terminal/manager.test.ts` | 6 | 多终端生命周期 + `resizeAll` + `cursor()` |
| `test/terminal/events.test.ts` | 14 | 事件流：seq / JSONL / 合流 / `keys` 来源归因 / `interrupt` 事件 |
| `test/terminal/ondata.test.ts` | 2 | 接管输出通道（原始字节，含 ANSI） |
| `test/terminal/osc.test.ts` | 13 | OSC 633/133/1337 增量解析、跨 chunk 切断 |
| `test/terminal/screen.test.ts` | 10 | `@xterm/headless` 屏幕模型、备用屏、宽字符 |
| `test/harness/guard.test.ts` | 17 | 21 条危险命令规则、级别、改写建议 |
| `test/harness/policy.test.ts` | 14 | 四档模式、ask/block/rewrite、无人可问 fail-closed |
| `test/harness/loop.test.ts` | 2 | 工具回调配对（一轮多命令不乱序） |
| `test/tools.test.ts` | 14 | 路径越界、按键映射、工具注册表、`terminal read` 的 cwd、`edit` 的 CRLF 兼容 |
| `test/config.test.ts` | 10 | `.env` 解析、端点拼接、`redact` |
| `test/security/no-secrets.test.ts` | 4 | **密钥安全回归**：`.env` 被忽略/未跟踪/无 key 形态/模板占位符 |
| `test/e2e/scenarios.test.ts` | 4 | 三剧本：改文件闭环、人接管→blocked→handback、propose/delegate 策略 |
| `test/capability/skill.test.ts` | 17 | **M2**：frontmatter / allowed-tools / 扫描 / 系统提示段 / refresh |
| `test/capability/mcp.test.ts` | 21 | **M2**：分页、大结果落盘、崩溃摘除、base64 不进上下文、工具名 |
| `test/capability/registry.test.ts` | 11 | **M2**：唯一组装点 + 唯一裁决点、ask 走 policy、fail-closed |
| `test/terminal/env.test.ts` | 22 | **M2**：L0 快照/剔除密钥、profile 合并、指纹、setup 重放（含显式 setup） |
| `test/harness/store.test.ts` | 6 | **M3**：会话 JSONL 读写、latest、坏行跳过、prune |
| `test/harness/context.test.ts` | 6 | **M3**：确定性截断、边界不拆 tool 对、`mergeTurnDelta`（D1 回归） |
| `test/harness/subagent.test.ts` | 4 | **M3**：工具面裁剪、独立终端、策略钩子、不可递归 |
| `test/harness/recorder.test.ts` | 3 | **M3**：录制落盘、按轮回放、文件缺失 |
| `test/harness/metrics.test.ts` | 4 | **M4**：事件计数/交接延迟/会话汇总/CSV |
| `test/cli/intervention.test.ts` | 10 | **G2 v1**：per-terminal tracker（handback/keys/interrupt、agent 忽略、多终端、closed、快照 confirm）+ 中性通知格式 |
| `test/e2e/g2-cli.test.ts` | 1 | **G2 v1**：真实 CLI（replay）验证无 pending 不注入、`/run` handback 后下一轮注入、确认后不重复 |

### 2.3 预期输出

```
Test Files  27 passed (27)
     Tests  277 passed (277)
  Duration  ~45s
```

中途 2 次 `AttachConsole failed` 堆栈是 node-pty 子进程噪音（`AGENTS §10` 陷阱 6），不影响结果。

### 2.4 只跑一部分（改完某模块时）

```powershell
npx vitest run test/arch.test.ts              # 架构（13ms）
npx vitest run test/terminal/floor.test.ts    # 控制权
npx vitest run test/harness                    # 策略 + 规则 + 循环
npx vitest run test/e2e                        # 三剧本（~11s）
npx vitest                                     # watch 模式
```

### 2.5 失败怎么定位

| 失败文件 | 先想 |
|---|---|
| `arch.test.ts` | 新增了跨层 import / 第二个 `pty.spawn` / 多了 `console.log` |
| `floor` / `submit` | 控制权语义被改（谁持有、何时交还） |
| `tools` | 路径检查、`edit` 匹配、按键映射 |
| `e2e` | 三条主链路：工具闭环 / 接管 / 策略 |
| `security` | **立刻停下**：可能把 `.env` 或 key 形态的东西提交了 |

---

## 3. 沙箱基线：`npm run sandbox:reset` + `node --test`

**测什么**：确认「演示用工作区」处于**可复现的初始状态**。

`npm run sandbox:reset` 做两件事：

```powershell
git checkout -- sandbox    # 还原被 agent 改过的文件
git clean -fdx sandbox -e sandbox/.harness/sessions -e sandbox/.harness/records
# 删掉 agent 新建的文件与 .harness 日志；**保留会话记忆与录像**（想清空自己删对应目录）
```

**基线验证**：

```powershell
cd sandbox
node --test          # 期望：pass 1 / fail 2
```

| 结果 | 含义 |
|---|---|
| `pass 1 / fail 2`（`5 !== 6`、`1 !== -6`） | ✅ 正确：`mul` 的演示 bug 还在，A3 用例才有意义 |
| `pass 3 / fail 0` | ❌ 基线坏了：agent 修过且被提交/未重置 → 先 reset；仍不对查 `git log sandbox/` |
| 文件不存在 | `git checkout -- sandbox` 可恢复 |

---

## 4. 什么时候跑

| 场景 | 跑什么 |
|---|---|
| 改完一处代码 | `npm run typecheck` + 相关单测文件 |
| 提交前 | `npm run typecheck` + `npm test`（必须全绿） |
| 改了终端层 | 上面 + `npm run term`（见 `../demo/17-runbook.md`） |
| 改了工具/循环/策略 | 上面 + `npm run agent -- "跑一个真实小任务"` |
| 演示/答辩前 | `npm run check` + `npm run demo:check`（或三条基础命令全跑）+ 按 [`../demo/17-runbook.md §0`](../demo/17-runbook.md) 准备 |

### 自动化抓不到、必须人做的

`Ctrl+T`/`Ctrl+]` 真按键、窗口标题、退格渲染、模型自然语言行为——清单见
[`../demo/17-runbook.md §3`](../demo/17-runbook.md) 与 [`30-acceptance-history.md`](30-acceptance-history.md)。

---

## 5. 一页速查

```powershell
cd E:\HarnessWithTerminal

npm run check                          # 0) 一键全检（推荐）
npm run typecheck                      # 1) 无输出 = 通过
npm test                               # 2) 277 passed
npm run sandbox:reset                  # 3a) 重置工作区（保留 sessions/records）
cd sandbox; node --test; cd ..         # 3b) 应 pass 1 / fail 2

# 演示版（见 demo/17-runbook.md）
git switch --detach m4-accepted
npm run sandbox:reset && npm run dev
```
