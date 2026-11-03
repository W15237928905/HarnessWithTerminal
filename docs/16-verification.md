# 16 · 验证命令说明（四条命令怎么用、在测什么）

> 面向「想验证这个项目还能不能跑」的人：自己、评审、答辩老师。
> 这一篇只讲**验证**；设计取舍看 `docs/00`–`docs/11`，用例细节看 `docs/13`，缺陷记录看 `docs/14`。

---

## 0. 四条命令总览

在项目根目录（`E:\HarnessWithTerminal`）执行：

| # | 命令 | 验证什么 | 需要模型？ | 耗时 | 通过标准 |
|---|---|---|---|---|---|
| 1 | `npm run typecheck` | 类型系统一致性 | ❌ | ~5s | **无输出**（0 错误） |
| 2 | `npm test` | 行为正确性（164 条） | ❌ | ~25s | `Tests 164 passed` |
| 3 | `npm run term` | 真 PTY + shell integration | ❌ | ~10s | 每个场景 `detectedBy=osc` |
| 4 | `npm run sandbox:reset` → `cd sandbox; node --test` | 演示工作区基线 | ❌ | ~2s | **pass 1 / fail 2** |

> `npm run typecheck` 就是 `tsc -p tsconfig.json --noEmit`，两者等价。
> 想一次性跑完前三条：

```powershell
npm run typecheck; npm test; npm run term
```

---

## 1. `npm run typecheck` —— 类型检查

**测什么**：整个 `src/` 在 `strict` + `noUncheckedIndexedAccess` 下能否通过 TypeScript 编译。

**代码范围**：`tsconfig.json` 的 `include`（`src/`、`scripts/`、`test/`）。

**为什么它重要**：这是唯一能一次性发现「改了接口没改调用方」「`undefined` 没处理」的手段；
它不跑代码，所以 5 秒内出结果，适合每次保存后跑。

**预期**：**什么都不输出**（`--noEmit` 不产文件，成功即静默）。

**失败长什么样**：

```
src/harness/tools.ts(120,7): error TS2322: Type 'string' is not assignable to type 'number'.
```

→ 看 `文件(行,列)` 直接定位；这类错误**不要**用 `any` 或 `@ts-ignore` 绕过（除 `anthropic.ts` 里 SSE 事件体这个已记录的例外）。

---

## 2. `npm test` —— 自动化测试（164 条 / 16 文件）

**测什么**：机制层单元测试 + 架构不变量 + 三条端到端剧本。

### 2.1 测试方法分三类

| 类型 | 怎么做 | 特点 |
|---|---|---|
| **纯逻辑**（多数） | 构造对象、喂合成数据 | 毫秒级、无副作用、可在任何机器跑 |
| **真 PTY 集成**（floor / submit / manager / events / ondata / e2e / term 相关） | 真的 spawn `pwsh`，写入命令、读屏幕 | 秒级；**依赖本机有 PowerShell**；跑完会自动 kill |
| **静态扫描**（`arch.test.ts`） | 读源码文本、解析 import | 毫秒级；把架构规则变成断言 |

### 2.2 文件清单（164 条怎么分）

| 文件 | 条数 | 管什么 |
|---|---|---|
| `test/arch.test.ts` | 8 | 架构不变量：依赖方向、`node-pty` 唯一入口、只有 cli 读 stdin、无游离 `console.log`、provider 隔离、工具面 5 个 |
| `test/terminal/state.test.ts` | 19 | 状态机、两级「是否在等输入」（含中文问句） |
| `test/terminal/floor.test.ts` | 19 | 控制权：租约 / 抢占 / handback / 过期 / 事件 |
| `test/terminal/submit.test.ts` | 10 | `submit` + `BeforeSubmit` 钩子（allow/block/rewrite/异常/人绕过） |
| `test/terminal/manager.test.ts` | 6 | 多终端生命周期 + `resizeAll` 同步 + `cursor()` |
| `test/terminal/events.test.ts` | 13 | 事件流：seq / JSONL / 合流 |
| `test/terminal/ondata.test.ts` | 2 | 接管输出通道（原始字节，含 ANSI） |
| `test/terminal/osc.test.ts` | 13 | OSC 633/133/1337 增量解析、跨 chunk 切断 |
| `test/terminal/screen.test.ts` | 10 | `@xterm/headless` 屏幕模型、备用屏、宽字符 |
| `test/harness/guard.test.ts` | 17 | 20 条危险命令规则、级别、改写建议 |
| `test/harness/policy.test.ts` | 14 | 四档模式、ask/block/rewrite、无人可问 fail-closed |
| `test/harness/loop.test.ts` | 2 | 工具回调配对（一轮多命令不乱序） |
| `test/tools.test.ts` | 13 | 路径越界、按键映射、工具注册表、`edit` 的 CRLF 兼容 |
| `test/config.test.ts` | 10 | `.env` 解析、端点拼接、`redact` |
| `test/security/no-secrets.test.ts` | 4 | **密钥安全回归**：`.env` 被忽略/未被跟踪/已跟踪文件无 key 形态/模板只有占位符 |
| `test/e2e/scenarios.test.ts` | 4 | 三剧本：改文件闭环、人接管→blocked→handback、propose/delegate 策略 |

### 2.3 预期输出

```
Test Files  16 passed (16)
     Tests  164 passed (164)
  Duration  ~25s
```

中途出现的 2 次 `AttachConsole failed` 堆栈是 **node-pty 子进程**的已知噪音（`AGENTS §10` 陷阱 6），
不影响结果——只要最后是 `164 passed`、退出码 0 就是通过。

### 2.4 只跑一部分（改完某模块时）

```powershell
npx vitest run test/arch.test.ts                  # 架构（13ms）
npx vitest run test/terminal/floor.test.ts        # 控制权
npx vitest run test/harness                          # 策略 + 规则 + 循环
npx vitest run test/e2e                              # 三剧本（~11s）
npx vitest                                           # watch 模式
```

### 2.5 失败怎么定位

| 失败文件 | 先想 |
|---|---|
| `arch.test.ts` | 是不是新增了跨层 import / 第二个 `pty.spawn` / 多了 `console.log` |
| `floor` / `submit` | 控制权语义被改（谁持有、何时交还） |
| `tools` | 路径检查、`edit` 匹配、按键映射 |
| `e2e` | 三条主链路：工具闭环 / 接管 / 策略 |
| `security` | **立刻停下**：可能把 `.env` 或 key 形态的东西提交了 |

---

## 3. `npm run term` —— 终端层真机演示

**测什么**：在真实 PTY（`pwsh`）里跑 6 个场景，验证「PTY + 屏幕模型 + OSC + 状态机」这条链路。

**代码**：`scripts/term-demo.ts`（允许 `console.log` 的演示脚本，不属于产品代码）。

**6 个场景**：

| 场景 | 验证点 |
|---|---|
| 1 普通命令 | 命令块、`detectedBy=osc`、`exit=0` |
| 2 中文 + ANSI | UTF-8 与颜色不被破坏 |
| 3 多行输出 | 屏幕滚动后尾部快照正确 |
| 4 非零退出 | `cmd /c exit 7` → `exit=1`（PowerShell 只报 0/1，已知限制） |
| 5 子进程等输入 | `Read-Host` → `state=running` + `waitingForInput=true` |
| 6 人回答提示 | 写入 `y` 后恢复 `state=prompt` |

**预期（关键三行）**：

```
[echo]  state=prompt  detectedBy=osc  exit=0
最终状态: state=prompt detectedBy=osc waitingForInput=true
shell integration 已生效（检测来源为 OSC）
事件流: 85 条（seq 从 1 递增，可 toJSONL 回放）
```

**判读**：

- `detectedBy=osc` → shell integration 生效（**这是最重要的**，说明命令边界来自 OSC 633 而不是猜）；
- `detectedBy=heuristic` → 没注入成功（`cmd.exe` 或设了 `HARNESS_SI=0`），功能可用但边界靠猜；
  可用 `npm run term -- --no-si` 主动对比两条路径。

---

## 4. 沙箱基线：`npm run sandbox:reset` + `node --test`

**测什么**：确认「演示用工作区」处于**可复现的初始状态**。

`npm run sandbox:reset` 做两件事：

```powershell
git checkout -- sandbox    # 还原被 agent 改过的文件
git clean -fdx sandbox     # 删掉 agent 新建的文件与 .harness 日志
```

**基线验证**：

```powershell
cd sandbox
node --test          # 期望：pass 1 / fail 2
```

| 结果 | 含义 |
|---|---|
| `pass 1 / fail 2`（`5 !== 6`、`1 !== -6`） | ✅ 正确：`mul` 的演示 bug 还在，A3 用例才有意义 |
| `pass 3 / fail 0` | ❌ 基线坏了：agent 修过 bug 且被提交/未重置 → 先 reset；仍不对就查 `git log sandbox/` |
| 文件不存在 | `git checkout -- sandbox` 可恢复 |

---

## 5. 什么时候跑哪条

| 场景 | 跑什么 |
|---|---|
| 改完一处代码 | `npm run typecheck` + 相关单测文件（如 `npx vitest run test/terminal/floor.test.ts`） |
| 提交前 | `npm run typecheck` + `npm test`（必须全绿） |
| 改了终端层（pty/screen/osc/session） | 上面 + `npm run term`（确认 `detectedBy=osc`） |
| 改了工具/循环/策略 | 上面 + `npm run agent -- "跑一个真实小任务"`（真模型） |
| 演示/答辩前 | 四条全跑 + 手工三件事（见下） |
| 怀疑环境坏了 | `npm run term`（最快确认 PTY/shell integration 正常） |

### 自动化抓不到的（手工三件事）

`test/e2e` 覆盖机制，但下面这些必须真人 + 真终端（`docs/13` D 组）：

1. `Ctrl+T` 后窗口标题变 `已接管 … · Ctrl+] 交还`，输入直达 shell；
2. 退格删得干净、不跳行、无虚影；
3. `Ctrl+]` 后标题恢复 `HARNESS`，agent 能继续提交。

---

## 6. 一页速查

```powershell
cd E:\HarnessWithTerminal

npm run typecheck                      # 1) 无输出 = 通过
npm test                               # 2) 164 passed
npm run term                           # 3) 全部 detectedBy=osc
npm run sandbox:reset                  # 4a) 重置工作区
cd sandbox; node --test; cd ..         # 4b) 应 pass 1 / fail 2

# 演示版
git switch --detach m1-accepted
npm test && npm run sandbox:reset && npm run dev
```
