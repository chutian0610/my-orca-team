# Orca Team 公共信封

每条 bot 间交接使用一个 JSON 对象。所有顶层字段必填。后续角色沿用关联 ID、仓库、slug、房间与 tracker，每个新责任边分配新的事件 ID。Owner 的输入和人工审批由 Orca 会话或 item 记录承载。

```json
{
  "protocolVersion": 5,
  "type": "ticket.assigned",
  "eventId": "b95c4cb7-d2e0-464a-bdd0-55a234c8893b",
  "correlationId": "feature-042",
  "repo": "/absolute/path/to/repo",
  "slug": "example",
  "originRoom": "team-lab",
  "ack": "no-ack",
  "tracker": { "mode": "local", "intake": ".orca/intake/example.md" },
  "payload": {
    "ticket": ".orca/example/issues/01.md",
    "spec": ".orca/example/spec/example.md",
    "worktree": { "id": "wt-42", "path": "/absolute/path/to/worktree", "branch": "refs/heads/ticket/01-example" },
    "integrationRef": "refs/heads/integrations/example",
    "reworkAttempts": 0
  }
}
```

| 字段 | 约定 |
| --- | --- |
| `protocolVersion` | 信封和 payload 格式的版本。当前为整数 5。破坏性结构变更需要升级协议版本。 |
| `type` | 协议唯一标识，使用小写点分命名。同一事件在两种 tracker 下使用同一个 type。 |
| `eventId` | 每个新事件的唯一标识。核对或补发同一事件时保留该 ID 与原正文。 |
| `correlationId` | 同一个 intake/交付链的稳定标识。Orca 实际 message ID 区分各次投递；终审另用 `payload.reviewId` 绑定本轮审查。 |
| `repo`、`slug` | 仓库绝对根路径和需求键。 |
| `originRoom` | 小队约定的来源房间标识，发送和接收时和 Orca 上下文核对。 |
| `ack` | 固定为 `no-ack`，只约束本协议 handoff；普通 Orca ask/mail 按提问是否等待答复决定 reply。 |
| `tracker` | local 为 `{ mode, intake }`，intake 是仓库内路径。GitHub 为 `{ mode, repository, intake }`，repository 是 setup 指定的 `owner/repo`，intake 为 issue number。 |
| `payload` | 读取 `references/events/<type>.json` 获取具体定义。 |

`required` 是通用必填字段；`localRequired` 只在 local 下允许且必填；`localOrOptional` 在 local 必填、在 GitHub 可选；`optional` 可以省略。校验器拒绝未知字段。Orca 传输类型固定为 `handoff`，主题固定为 `<type>:<eventId>`。发送方、当前会话身份、来源房间及 message ID 取自 Orca 上下文。

| payload 类型 | 约定 |
| --- | --- |
| `text` / `texts` / `boolean` | 非空文本、非空文本数组、布尔值 |
| `artifact` / `artifacts` | 使用 `/` 的仓库相对路径及其数组，可引用文件或目录 |
| `ticket` / `tickets` | local 的票路径，或 GitHub 的 issue number，以及非空票集合 |
| `worktree` | `{ id, path, branch }`，由 Orca 返回 ID、绝对路径与完整分支 ref |
| `ref` / `sha` / `id` | 完整分支 ref、完整提交 SHA、item 或审查轮次标识 |
| `findings` | `{ blocking, "decision-required", "non-blocking" }`，均为非负整数 |
| `decisions` | `{ question, tickets }` 数组，每条 decision-required finding 对应一项，tickets 使用当前 tracker 的票引用 |
| `rework` / `retryRework` / `exhaustedRework` | 返修计数范围分别为 0–3、1–3、3 |
| `returnCount` / `firstReturn` / `reviewSource` | handoff 调研退回计数 0–1；第一次退回计数 1；返修来源为 `ticket-review` 或 `owner-review` |

事件校验确认消息格式。投递前由 workflow-dispatch 根据目标仓库的工作流配置绑定阶段及修订标识，并校验角色、来源房间和投递证据。

规格修订沿用原交付的 `correlationId`。`implementationEventId` 引用当前一轮的 `ticket.assigned`、`ticket.rework-requested` 或 `ticket.resumed`。`blockerEventId` 引用 `ticket.spec-blocked`，`revisionRequestId` 引用 `design.revision-requested`，`revisionEventId` 引用 `design.revision-completed`。角色须与原工单和暂停记录比对。GitHub 专用的 `ticketContract` 保存已确认的 ticket-contract comment ID。阻塞报告的 SHA 表示发现问题时的 refs，票 worktree 可以有未提交改动。完成事件的 `revisionSha` 是恢复使用的 integration SHA；已确认的澄清无需提交改动时，可以等于原 `baseSha`。

`design.revision-deferred` 用同一个 `revisionRequestId` 交回问题，由 dispatch 暂停原工单等 owner 与 guide 处理。owner 确认重新评估时，dispatch 发出带新事件 ID 的 `design.revision-requested`，沿用原 `blockerEventId`。
