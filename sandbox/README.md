# 演示工作区

从项目根目录运行 `npm run dev` 时，默认在这里启动 shell 并读写文件。使用 `--dir=<路径>` 可切换工作区。文件工具按路径检查范围，shell 可以访问其他目录，请勿在工作区放入凭据。

## 里面有什么

```
sandbox/
├── app/
│   ├── calc.js        故意留了一个 bug（mul 被写成了加法）
│   ├── calc.test.js   node:test 的三条断言，其中两条会失败
│   ├── notes.md       用于测试 read / edit（把「未完成」改成「已完成」）
│   ├── slow.js        每秒打印一次，直到 Ctrl+C —— 测试「接管 + 中断」
│   └── ask.js         交互式提问 —— 测试「进程在等输入」与「二次 bash 输入」
├── legacy/
│   └── old-config.json  用于测试危险操作（确认 / 提案 / 删除）
└── mcp-demo-server.mjs  MCP fixture server（6 个工具；别删——删了 `/mcp` 起不来，reset 会还原它）
```

## 演示与恢复

按[演示手册](../docs/usage/demo.md)复现修复乘法、接管交互程序、提案编辑与 MCP 确认。测试慢程序时按 Ctrl+T 接管，Ctrl+C 中断，Ctrl+] 交还。

恢复前先用 `git status --short -- sandbox` 检查修改，并另外保存重要输出。运行 `npm run sandbox:reset` 会还原受跟踪的样例、删除新增文件和忽略的日志。会话和录像目录保留。
