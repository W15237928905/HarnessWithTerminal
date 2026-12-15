# 终端工作目录与环境

在同一个终端里，`cd`、已激活环境和前台进程会持续存在。新建终端时，目录和环境分开处理。

- 目录依次采用显式 `cwd`、默认终端最近上报的目录、工作区目录。Shell Integration 未提供目录时只能使用已知的初始值。
- 环境由下表按顺序合并，后写入的值覆盖前面的值。旧 shell 中临时设置的变量、函数与别名不会自动同步。
- 需要继续使用现有的虚拟环境时，优先指定原终端的名称或 id。需要隔离时，用 profile 重建。

| 层 | 来源 | 读取时机 |
|---|---|---|
| L0 | 启动进程的环境，默认过滤名称疑似密钥的变量 | 创建 TerminalManager 时取一次快照 |
| L1 | 工作区 `.harness/env.json` 中的 `defaultEnv` 和所选 profile | 每次新建终端 |
| L2 | `terminal create` 显式传入的 `env` | 本次创建 |

## 配置示例

```json
{
  "defaultEnv": { "SHARED_FLAG": "1" },
  "profiles": {
    "demo": { "env": { "HARNESS_DEMO_PROFILE": "demo" }, "setup": "echo env-profile-ready" }
  }
}
```

模型调用 `terminal` 时传入 `action=create` 与 `profile=demo` 即可。显式 `setup` 优先于 profile 中的命令。模型触发的 setup 与 bash 共用提交策略和接管失效检查。直接调用管理器的 `create()` 按宿主发起的操作处理。setup 失败时检查返回原因和仍存活的终端，避免重复创建。

`env_fingerprint` 是 PATH 与若干关键变量存在标记的 SHA-1 前八位，只用于粗略比较创建时的环境。不要把密钥写入 profile、命令或工具参数。

实现见[环境合并](../../src/terminal/env.ts)和[终端管理器](../../src/terminal/manager.ts)。
