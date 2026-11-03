---
name: run-tests
description: 本工作区的测试怎么跑、失败怎么定位（node:test，零依赖）
allowed-tools: [read, bash]
---

# 跑测试

## 命令

- 单个文件（推荐，快）：`node --test app/calc.test.js`
- 全部：`node --test app/*.test.js`

## 失败怎么定位（按顺序，别跳步）

1. 看断言差异：输出里的 `expected` 与 `actual` 就是答案，先读它
2. `read app/calc.js` 与 `read app/calc.test.js` 对照，找到被断言的那个函数
3. 只改出问题的那一处，不要顺手重构
4. 改完**只重跑那个文件**，别每次都跑全量

## 注意

- **不要 `cd`**：这是共享终端，`cd` 会改掉后续所有命令的 cwd。所有路径相对工作区根。
- 输出超过 200 行时，完整日志在返回值的 `output_log` 里，用 `read` 回看，不要重复执行命令。
