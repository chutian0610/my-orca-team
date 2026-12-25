# 文档索引

本目录只服务仓库维护者。Orca skill 运行时不能读取这里的文件；目标仓库的运行时合同由 `/orca-team-setup` 写入目标仓库的 `docs/agents/`。

| 文档 | 用途 |
| --- | --- |
| [`team-contract.md`](./orca/team-contract.md) | 七个角色的责任边界、setup gate、handoff 链和产物所有权 |
| [`workflow.md`](./orca/workflow.md) | 从 owner 请求到合入的端到端流程、循环与熔断规则 |
| [`messaging-protocol-plan.md`](./orca/messaging-protocol-plan.md) | 消息回执优化计划：handoff no-ack、owner 直答与静态防护 |
| [`owner-review-plan.md`](./orca/owner-review-plan.md) | Owner review 优化计划：人工终审、拒绝分类与新范围阻塞 |
| [`upstream-overrides.md`](./orca/upstream-overrides.md) | 与上游 `mattpocock/skills` 的差异和同步检查点 |

维护约束的权威源是根目录 [`AGENTS.md`](../AGENTS.md)。角色运行时源的权威路径是 `bots/<role>/SOUL.md`；修改后必须运行根 README 中的三项校验。
