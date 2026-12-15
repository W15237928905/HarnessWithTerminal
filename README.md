# Harness with Terminal

一个面向人机协作的最小 Agent Harness。Agent 的 `bash` 和人的键盘共享同一个 PTY，切换操作者后保留 shell、工作目录和前台程序。

## 快速开始

需要 Node.js 22+、npm 11。Windows 推荐 PowerShell 7，`code` 在 PATH 时可自动加载 VS Code Shell Integration。

```powershell
npm install
# 若 npm 拦截安装脚本，先批准 node-pty、esbuild 再 npm rebuild
npm run test:fast  # 日常开发，跳过真实进程集成用例
npm run check      # 交付前完整检查
```

使用真实模型时，在本地将 `.env.example` 复制为 `.env` 并填写配置，已有配置请保留。密钥不提交、不输出。

```powershell
npm run dev
# 或指定自己的工作区
npm run dev -- --dir=E:\HWT_Test
```

在项目根目录启动默认使用 `sandbox/`。在 Agent 生成、审批或执行命令时都可以接管。可用 `/term` 查看终端，`/screen` 看屏幕，`Ctrl+T` 接管，`Ctrl+]` 交还。`/quit` 退出。

[演示一次任务中接管](docs/usage/demo.md) · [查看全部脚本](docs/usage/commands.md)

## 当前进度

| 内容 | 状态 |
|---|---|
| 自动化验证 | 317 个用例，含 53 个真实进程集成用例。见[验证说明](docs/testing/verification.md) |
| 共享 PTY、控制权、四档模式、提案编辑 | 已实现 |
| 记忆、回放、Skill、MCP、可选子代理、离线评估 | 已实现，见[历史验收](docs/archive/acceptance.md) |
| 任务中接管与恢复 | 已实现。接管使旧计划失效，交还后自动核实现场并继续原任务。见[协作机制](docs/architecture/collaboration.md) |

`sandbox/` 是普通工作目录。命令、文件工具和回放都可能产生实际修改，四档模式约束命令和模型触发的 setup，文件工具仍可写入。请使用独立实验目录，避免输入真实密码或密钥。

[使用手册](docs/usage/guide.md) · [文档索引](docs/INDEX.md) · [验证](docs/testing/verification.md) · [开发约定](AGENTS.md) · [MIT](LICENSE)
