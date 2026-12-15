# 工具与权限

`CapabilityRegistry.list()` 在任务开始时组装工具，模型只看到名称、说明与参数。`runAgent` 使用同一份工具快照查找实现。内置工具优先，重名去重。

| 工具 | 职责 | 约束 |
|---|---|---|
| read | 分页读文件 | 工作区路径 |
| write | 整文件写入 | 工作区路径 |
| edit | 唯一匹配替换，保留 CRLF | 工作区路径 |
| bash | 提交一行并等待输出 | 控制权、协作模式、命令规则 |
| terminal | create / list / read / keys / kill | keys 需控制权，模型发起的显式或 profile setup 也走 Agent 提交策略 |

`bash` 可以指定名称、id 或 `new`。资源管理与命令执行分开，保持参数和副作用清楚。新增默认工具前先说明现有五个为何无法完成。

- **模式**。delegate 拒绝危险命令，share 可询问，propose 预填待人编辑，observe 禁止 Agent 提交。deny 规则在允许 Agent 提交的模式下直接拦截。人的手动提交不走 Agent 审批。
- **Skill**。扫描工作区 `.harness/skills`，系统提示只列名称、描述、入口。模型通过现有工具读取正文。
- **MCP**。在工作区的 `.harness/mcp.json` 中声明服务，参见[示例配置](../../sandbox/.harness/mcp.json)。只启动明确可信的 stdio 服务。工具名为 `mcp__服务__工具`。客户端收到列表变更后重新分页拉取，下次 list 重新组装。ask 名单由 registry 包装调用，只有 share 可人工批准，失联或未批准即拒绝。
- **子代理**。仅 `--subagents` 注册 task。独立消息和终端，复用策略，工具仅 read / write / edit / bash，禁止递归。
- **边界**。工作区检查按路径字符串进行，不解析符号链接。shell 可改变目录，文件工具不随模式禁用。若将来限制工具可见性，应过滤模型声明与本地查找共用的列表。

接管使当前任务所有未执行调用失效。共享终端上有人工草稿时，Agent 的输入、读屏和销毁操作会被拦截。详见[协作机制](../architecture/collaboration.md)。
