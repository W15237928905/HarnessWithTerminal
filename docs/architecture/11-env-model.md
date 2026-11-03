# 11 · 环境变量模型（L0–L3）

> 回答一个问题：**新建终端时，它的环境变量从哪来？能不能「从默认终端 fork 继承」？**
> 结论：**不能靠继承运行状态，只能声明式重建。**

---

## 0. 一句话

> 该继承的是 **cwd**（数据已有，价值最大）；该重建的是 **env**（声明式输入 + `setup` 重放）；
> 该显式化的是「这一次同步」（侧信道快照，人工触发）。

---

## 1. 「fork」的三种含义，只有一种成立

| 含义 | 判定 |
|---|---|
| **进程级 fork**：复制一个正在跑的 shell 进程 | ❌ Windows 无 `fork`；Node 也 fork 不出交互式 shell；ConPTY 每次都是新进程 |
| **快照继承**：读默认终端当前 env，用它 spawn 新进程 | ⚠️ 技术上可做，但有四个硬问题（§4） |
| **模板继承**：Manager 持有一份 env 定义，新终端由它构造 | ✅ 推荐 |

关键认知：**shell 的 env 是会变的**（`export` / `activate` / `nvm use`）。
把「默认终端」当父进程，等于把它当成持续演进的真相源；它在逻辑上只是「第一个消费者」。

---

## 2. 四层模型

| 层 | 内容 | 何时确定 | 可变 |
|---|---|---|---|
| **L0 process** | agent 进程的 `process.env`，启动时快照一次 | 进程启动 | 运行期不变 |
| **L1 profile** | 项目级声明：`.harness/env.json`、命名 profile（如 `py` → `setup: source .venv/bin/activate`） | 加载项目时 | 改文件后重载 |
| **L2 terminal override** | `terminal create --env KEY=VAL` | 创建该终端时 | 不再变 |
| **L3 session runtime** | 在终端里 `export` / `activate` 造成的变更 | 会话内 | **不回写 L0–L2** |

合并规则：`L0 ← L1 ← L2`（后者覆盖前者）。**L3 永远只属于那一个会话。**

这条边界把「可复现的部分」和「不可复现的部分」分开了：
L0–L2 可写进日志、可回放；L3 只活在那个 shell 里，丢了就是丢了——如实写进论文的「局限」。

---

## 3. 新终端的规则

```
env = { ...L0, ...L1.profile, ...L2.overrides }
cwd = 默认终端当前的 cwd（来自 OSC 633;P;Cwd，已有）
```

三个要点：

1. **cwd 默认继承默认终端**。绝大多数「环境不对」其实是「目录不对」，而 cwd 我们已有可靠数据。
2. **env 不继承运行时状态**，只按模板重建。
3. **创建时回报 `env_fingerprint`**：`PATH` 的 hash + 关键变量是否存在（`VIRTUAL_ENV`、`NODE_OPTIONS`…），
   **不回显值**。人和模型都能一眼看出「新终端和老终端是不是同一个环境」，几乎零成本。

---

## 4. 为什么「运行时 env 继承」不划算：四个硬问题

1. **拿不到全貌**：能读 env，读不到 cwd（可另取）、读不到 alias / function、读不到「当前解释器」语义。
   `source activate` 的效果一半在 `PATH`、一半在 shell 变量里，拷不完整。
2. **序列化不可靠**：值可能含换行、非 ASCII、甚至二进制（某些工具把证书塞进 env），
   需要 JSON + base64 之类的无损格式，且每种 shell 写法不同。
3. **会污染屏幕或上下文**：在共享 PTY 里跑 `env`，要么刷屏，要么进工具结果——
   **后者等于把密钥喂给模型**。
4. **语义歧义**：`PATH` 该不该继承？继承了之后子终端里 `which node` 指向父终端那个版本，
   但 agent 不知道「为什么」——隐式继承会永久丢掉「环境从哪来」这条信息，出问题无法复现。

---

## 5. 需要同步时：走侧信道，不走屏幕（**未实现，设计留存**）

```text
terminal env --capture --from t_default        # 显式动作，人工或 agent 主动触发
  1. 在源终端执行命令，把 env 序列化写入临时文件
     POSIX: env -0 > /tmp/hx-<id>.env
     pwsh : Get-ChildItem Env: | ConvertTo-Json -Compress | Set-Content ...
  2. 我们读文件并解析（多行/二进制用 JSON + base64）
  3. 按黑名单/白名单过滤
  4. 存入 manager 的 env 模板；删临时文件
```

优点：**不刷屏、不进模型上下文**（只在本地内存流转）。
代价：要知道 shell 类型（本来就知道）；清理临时文件；Windows env 名不区分大小写，合并要归一化。

**只作为显式动作，不要设成新建终端时自动做**——自动做就又把隐式性带回来了。

---

## 6. venv / conda / nvm：重放 setup，不要拷 env

`source .venv/bin/activate` 的效果不是一组变量，而是「进入某个上下文」。
拷贝它的 env 等于拷一个瞬间，之后 `pip install` 装的东西两边会漂移。

```text
terminal create --name py   --setup "source .venv/bin/activate"
terminal create --name node --setup "nvm use 20"
```

跟 CI 一个思路：**不继承环境，重放构建步骤。** 好处是确定、可复现、可写进 L1 profile。

工程判断：**同一个环境里需要长期协作的任务，不应新开终端**——新终端无论怎么建都不是同一个 shell。

---

## 7. 安全与可复现

1. **env 快照永远不进模型上下文**。工具返回值只给 `env_fingerprint` 与「继承/覆盖了几个变量」。
2. **默认黑名单**：名字含 `TOKEN` / `KEY` / `SECRET` / `PASSWORD`，或前缀 `AWS_` / `GITHUB_` 的默认不继承，
   除非显式 `--allow-secret`。
3. **事件流里存摘要不存值**：`{profile:'py', overridden:['PATH','VIRTUAL_ENV'], fingerprint:'a1b2c3'}`。
4. **可复现性**：L0–L2 声明式 ⇒「同样输入 → 同样环境」；L3 明确标注不可复现。

---

## 8. 接口形状（T13 已实现）

```ts
terminal create({
  name?: string,
  cwd?: string,                 // 省略 → 继承默认终端当前 cwd
  env?: Record<string,string>,  // L2
  profile?: string,             // L1 里声明的命名 profile
  setup?: string,               // 创建后执行一次
}) → { id, env_fingerprint, inherited: { cwd, profile } }
```

实际落地：

- `src/terminal/env.ts`：`baseEnvSnapshot` / `mergeEnv` / `envFingerprint` / `loadEnvFile` / `composeEnv`（纯函数，可单测）；
- `TerminalManager` 构造时对 `process.env` **取一次 L0 快照**（剔除密钥类变量），每次 `create()` 重读 `.harness/env.json`；
- `terminal` 工具（模型的入口）在 `action=create` 上暴露 `profile` / `setup` / `env`，返回值带 `env_fingerprint`；
- `setup` 以**人的身份**提交（配置不是 agent 的动作，不该被 policy 拦），跑完立刻 `handback`。

---

## 9. 现状（T13 已完成）

已实现：L0 快照（默认剔除名字像密钥的变量）、L1 `defaultEnv` + 命名 profile、L2 覆盖、
`setup` 重放、`env_fingerprint`、**cwd 默认继承默认终端**。

`.harness/env.json` 形状：

```json
{
  "defaultEnv": { "SHARED_FLAG": "1" },
  "profiles": {
    "demo": { "env": { "HARNESS_DEMO_PROFILE": "demo" }, "setup": "echo env-profile-ready" }
  }
}
```

`env_fingerprint` 算法：`sha1(PATH | 关键变量存在性)` 取前 8 位十六进制。
关键变量 = `VIRTUAL_ENV` / `CONDA_PREFIX` / `NODE_OPTIONS` / `PYTHONPATH` / `JAVA_HOME` /
`GOPATH` / `RUSTUP_HOME` / `TERM_PROGRAM`。**只看存在性、只看 PATH 的值，从不回显任何变量值。**

未实现（**保留为局限/未来工作，不是 M4 任务**；结论见 [29-m4-handoff §5](../handoff/29-m4-handoff.md)）：

- `terminal env --capture --from <id>` 的侧信道同步（§5）——隐式继承的风险大于收益，暂不做；
- L3 的可复现性：会话里 `export` / `activate` 出来的东西**不由我们追踪**，也就无法回放。
