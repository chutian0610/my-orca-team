# Orca Team 消息协议索引

先读[公共信封](./envelope.md)。每个 `type` 只对应一份事件定义，文件名等于 `type`。定义同时用作 bot 的参考和 CLI 的校验输入。终审证据与判定见[终审参考](./final-spec.md)。

| type | 发送方 → 接收方 |
| --- | --- |
| [design.requested](./events/design.requested.json) | guide → architect |
| [research.requested](./events/research.requested.json) | guide → research |
| [research.completed](./events/research.completed.json) | research → guide |
| [research.returned](./events/research.returned.json) | architect → guide |
| [implementation.requested](./events/implementation.requested.json) | architect → dispatch |
| [ticket.assigned](./events/ticket.assigned.json) | dispatch → dev |
| [ticket.review-requested](./events/ticket.review-requested.json) | dev → qa |
| [ticket.rework-requested](./events/ticket.rework-requested.json) | qa → dev |
| [ticket.review-passed](./events/ticket.review-passed.json) | qa → dispatch |
| [ticket.circuit-broken](./events/ticket.circuit-broken.json) | qa → dispatch |
| [ticket.owner-rework-requested](./events/ticket.owner-rework-requested.json) | dispatch → qa |
| [final-spec.requested](./events/final-spec.requested.json) | dispatch → qa |
| [final-spec.completed](./events/final-spec.completed.json) | qa → dispatch |
| [retro.requested](./events/retro.requested.json) | dispatch → retro |
