# Orca Team 消息协议索引

先读[公共信封](./envelope.md)。每个 `type` 只对应一份事件定义，文件名等于 `type`。定义同时用作 bot 的参考和 CLI 的校验输入。

- [design.requested](./events/design.requested.json)
- [research.requested](./events/research.requested.json)
- [research.completed](./events/research.completed.json)
- [research.returned](./events/research.returned.json)
- [implementation.requested](./events/implementation.requested.json)
- [ticket.assigned](./events/ticket.assigned.json)
- [ticket.spec-blocked](./events/ticket.spec-blocked.json)
- [design.revision-requested](./events/design.revision-requested.json)
- [design.revision-completed](./events/design.revision-completed.json)
- [design.revision-deferred](./events/design.revision-deferred.json)
- [ticket.resumed](./events/ticket.resumed.json)
- [ticket.review-requested](./events/ticket.review-requested.json)
- [ticket.rework-requested](./events/ticket.rework-requested.json)
- [ticket.review-passed](./events/ticket.review-passed.json)
- [ticket.circuit-broken](./events/ticket.circuit-broken.json)
- [ticket.owner-rework-requested](./events/ticket.owner-rework-requested.json)
- [final-spec.requested](./events/final-spec.requested.json)
- [final-spec.completed](./events/final-spec.completed.json)
- [retro.requested](./events/retro.requested.json)
