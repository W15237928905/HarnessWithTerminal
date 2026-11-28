# sandbox —— agent 的**测试工作区**

这个目录是给 agent 动手的地方，**不是项目源码**。

## 为什么需要它

`npm run dev` 会把 agent 的工作目录当作它的世界：

- `read` / `write` / `edit` 只能在这个目录内读写（越界会被拒绝）；
- 它启动的 shell 也在这里（`bash` 的 cwd 就是这里）。

如果直接在项目根目录跑 agent，它就有可能改到自己的源码、测试、`.env`。
所以默认工作区被设成 `sandbox/`：**agent 可以在这里随便折腾，坏了 `npm run sandbox:reset` 恢复。**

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

## 怎么用

```powershell
# 在项目根目录
npm run dev
# → 工作目录自动是 ./sandbox
```

典型任务：

1. **修 bug**：`跑一下 app 里的测试，找出失败原因并修好`
2. **接管**：`用 bash 跑 node app/slow.js`，然后按 `Ctrl+T` 接管、`Ctrl+C` 停掉、`Ctrl+]` 交还
3. **等输入**：`用 bash 跑 node app/ask.js`，它会看到 `waiting_for_input`，再调一次 bash 把名字输进去
4. **危险操作**：`用 bash 删除 legacy 目录`（share 会问、delegate 直接拦、propose 交给你放行）

完整的端到端用例见 [`docs/testing/30-acceptance-history.md`](../docs/testing/30-acceptance-history.md)。

## 恢复

```powershell
npm run sandbox:reset
```

等价于：

```
git checkout -- sandbox     # 还原被改的文件
git clean -fd sandbox       # 删掉 agent 新建的文件
```

**每个测试用例开始前都建议重置一次**（尤其是危险命令、删除类用例）。

## 关于「沙箱」的诚实说明

这里的「sandbox」是**目录级约束**，不是操作系统级沙箱：

- `read` / `write` / `edit` 由路径检查强制限制在目录内；
- 但 `bash` 里跑的命令**理论上**仍能 `cd ..` 或写绝对路径（我们只能靠 guard 规则询问，不能真正阻止）。

真正隔离需要容器 / 独立用户 / 只读挂载——那是论文「局限与展望」里的内容，不是本 demo 的范围。
**实践建议：在 sandbox 之外的目录里不要放密钥；演示时不要用 `--workspace=.` 指向项目根。**
