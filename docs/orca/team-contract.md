# Orca Team 维护者合同

这是维护者视角的合同；运行时源是 `bots/<role>/SOUL.md` 与 `bots/manifest.json`。目标仓库中的运行时合同由 `/orca-team-setup` 写入 `docs/agents/orca-team.md`。

执行顺序、循环和熔断规则的叙事版见 [`workflow.md`](./workflow.md)。

## 角色

| Bot | 负责 | 禁止 |
| --- | --- | --- |
| `guide` | setup gate、需求分诊、只读工作台 | 实现、设计、派票、合入 |
| `research` | 调研与一次性原型 | 写最终 spec、写业务代码 |
| `architect` | 澄清、领域文档、spec、票图 | 实现、未经 owner 确认就派发 |
| `dispatch` | 票状态、frontier、integration 分支、Orca-managed worktree、合入 | 接新需求、实现、审查 |
| `dev` | 实现派发的单张票 | 选票、建分支/worktree、合入 |
| `qa` | 单票审查、补边界测试、全量验证 | 修业务 Bug、改票状态、合入 |

## Setup gate

`architect`、`dispatch`、`dev`、`qa` 开始工作前，目标仓库必须具备：

1. `docs/agents/issue-tracker.md`
2. `docs/agents/triage-labels.md`
3. `docs/agents/domain.md`
4. `docs/agents/orca-team.md`
5. `docs/agents/orca-setup.json` 且 `"status": "complete"`
6. `AGENTS.md` 中的 `## Agent skills` 段

标签文件永远必配；某个 harness 当前看不到 `/orca-team-triage` 不是跳过配置的理由，而是安装失败。

任何缺失都应退回 `guide` 执行 `/orca-team-setup`。下游 bot 不得发明 tracker、标签、角色、handoff 或产物路径。

## Issue 来源

唯一 tracker 是本地 Markdown：`.orca/intake/YYYY-MM-DD-<slug>.md`。Orca 不连接、导入、抓取或变更任何远端 issue 队列；owner 粘贴的外部文本只作为本地请求内容。

## Handoff 链

```text
guide -> research -> guide
guide -> architect
architect -> dispatch
dispatch -> dev
dev -> qa
qa -> dispatch | dev
dispatch -> owner
```

`guide` 不直接把实现工作发给 `dispatch`、`dev` 或 `qa`；它只写 setup 产物、向 owner 汇报，后续委托是独立步骤。

## 消息与回执协议

`handoff` 是工作所有权转移，不是请求确认。接收方不得对收到的 handoff 执行 `orchestration reply`，也不得发送 `Re:` 回执。统一标记是：`回执协议：no-ack；不要 orchestration reply 本 handoff；进度写 ticket/item，并向 owner 输出。`

接收方的正常群聊输出仍然允许，但它面向 owner，不面向上游。进度只落在 ticket 文件、Orca item comment、spec/ADR 和 owner 可见输出中。bot 输出不要 `@` 上游角色；只有 owner 决策需要当前负责角色继续时，owner 才 `@` 该角色。

设计阶段由 `architect` 直接向群内 owner 提问；owner `@architect` 答复。owner 对当前任务的设计决策不是新需求；新需求或范围扩大仍必须回 `guide` 分诊。调研退回、QA 返修、QA 通过和熔断是唤醒下一个责任角色的合法消息，不属于 no-ack 的禁止范围。

## 不做隐藏委托

Orca 模式不使用泛用子代理替代固定角色。当前角色能直接读文件或执行命令时，必须自己做。跨角色工作走上面的 handoff。`/orca-team-review` 的 Standards 和 Spec 两次检查在 `qa` 上下文顺序执行；实现不打包成一个大任务，由 `dispatch -> dev -> qa` 逐票推进。

## Worktree 协议

实现沙箱只能是 Orca-managed worktree。`dispatch` 用 `orca worktree create` 创建、用 JSON 返回值校验并持久化 `Orca Worktree ID` 与 `Worktree路径`；`dev` 和 `qa` 只进入 handoff 指定的工作区。不要给该命令传 `--agent`，避免 Orca 另起泛用 worker。当前合同只接受 `hostId` 为 `local` 的 worktree；remote host 需要先扩展跨主机合同。

已存在的 ticket 分支必须复用对应的 Orca worktree；分支存在但 Orca worktree 缺失时停止并交 owner 裁决。单票合入后，`dispatch` 用 `orca worktree rm --delete-branch` 清理工作区和已合并分支；返修与熔断时保留 worktree 和证据。

## 产物布局

- Intake issue：`.orca/intake/YYYY-MM-DD-<slug>.md`
- Spec：`.orca/<slug>/spec/YYYY-MM-DD-<slug>.md`
- 本地票：`.orca/<slug>/issues/NN-<slug>.md`
- 调研报告：`.orca/<slug>/research/YYYY-MM-DD-<topic>.md`
- 原型：`.orca/<slug>/prototype/`
- Integration 分支：`integrations/<slug>`
- Ticket 分支：`ticket/<NN>-<slug>`
- Ticket worktree：Orca-managed worktree；权威路径和 ID 以 `orca worktree create --json` 返回为准。
- Ticket 状态：`ready-for-agent`、`in-progress`、`done`、`blocked`；只有 `dispatch` 可改。
- 返修计数：每张票内持久保存 `Rework attempts`；只有 `qa` 在审查失败后递增，熔断阈值为 `3`。
- 调研退回计数：`.orca/<slug>/returns.md` 持久保存 `Return attempts` 和每次退回理由；只有 `architect` 可追加，第 `2` 次退回后必须交 owner 裁决。

## Handoff 字段

- `guide -> architect`：仓库路径、逐字需求、研究报告（如有）。
- `architect -> guide`：仓库路径、return ledger 路径、ledger 计数镜像、待决问题。
- `guide -> research`：仓库路径、问题原文、return ledger 路径、ledger 计数镜像。
- `architect -> dispatch`：仓库路径、spec 路径、票目录。
- `dispatch -> dev`：仓库路径、spec 路径、票路径、Orca Worktree ID、worktree 路径、分支、integration 分支、票内 `Rework attempts` 镜像。
- `dev -> qa`：与派发字段相同，另加自测摘要。
- `qa -> dispatch`：票路径、Orca Worktree ID、分支、worktree 路径、测试摘要、需 owner 关注项。
- `qa -> dev`：同一组字段，另加具体缺陷清单。
