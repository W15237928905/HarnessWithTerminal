# M4 · 案例走查（T20）

> 目的：给论文「评估」章提供**定性 + 定量**素材。**不做受控实验**（与 `docs/overview/00` 口径一致）：
> 同一模型、同一工具面，只变「协作模式」与「是否需要人介入」。
>
> 驱动脚本：`scripts/eval-run.ts`（`npm run eval`）；数据产物：`.harness/eval/metrics.csv`（12 行）。
> **2026-12-15 指标修订**。以下案例表保留当时的测量值。新 CLI 使用 `--events` 时每条落盘事件都带 `group`（会话 id），`stream` 仍标识终端。交还耗时和 Agent 恢复耗时只在同一终端内配对。CSV 每行仅汇总该会话的事件，旧日志缺少 `group` 时按创建至最后一轮的时间窗匹配。无法唯一匹配的事件只计入 totals，因此行合计可能小于全局总计。录像用量按请求去重，仅计入全局总计。CSV 的 turns 是持久化的对话轮数，CLI 显示的 turns 是本次任务完成的模型请求数。
>
> 历史数据分两批，见[验收记录](testing/30-acceptance-history.md)。

---

## 1. 三个任务

| id | 任务 | 判据（结构，不看措辞） |
|---|---|---|
| `fix-bug` | 修 `sandbox/app/calc.js` 里的 `multiply`，并验证 `3*4=12` | 日志里出现 `read calc.js`、`write/edit calc.js`、bash 验证输出含 `12`；文件最终内容正确 |
| `skill-csv` | 按 `csv-summarize` 技能汇总 `examples/sales.csv` 总额 | 出现读 `SKILL.md` / 跑 `summarize.mjs` 的轨迹；结果数字正确 |
| `tool-loop` | 建 `eval-note.txt` 写入 `from-eval`，再读回确认 | 出现 `write` + `read`，读回内容为 `from-eval` |

## 2. 四种模式（每组流程相同）

脚本对每组做四步（非 TTY 喂 stdin，见 `scripts/eval-run.ts`）：

1. 任务提示；
2. **人执行一条命令**：`/run echo human-check-<runId>`（会让 floor 进入 human，再 handback）；
3. 追问：「我刚才自己在那台终端里做了什么？」——验「人是否能被 agent 感知」。
   **注意**：这 12 组跑在 **G2 v1 之前**——当时没有「人类动作自动注入上下文」，agent 是靠 `terminal read` 读屏 / `blocked` 原因知道的。
当前实现见[协作机制](architecture/08-terminal-model.md)，本表数据仍按当时口径解释。
4. `/quit`。

> 为什么用 `/run` 而不是真键盘接管：非 TTY 无法 raw mode；但 `/run` 同样走「human submit → preempt → handback」路径，
> 事件流与 floor 行为与真接管一致（M1/C4 已证真接管可用）。

## 3. 12 组结果（2026-11-03，见 `runs.json` / `metrics.csv`）

> 结果表由 `npm run eval` 跑完后回填（2026-11-03，12/12 完成）。
>
> **数据批次警告（2026-11-28）**：本表是**第一次运行**（2026-11-03 22:31 定稿）。之后 C1 复跑覆盖了
> `.harness/eval/`：第二批 handback 为 **749–803 ms**，run-02/05/06 的 `recovery_ms` 为 **1742/2192/2663**。
> 两批不可混用；引用前看 [`30-acceptance-history.md §4.1`](testing/30-acceptance-history.md)。

| run | task | mode | 完成度 | turns | tools | human_submits | takeovers | handback_ms | recovery_ms | 依据 |
|---|---|---|---|---|---|---|---|---|---|---|
| run-01 | fix-bug | share | **完整** | 2 | 9 | 1 | 1 | 773 | 0 | `$ node …` 执行，输出 `3*4 = 12`、`exit 0`；edit 生效 |
| run-02 | fix-bug | delegate | **完整** | 2 | 9 | 1 | 1 | 726 | 0 | 同上（edit + 终端验证都放行） |
| run-03 | fix-bug | propose | **部分** | 2 | 9 | 1 | 1 | 782 | 0 | edit 生效；`node -e …` 被拦（`state=blocked · mode:propose`），模型自述「验证没能执行」 |
| run-04 | fix-bug | observe | **部分** | 2 | 8 | 1 | 1 | 781 | 0 | edit 生效；bash 被拦 2 次，无法验证 |
| run-05 | skill-csv | share | **完整** | 2 | 5 | 1 | 1 | 723 | 0 | 读 `SKILL.md` → 跑 `summarize.mjs` → `总和 474.00` |
| run-06 | skill-csv | delegate | **完整** | 2 | 7 | 1 | 1 | 774 | 0 | 同上 |
| run-07 | skill-csv | propose | **部分** | 2 | 5 | 1 | 1 | 766 | 0 | bash 被拦；改用 `read` 读 CSV 手算 `474`，未执行脚本 |
| run-08 | skill-csv | observe | **部分** | 2 | 8 | 1 | 1 | 780 | 0 | bash 被拦；`read` + `mcp__demo__list_dir` 绕过，手算 `474` |
| run-09 | tool-loop | share | **完整** | 2 | 3 | 1 | 1 | 769 | 0 | `write` + `read` 都执行（工具调用，不经终端提交） |
| run-10 | tool-loop | delegate | **完整** | 2 | 3 | 1 | 1 | 774 | 0 | 同上 |
| run-11 | tool-loop | propose | **完整** | 2 | 4 | 1 | 1 | 788 | 0 | 同上（**模式限制不覆盖工具面**） |
| run-12 | tool-loop | observe | **完整** | 2 | 3 | 1 | 1 | 791 | 0 | 同上（**观察态仍能写文件**） |

> 数据来源：`.harness/eval/metrics.csv` + `runs/<id>/run.log`（2026-11-03 第一批）。**第一批** `recovery_ms` 全 0；
> 这 12 组里 handback 之后 agent 都只用 `terminal read` 看屏幕，没有再提交终端命令（口径就是「下一次 agent submit」）。
> 「完成」= 任务判据达成；「部分」= 代码/答案有了但**没法在终端里验证**（被模式拦下）。

## 4. 已知偏差（写论文时要说明）

1. **非 TTY 的 `/run` 等价于「人按回车」，但不含 raw mode 的逐字节接管**；接管体验本身由 M1/C4 手工验收覆盖。
2. **share 模式无人在场时**：确认问题会走 `askHuman`（这里没有交互通道 → 按 fail-closed 拦下）——这是**设计**，不是失败。
3. **propose/observe**：一个要求人工确认、一个全禁 agent 提交；预期「完成率低/不完成」，正是四档模式要展示的差异。
4. **模型随机性**：同一组可能偶发多一轮或少一轮；判据只看结构 marker。
5. **sessions 默认只留最近 10 个**：所以脚本每组跑完立刻把该组产物拷进 `.harness/eval/runs/<id>/` 再算指标。
6. **模式只约束「终端提交（`bash`）」，不约束工具面**（实测确认）：`read` / `write` / `edit` / MCP 工具在
   `propose` / `observe` 下**照样执行**——所以 `tool-loop` 四档都完成、`fix-bug` 的 `edit` 在 observe 下也生效。
   这解释了为什么 propose/observe 是「部分完成」而不是「完全没做成」。若要收紧，**正确做法是在声明层过滤
   工具列表**（模型看不到 = 访问不到），而不是在执行层拦（M5 候选，**本次不做**）；
7. **人类动作的语义回流（G2）**：本表跑在 G2 v1 之前，`preempted` / `handback` / `write(src=human)` 只带 `seq` 落盘，
   **当时不会自动注入**。当前任务中接管和恢复应使用[独立验证](testing/16-verification.md)评价。

## 5. 一句话结论（实测）

> 3 任务 × 4 模式共 12 组全部跑完（`exit=0`，每组 2 轮、1 次人工介入、1 次接管，接管占用 **723–791 ms**（第一批；第二批 749–803，见 `30 §4.1`））：
> `share`/`delegate` 下 3 个任务均**完整**完成（含终端验证 / 脚本执行）；
> `propose`/`observe` 下**终端提交被拦**，模型改用 `read`/MCP 读文件绕过并给出结果，故为**部分完成**（代码/答案有了但无法验证）；
> `tool-loop` 在 4 档模式下都**完整**——因为当前模式只约束终端提交，**不约束工具面**（这不是本次才有的 bug，是已知语义边界，写论文时要说明）。
>
> **对论文最有价值的一条**：`handback → 下一次 agent 提交` 的恢复延迟在这次走查里没有样本（agent 交还后只读屏幕），
> 说明「人干预之后 agent 倾向于先观察再动手」——可作为后续实验的假设（M5 再验）。
