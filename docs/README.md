# 文档索引

本目录只服务仓库维护者。Orca skill 运行时不能读取这里的文件；目标仓库的运行时合同由 `/orca-team-setup` 写入目标仓库的 `docs/agents/`。

阅读顺序建议：先看 `usage.md` 了解安装和默认流程，再看 `team-contract.md` 了解权责和不变量，最后看 `workflow.md` 了解执行顺序。两份 `*-plan.md` 是已经落地的设计/实施记录，不是当前待办；运行时规则以 `bots/<role>/SOUL.md` 和 setup skill 的 seed contract 为准。

| 文档 | 用途 |
| --- | --- |
| [`usage.md`](./usage.md) | 安装、启动、默认流程、skill 目录、运行时产物和维护校验 |
| [`team-contract.md`](./orca/team-contract.md) | 七个角色的责任边界、setup gate、handoff 链和产物所有权 |
| [`workflow.md`](./orca/workflow.md) | 从 owner 请求到合入的端到端流程、循环与熔断规则 |
| [`messaging-protocol-plan.md`](./orca/messaging-protocol-plan.md) | 已落地的消息协议设计记录：handoff no-ack、owner 直答与静态防护 |
| [`owner-review-plan.md`](./orca/owner-review-plan.md) | 已落地的 Owner review 设计记录：人工终审、拒绝分类与新范围阻塞 |
| [`upstream-overrides.md`](./orca/upstream-overrides.md) | 历史适配来源和当前 Orca 约束 |

维护约束的权威源是根目录 [`AGENTS.md`](../AGENTS.md)。角色运行时源的权威路径是 `bots/<role>/SOUL.md`；修改后必须运行 [usage.md](./usage.md) 中的三项校验。
