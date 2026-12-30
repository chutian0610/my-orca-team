# 消息路由协议：设计与落地记录

> 状态：已落地。本文保留背景、决策和验收记录，不是待执行清单。当前规则以 [`team-contract.md`](./team-contract.md)、[`workflow.md`](./workflow.md) 以及 `bots/<role>/SOUL.md` 为准。

## 1. 背景与证据

当前 SOUL 定义了正确的角色边界，但没有定义 Orca 群聊里的回执协议。结果是每个下游角色收到 handoff 后，倾向于用 `orchestration reply` 向上游确认，导致上游被再次唤醒并重复转述。

已观察到的两条链路：

| 链路 | 触发消息 | 多余回执 | 结果 |
| --- | --- | --- | --- |
| `guide -> architect` | `msg_047f3fb29018` | `msg_0392b749639d` | guide 被唤醒，把 architect 的问题转述给 owner |
| `architect -> dispatch` | `msg_2e106ce511dd` | `msg_9a554c75114c` | architect 被唤醒，读取 dispatch 的启动回执 |

Orca 的语义是：对 `question` 或 `handoff` 的每次 reply 都会唤醒发送方。因此，修复点不是群聊默认回复者，而是禁止把 handoff 回执当作进度通知。

## 2. 目标

1. `handoff` 只表示**工作所有权转移到下一个角色**，不要求接收方回执。
2. 上游角色交出工作后结束本轮，不监听下游的启动/进度回执。
3. 设计阶段的业务决策由 `architect` 直接向群里的 owner 提出；owner 直接 `@architect` 回复。
4. 进度只落在持久化位置：ticket 文件、item comment、spec、ADR 和 owner 可见的群聊输出。
5. 只在需要唤醒下一个责任角色时发送新的 handoff；不为了确认、感谢或状态同步回复上一个发送者。

## 3. 非目标

- 不取消固定角色和 handoff 链。
- 不允许下游绕过 owner 提出新需求或扩大范围。
- 不把所有上游消息静默忽略；合同冲突、熔断等异常仍必须停止流程。
- 不引入新的 bot 或泛用子代理。

## 4. 目标消息协议

### 4.1 No-ack 规则

所有工作转移类 handoff 的 body 必须携带统一标记：

```text
回执协议：no-ack；不要 orchestration reply 本 handoff；进度写 ticket/item，并向 owner 输出。
```

接收方收到 handoff 后：

1. 不执行 `orchestration reply --id <handoff-id>`。
2. 不发送 `Re: <原 subject>` 回执。
3. 直接开始职责内工作。
4. 当前群聊的正常最终输出仍然允许；这是给 owner 看的，不是给上游的回执。
5. 如需留痕，使用目标仓库的 ticket/spec/ADR 或 Orca item comment，而不是上游邮箱。

### 4.2 期望链路

```text
guide -> architect
  architect 直接向 owner 澄清；owner @architect 决策。
  architect -> dispatch

architect -> dispatch
  dispatch 创建 item、建分支、派首票，并向 owner 输出。
  dispatch -> dev

dispatch -> dev
  dev 实现并自测。
  dev -> qa

dev -> qa
  qa 审查后只选择下一个责任动作：
  qa -> dispatch（通过/熔断）或 qa -> dev（返修）
```

所有箭头都是**新的责任转移**；箭头接收方不得向箭头发起方发送 ack。

### 4.3 Mention 纪律

- owner 在设计阶段直接 `@architect`。
- bot 的群聊输出不要 `@guide`、`@architect` 或其他上游角色；写入普通文本时使用角色名，不加 `@`。
- 只有需要某个群成员立即接管时，才在 bot 最终输出中使用 `@Name`。

### 4.4 异常路径

| 场景 | 动作 |
| --- | --- |
| owner 提出新需求或要求扩大范围 | 当前角色停止扩展；提示 owner 经 `guide` 重新分诊 |
| gate 缺失、损坏或未完成 | 当前角色停止；向 owner 输出缺失项，等待 owner 让 guide 修复 |
| 合同/tracker 规则矛盾 | 当前角色停止；向 owner 输出矛盾点，不得发明规则 |
| architect 需要调研 | 保留既有 `architect -> guide -> research -> guide -> architect` 回路 |
| QA 返修 | `qa -> dev`，权威计数写入 ticket |
| QA 熔断 | `qa -> dispatch`；dispatch 标记 blocked 并向 owner 裁决 |

异常路径中的消息是为了唤醒下一个责任角色，不属于 no-ack 的禁止范围。

## 5. 原实施任务（已完成）

### P0：协议与运行时 SOUL

1. 更新 `docs/orca/team-contract.md`，新增「消息与回执协议」章节，说明 handoff ownership、no-ack、owner 直答和异常路径。
2. 更新 `docs/orca/workflow.md`，把每段 handoff 后的“等待上游/回报上游”改成“推进下一个责任边”。
3. 更新 `bots/guide/SOUL.md`：
   - `guide -> architect` body 追加 no-ack 标记和“architect 直接向 owner 澄清”；
   - guide 交出设计后结束，不响应 architect 的普通群聊输出；
   - 只有调研结论、architect 调研退回、owner 新消息能触发 guide。
4. 更新 `bots/architect/SOUL.md`：
   - 收到 guide handoff 后不 reply guide；
   - 业务/设计问题直接向群内 owner 输出，owner `@architect` 决策；
   - 决策写入 intake/spec/domain/ADR；
   - dispatch handoff 后不监听回执，直接结束 architect 阶段。
5. 更新 `bots/dispatch/SOUL.md`：
   - 收到 architect/owner 的开始实现 handoff 后不 reply architect；
   - 进度写入 item comment，owner 报告用当前群聊输出；
   - 派发 dev 后不再与 architect 保持消息回路。
6. 更新 `bots/dev/SOUL.md` 与 `bots/qa/SOUL.md`：
   - 不 reply 收到的 handoff；
   - 只按下一责任边发送新 handoff；
   - 返修和熔断继续走现有权威计数与状态规则。
7. 同步更新 `skills/orca-team-setup/orca-team.md`，确保目标仓库写入的运行时合同包含同一 no-ack 协议。

### P1：静态防护

1. 在 `scripts/check-formal.mjs` 中增加检查：
   - 所有 SOUL 明确包含 no-ack 协议；
   - SOUL 中不允许出现 `orchestration reply` 命令；
   - 四个核心工作转移模板都包含 `回执协议：no-ack`；
   - 目标仓库运行时合同 seed 也包含 no-ack 协议。
2. 在维护者合同中把「不回复上游 handoff」列为正式不变量，与 `Status`、`Rework attempts` 的所有权同级。

### P2：灰度与演练

1. 提交并推送后先用 skills CLI 安装 GitHub 仓库里的 skills，再运行 `npm run install:orca-bots`。
2. 重载 Orca bots，必要时重启群成员会话，避免旧上下文继续沿用旧协议。
3. 在一次性目标仓库演练完整链路：
   - owner `@guide` 提需求；
   - guide 路由 architect；
   - owner `@architect` 确认设计；
   - architect 交接 dispatch；
   - dispatch 派 dev；
   - dev 提测 qa；
   - qa 通过后 dispatch 汇报 `READY_TO_MERGE`。
4. 对当前活跃 slug，不中途静默切换协议；建议等当前票闭环后应用，或由 owner 明确宣布“新协议立即生效”。

## 6. 验收标准

1. guide -> architect 后，群聊中不出现 guide 对 architect 澄清的转述。
2. architect -> dispatch 后，群聊中不出现 architect 读取 dispatch 启动回执的轮次。
3. `orca orchestration inbox` 中不存在 `Re: 出方案`、`Re: 开始实现` 这类 ack/status 回执，但保留合法的调研退回、提测、QA 通过/熔断 handoff。
4. dispatch 的启动与派发状态能在 item comment 和 ticket 状态中找到。
5. owner 的设计决策能在 intake/spec/domain/ADR 中找到，不只在群聊上下文里。
6. `npm run check-frontmatter && npm run check-orca && npm run check-formal` 全部通过。

## 7. 风险与回滚

| 风险 | 缓解 |
| --- | --- |
| 模型仍被 Orca handoff payload 中的 answer 提示诱导 | body、SOUL、seed 合同三处都显式写 no-ack；静态检查兜底 |
| 没有 ack 后 owner 不知道进度 | owner 可见群聊输出、item comment、ticket 状态三者保留 |
| 异常被静默吞掉 | gate/合同/熔断异常必须向 owner 或下一责任角色显式输出 |
| 活跃群聊受旧上下文污染 | 重载/重启群成员；当前 slug 不中途静默切换 |

回滚方式：revert 协议提交，重新运行本地 bot 安装脚本，并重载 Orca bots。旧协议会恢复为“下游 reply 上游”，但不影响 ticket、item 和分支中的持久状态。
