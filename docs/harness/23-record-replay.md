# 23 · 录制回放详解（T17）

> 面向三种读者：**评审/老师**（它解决什么问题）、**接手的人**（怎么用）、**要改它的人**（代码怎么读）。
> 实现只有一个文件：[`src/harness/provider/recorder.ts`](../../src/harness/provider/recorder.ts)（101 行）。
> 回放在**演示**里的用法归 [`demo/17 剧本 E`](../demo/17-runbook.md)；启动参数的完整列表归
> [`usage/12 §2`](../usage/12-usage.md)。

---

## 1. 它是什么、不是什么

**是**：把「模型这一侧的输出」按事件录成 JSONL，回放时**用一个假 provider 顶替真模型**。

```
正常     AgentLoop ──► AnthropicProvider ──► fetch/SSE ──► DeepSeek
录制     AgentLoop ──► RecordingProvider ──► AnthropicProvider ──► DeepSeek
                          │ 顺便把 ProviderEvent 写进 <workspace>/.harness/records/<name>.jsonl
回放     AgentLoop ──► ReplayProvider ──► 读 JSONL（不联网）
```

**不是**：不录终端、不录工具结果、不录时间轴。回放时 **`bash` / MCP 工具照常真执行**——
所以断网时仍能演示「agent 在共享终端里干活」这件事，只是模型不再临场发挥。

## 2. 为什么需要它（三个目的）

| 目的 | 具体场景 |
|---|---|
| **答辩兜底** | 现场断网 / 限流 / 额度用尽时，用录像完整重演演示剧本（`demo/17` 的 A–E）。这是唯一能对冲「现场网络」风险的手段 |
| **可复现** | 同一段录像可以反复重跑：评审能验证「同样的模型输出下，系统行为是否一致」；也是论文里对比实验的「同一输入」 |
| **省钱调试** | 某个 bug 只在高频调用下出现时，录一次就能稳定复现，不花 token、不受模型随机性影响 |

**为什么能这么做**：`ProviderEvent` 是所有上层唯一认的归一化层（`AGENTS §5.6`）。
录制包在这一层，所以「换 API 格式不会让已录数据失效」这条承诺自然成立。

## 3. 数据格式

一行一个事件，两个 turn 之间用分隔行隔开：

```jsonl
{"__request":true}
{"type":"text","delta":"我来看看"}
{"type":"tool_use","id":"call_1","name":"bash","input":{"command":"ls"}}
{"type":"stop","reason":"tool_use"}
{"__request":true}
{"type":"text","delta":"目录里有 …"}
{"type":"stop","reason":"end_turn"}
```

| 字段 | 含义 |
|---|---|
| `{"__request":true}` | **一次 `stream()` 调用的起点**。必须存在，因为回放要知道「一轮到哪结束」 |
| `type: text` | 文本增量（真模型是流式的，这里也逐条保留，回放时仍是流式观感） |
| `type: tool_use` | 工具调用（`input` 原样，回放时 loop 会真的去执行它） |
| `type: usage` | token 计数（回放时原样报告，方便对照） |
| `type: stop` | 结束原因（`tool_use` 会继续下一轮；`end_turn` 结束） |

**没有**存的东西：时间戳、请求体（system/messages/tools）。原因：
- 时间戳对回放没用（我们不追求「等比例加速重演」）；
- 请求体很大，且回放时真正需要的是**模型说了什么**，而不是当时问了什么；
- 少存东西 → 录像小、隐私暴露面小（对话内容仍会出现在 `text` 里，这不可避免，所以录像放在 `.harness/` 且 gitignored）。

## 4. 代码怎么读

### 4.1 `RecordingProvider`

```ts
export class RecordingProvider implements Provider {
  constructor(inner: Provider, file: string) {
    this.name = `record(${inner.name})`;   // 启动横幅里能看出「正在录」
    this.model = inner.model;
  }
  async *stream(req) {
    mkdirSync(dirname(this.file), { recursive: true });
    appendFileSync(this.file, JSON.stringify({ __request: true }) + '\n');  // ① 先写分隔行
    for await (const ev of this.inner.stream(req)) {                        // ② 边透传边落盘
      appendFileSync(this.file, JSON.stringify(ev) + '\n');
      yield ev;
    }
  }
}
```

要点：
1. **分隔行先写**——即使这一轮模型报错、没有任何事件，录像里也有这一轮的起点，回放时不会错位；
2. 用 `appendFileSync` 而不是缓冲：崩了也就损失最后一行（回放会跳过坏行）；
3. 它是**装饰器**：对上层完全透明（同样的 `Provider` 接口），所以 `loop.ts` 一行不用改。

### 4.2 `ReplayProvider`

```ts
export class ReplayProvider implements Provider {
  private readonly lines: string[];   // 启动时一次性读入
  private cursor = 0;                 // 游标：当前读到第几行

  async *stream(_req) {
    while (cursor < lines.length && isMark(lines[cursor])) cursor += 1;  // ① 跳过本轮起点
    let emitted = 0;
    while (cursor < lines.length && !isMark(lines[cursor])) {
      const line = lines[cursor++];
      try { yield JSON.parse(line); emitted += 1; } catch { /* 坏行跳过 */ }
    }
    if (emitted === 0) yield { type: 'stop', reason: 'end_turn' };  // ② 放完了给干净收尾
  }
}
```

要点：
1. **游标跨调用保留**——因为 loop 每轮都会调用一次 `stream()`，而录像是一条连续的线；
2. ② 兜底很关键：录像放完后再调用 `stream()`，如果什么都不吐，`runAgent` 会以为「模型没说话」而空转；
   补一个 `stop(end_turn)` 就能干净结束；
3. `isMark()` 用「含 `"__request"` 且含 `true`」判断，而不是完整 JSON 解析——一行一行解析太慢且没必要。

### 4.3 CLI 接入（`src/cli/repl.ts:109/112`）

```ts
let provider: Provider = replayFile ? new ReplayProvider(replayFile) : new AnthropicProvider(cfg!);
if (recordFile) provider = new RecordingProvider(provider, recordFile);
```

- `--replay=<name>` 读 `<workspace>/.harness/records/<name>.jsonl`；
- `--record=<name>` 写同一个目录；
- **回放时 `loadConfig()` 允许失败**（没有 key 也能跑）——这是「断网可演」的前提。

## 5. 怎么用

```powershell
# 1) 录一段（正常联网）
npm run dev -- --record=demo-script
#    …正常聊两句、让它跑个命令，然后 /quit

# 2) （可选）reset 现场，让回放时的文件系统与录制时一致
#    —— sandbox:reset 已排除 .harness/records/，录像不会被删
npm run sandbox:reset

# 3) 断网（或把 .env 挪走）后回放
npm run dev -- --replay=demo-script
#    → 模型侧完全按录像走；bash / skill / MCP 仍然真跑
```

> **回放不是自动播放**：每轮你输入一行（内容随意）才会吐出下一段录像——录像里只有模型侧事件，
> 没有请求体；**录了几轮就输入几次**。验证工具真执行时，看的是工作区的文件（`--dir` 指向哪就在哪）。

启动横幅会显示 `录制：…` 或 `回放：…（模型不联网，工具仍真执行）`，一眼能看出当前模式。
工作区不是默认 `./sandbox` 时，录制与回放要带**同一个** `--dir=<path>`（记忆/录像按工作区隔离）；
`sandbox:reset` 只重置 `sandbox/`，换了工作区就自己清理现场。

## 6. 设计取舍（为什么不做更多）

| 没做的 | 原因 |
|---|---|
| 录工具结果、回放工具 | 那会让「终端是共享的、真的」这个卖点在演示里消失；而且录像与真实文件系统不一致时更难解释 |
| 时间轴加速/减速 | 演示不需要；要做就得录时间戳、做调度器，收益低 |
| 多文件/多会话管理 | 一个名字一个文件，够用；目录里 `ls` 就能看见 |
| 录像压缩/脱敏 | 录像只在本机 `.harness/`（gitignored）；上云/分享时再考虑 |
| 逐请求匹配（按 messages 哈希找录像） | 会让「同一录像重跑」变成脆弱的东西；最小版按顺序消费反而稳定 |

## 7. 已知限制（如实写进论文「局限」）

1. **回放的是「模型行为」，不是「整条链路」**：模型不再临场应变，所以它不会对「当前屏幕的真实状态」作出新反应；
   如果录像时终端里是 A 文件、回放时工作区不同，模型台词会对不上——**回放前先 `sandbox:reset` 保持工作区一致**。
2. **工具有副作用**：录像里那条 `rm` 回放时**真的会删**。演示前务必 reset。
3. **录像不含 system prompt**：如果 skill / MCP 配置变了，模型台词可能不再匹配新的系统提示——这属于「录像过期」，重录即可。
4. 录像会包含对话内容（可能含代码片段），所以**只在本地**、且已 gitignore。

## 8. 测试覆盖

`test/harness/recorder.test.ts`（3 条，全部不联网）：

| 用例 | 断言 |
|---|---|
| 录制落盘 | 两轮 → 文件行数 = 2 个分隔行 + 5 个事件；上层收到的流与原始一致 |
| 回放按轮还原 | 两次 `stream()` 分别等于两轮录制；第三次调用返回 `stop(end_turn)` |
| 文件缺失 | 抛可读错误（`找不到录像文件`） |

另外，M4 的演示自检里有一条**无模型的录制→离线回放 marker**（`npm run demo:check` 第 4 项，
见 [`testing/27`](../testing/27-demo-checklist.md)），改 recorder 后先跑它。

## 9. 答辩时怎么讲（30 秒版）

> 「模型这一层我做了录制回放：录的是 `ProviderEvent`——文本增量、工具调用、结束原因。
> 因为所有上层只认这个归一化层，所以回放时不需要模型、也不需要网络，但**终端和工具是真的**。
> 现场断网我依然能完整演示，而且同一段录像可以重跑，保证可复现。」
