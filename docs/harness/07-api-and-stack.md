# 07 · 模型接口

本项目使用无状态的 Anthropic Messages，由 Harness 自己维护历史。`src/config.ts` 加载网关配置，日志只允许使用 `describeConfig()`。`provider/anthropic.ts` 负责 fetch、SSE 和厂商格式转换，不引入 SDK。

| ProviderEvent | 消费方式 |
|---|---|
| text | 显示增量并累积回答 |
| tool_use | 收齐分片并解析参数，保持调用 id |
| usage | 单次请求按输入、输出各自最大累计值去重，跨请求求和 |
| stop | 只有 tool_use 结束原因允许执行收集到的调用 |

损坏参数或未闭合的工具块中止本次请求。工具执行错误作为对应的 tool_result 返回。切换供应商时只在 provider 层转换，保持[旧录像](23-record-replay.md)可读。

任务信号随请求传给 fetch。接管时未完成的响应整体丢弃。已经提交的工具批次按调用 id 回填结果，介入摘要放在这些结果之后。详见[任务中的介入](../architecture/08-terminal-model.md)。
