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
sandbox/app/
├── calc.js        有一个故意的 bug（mul 被写成了加法）
└── calc.test.js   node:test 的三条断言，其中一条会失败
```

## 怎么用

```powershell
# 在项目根目录
npm run dev
# → 工作目录自动是 ./sandbox
```

然后对 agent 说：

```
跑一下 app 里的测试，找出失败原因并修好
```

它会在 sandbox 里的终端跑 `node --test`，看到 `mul` 的断言失败（`1 !== -6`），
读 `calc.js`，把 `a + b` 改成 `a * b`，再跑一遍确认通过。

## 恢复

```powershell
npm run sandbox:reset
```

（等价于 `git checkout -- sandbox`；因为 sandbox 受版本控制，所以任何改动都能一键回滚。）

## 关于「沙箱」的诚实说明

这里的「sandbox」是**目录级约束**，不是操作系统级沙箱：

- `read` / `write` / `edit` 由路径检查强制限制在目录内；
- 但 `bash` 里跑的命令**理论上**仍能 `cd ..` 或写绝对路径（我们只能靠 guard 规则询问，不能真正阻止）。

真正隔离需要容器 / 独立用户 / 只读挂载——那是论文「局限与展望」里的内容，不是本 demo 的范围。
**实践建议：在 sandbox 之外的目录里不要放密钥；演示时不要用 `--workspace=.` 指向项目根。**
