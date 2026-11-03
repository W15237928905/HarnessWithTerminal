---
name: csv-summarize
description: 用目录里的本地脚本对 CSV 做摘要（求和/平均/最大最小），不联网
allowed-tools: [read, bash]
---

# csv-summarize

## 目录内容

- `summarize.mjs` — 摘要脚本。用法：`node .harness/skills/csv-summarize/summarize.mjs <csv 路径> [列名]`
- `examples/sales.csv` — 样例数据（列：`date,region,amount`）

## 步骤

1. 先用样例确认脚本能跑：
   `node .harness/skills/csv-summarize/summarize.mjs .harness/skills/csv-summarize/examples/sales.csv`
2. 再对目标文件跑（默认对 `amount` 列求和；换列就传第二个参数）
3. 想要按维度分组、看前 N 行这类分析，`read` 数据文件自己算，不要硬改脚本

## 注意

- 脚本路径**相对工作区根**；不要 `cd` 进 skill 目录（共享终端里 cd 会污染后续命令）。
- 要改脚本行为：先 `read summarize.mjs` 看清实现，再用 `edit` 改，改完用样例复跑。
