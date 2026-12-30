# Owner Review 与新范围阻塞：设计与落地记录

> 状态：已落地。本文保留状态机、决策分类和验收记录，不是待执行清单。当前规则以 [`team-contract.md`](./team-contract.md)、[`workflow.md`](./workflow.md) 以及 `bots/<role>/SOUL.md` 为准。

## 1. 背景与问题

当前已加入单票双轴 review 和全部票完成后的 `final-spec` 终审，但状态机在终审通过后仍直接进入：

```text
Spec终审通过 -> item done -> READY_TO_MERGE
```

这把机器终审当成人工终审，缺少 owner 对交付结果、新范围和处理方式的裁决。owner 拒绝时，目前也只要求 dispatch 报告并等待裁决，没有定义完整、可验证的后续路径。

同时，owner review 阶段发现的新需求不能塞回旧 ticket。旧 spec 是已审范围，新需求必须成为新的权威 spec；是否阻塞当前交付要用显式关系表达。

## 2. 目标状态机

### 2.1 Owner Review 前置

`final-spec` 通过后，dispatch 不得关闭 Orca item，也不得输出 `READY_TO_MERGE`。

必须执行：

```bash
orca bot item set <id> --status needs-you \
  --comment '<终审摘要、集成分支、完整 Base SHA 与 Head SHA、合并由 dispatch 在批准后执行>' \
  --ask '是否批准 integrations/<slug> 进入合并（批准后由 dispatch 执行 main 合并）?' \
  --option '批准合并并复盘' \
  --option '批准合并，跳过复盘' \
  --option '拒绝并说明原因'
```

同时在群聊输出 `READY_FOR_OWNER_REVIEW`。这两个信号是同一状态的两个视图：item 是持久状态，群聊是 owner 可见通知。

选项标签就是规范答复词。裸「同意」映射到推荐项，dispatch 先复述映射再执行；无法唯一映射时保持原阶段并复述选项。

### 2.2 Owner 批准

owner 批准后，dispatch 复核当前两个 tip、终审报告和批准记录中的提交对。任一 tip 漂移就重新终审并请求批准。核对通过后：

1. 按合并决策表把 integration 合入默认分支，核对 merge commit 的第二父提交等于已审 Head SHA 并记录；
2. 在群聊输出 `READY_TO_MERGE`，附绑定该提交对的最终报告、tracker 记录、merge commit 和 Head SHA 核对方法；
3. owner 选择跳过复盘时关闭 item，要求复盘时交 retro，复盘完成或明确跳过后关闭。

合并权在批准后归 dispatch。未批准时 dispatch 不合并或修改 `main`/`master`；批准后按决策表执行 `git merge --no-ff <Head SHA>`，不 push、不改写历史。

`READY_TO_MERGE` 是 owner 批准后的输出，不是等待 owner 批准的请求。

### 2.3 Owner 拒绝后的分类

owner 拒绝必须落到四类之一，不能让 dev 直接修改旧 spec 或旧 ticket 的验收标准。

| 类别 | 权威动作 | 后续链路 |
| --- | --- | --- |
| 既有范围缺陷 | owner 明确批准重开受影响 ticket；dispatch 更新票状态；qa 递增 rework count | `dispatch -> qa -> dev -> qa -> dispatch` |
| 新需求 / 范围扩大 | 经 `guide` 创建新 intake、新 spec 和新 tickets | `owner -> guide`，再走正常设计 / 拆票流程 |
| 流程问题 | 只作为 Retro候选，经 owner 批准后由 guide 建 intake | `owner -> guide`，不改实现票 |
| 默认分支漂移 / 集成冲突 | dispatch 机械更新 integration branch，不把漂移当作业务返工 | `dispatch` 更新后重新 `dispatch -> qa` final-spec |

dispatch 收到含糊的“不过”时，必须先请 owner 分类；不得自行归类，也不得自动开工。

## 3. 新范围与阻塞关系

### 3.1 不改旧范围

旧 spec 与旧 tickets 的验收标准保持不变。新需求进入新 intake 后，由 architect 基于旧 spec 写新 spec；旧票不重开，除非同时存在既有范围缺陷。

### 3.2 阻塞语义

新需求是否阻塞当前 item 由 owner 明确裁决：

| 裁决 | 当前 item 行为 |
| --- | --- |
| 新需求独立排期 | 旧范围若已获 owner 批准，可以 `READY_TO_MERGE` 并关闭；新需求开独立 item |
| 新需求必须包含在本次交付 | 当前 item 不关闭、不输出 `READY_TO_MERGE`；状态改为 `waiting`，note 写明 blocked-by 新 intake/spec |
| 新需求先出设计再决定 | 当前 item 先保持 `waiting`；新 spec 完成后 owner 再次裁决是否解除阻塞 |

使用 Orca item 的持久状态与 comment 记录：

```bash
orca bot item set <current-id> --status waiting \
  --note 'blocked by <new-intake-or-spec>' \
  --comment 'Owner 要求新范围进入本次交付；在新 item 完成并终审前不得合并。'
```

GitHub tracker 模式下，guide 把新 intake 添加到旧 intake 的原生 blockedBy 并回读验证；local 模式在对应 Markdown tracker 中记录同一关系。不要混用两种 tracker 权威。

### 3.3 解除阻塞

新 item 完成并终审后，dispatch 只把结果报告给 owner；是否解除旧 item 阻塞仍由 owner 决定。解除后，受合并结果影响的集成状态必须重新执行 `final-spec`，再次进入 `READY_FOR_OWNER_REVIEW`。

## 4. 原实施任务（已完成）

### P0：固化当前基线

1. 先提交当前已实现的双轴 review、GitHub tracker 和 final-spec 改动。
2. 推送并通过 CI，避免 owner-review 状态机与未提交基线混在一起。

### P1：更新运行时合同与 SOUL

1. `docs/orca/team-contract.md`：
   - 增加 owner review 状态定义；
   - 明确 `READY_FOR_OWNER_REVIEW`、`READY_TO_MERGE` 的顺序；
   - 明确 owner 拒绝的四种分类和新范围 blocked-by 规则。
2. `bots/dispatch/SOUL.md`：
   - final-spec 通过后用 `needs-you` 征求 owner 批准；
   - owner 批准前禁止 `item done` 和 `READY_TO_MERGE`；
   - owner 拒绝后先分类，再执行对应链路；
   - 新范围阻塞当前 item 时使用 `waiting` 和 blocked-by note。
3. `bots/guide/SOUL.md`：
   - 只有 owner 指令能把新需求或批准的 Retro候选转成新 intake；
   - 每个新需求单独建 intake，不合并不相关的范围。
4. `bots/qa/SOUL.md`：
   - owner 拒绝既有范围缺陷时，qa 负责核对权威 rework count 并 `qa -> dev`；
   - 修复合入后重新执行单票 QA 和 final-spec。
5. `skills/orca-team-setup/orca-team.md`：
   - 把同一 owner-review 状态机写入目标仓库运行时合同。

### P2：文档与形式化验证

1. 更新 `docs/orca/workflow.md` 的终审、owner review、拒绝分类和解除阻塞流程。
2. 在 `docs/orca/upstream-overrides.md` 记录对上游流程的 owner review 扩展。
3. 更新根 README 中的合同摘要或校验说明。
4. 扩展 `scripts/check-formal.mjs`：
   - final-spec 通过必须先进入 `needs-you` / `READY_FOR_OWNER_REVIEW`；
   - owner 批准前不允许出现 `item done -> READY_TO_MERGE`；
   - owner 拒绝必须包含既有缺陷、新范围、流程问题、分支漂移四类；
   - 新范围必须回 guide，且支持显式 blocked-by；
   - seed contract 必须携带同一状态机。
5. 运行完整检查：

```bash
npm run check-frontmatter && npm run check-orca && npm run check-formal
```

### P3：安装与灰度

1. 运行 `npx skills@latest add "$ORCA_TEAM_REPO" -g -s '*' -a codex opencode claude-code -y`。
2. 运行 `npm run install:orca-bots`。
3. 重载 Orca bots。
4. 在可丢弃仓库里演练：
   - final-spec 通过后出现 `READY_FOR_OWNER_REVIEW`；
   - owner 拒绝既有缺陷后 rework count、QA、final-spec 重新闭环；
   - owner 提出阻塞性新范围后当前 item 变成 `waiting`，新范围进入 guide；
   - owner 批准后先出现 `READY_TO_MERGE`，再关闭 item。

## 5. 验收标准

1. `final-spec` 通过不等于 owner 批准；dispatch 必须先置 item 为 `needs-you`。
2. 没有 owner 明确批准，不会出现 `READY_TO_MERGE`，也不会关闭 item。
3. owner 拒绝时，既有缺陷、新范围、流程问题和默认分支漂移分别走独立、可审计的路径。
4. 新范围永远成为新 intake / spec / tickets，不修改旧票验收标准。
5. 阻塞关系在当前 tracker 和 Orca item 两个层面都有持久记录。
6. 修复或新范围解除阻塞后，必须重新 final-spec 和 owner review。
7. 三项维护检查全部通过，SOUL 与目标仓库 seed contract 不漂移。

## 6. 当前扩展

owner review 计划落地后，第七个 `retro` 角色已正式启用。owner 可选择「批准合并并复盘」或「批准合并，跳过复盘」；前者走 `dispatch -> retro`，由 retro 写流程复盘报告并向 owner 提出最多 3 条候选。架构与代码优化仍归 `architect`，并使用新增的 `/orca-team-improve-architecture` 进入正常 spec/ticket 流程。

- 不允许 QA、dev 或 dispatch 直接创建新需求 issue。
- 不把 GitHub 与 local tracker 混用。
- 不在 owner review 中重复执行完整的代码重构；代码优化仍由 architect 处理并经 guide 分诊。
