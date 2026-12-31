# Orca 适配规则

这份文件记录当前约束的来源，便于判断某个上游式默认行为是否已被有意替换。

| 来源行为 | Orca Team 覆盖 | 维护时检查 |
| --- | --- | --- |
| 运行时合同放在公开的 `docs/agents/` | setup 将六个 Orca 合同文件安装在目标仓库 `.orca/docs/`；旧 `docs/agents/` 布局只允许作为一次性迁移来源，不得双权威并存 | `skills/orca-team-setup/SKILL.md`、`skills/orca-team-workflow-gate/scripts/gate.mjs`、`skills/orca-team-workflow-dispatch/scripts/workflow.mjs` |
| ADR 放在目标仓库 `docs/adr/`，多上下文时可分散到各 context | Orca Team 只用 `.orca/docs/adr/` 作为唯一 ADR 权威；旧 `docs/adr/` 一次性迁移，两侧都有内容时阻断并交 owner 合并；多上下文也在同一目录中声明 context scope | `skills/orca-team-setup/SKILL.md`、`skills/orca-team-setup/domain.md`、`skills/orca-team-domain/`、`skills/orca-team-workflow-gate/scripts/gate.mjs` |
| setup 在找不到 `triage` 时跳过标签 | 标签必配；缺 skill 是安装失败 | `skills/orca-team-setup/SKILL.md` |
| setup 可选 `CLAUDE.md` 或 `AGENTS.md` | `AGENTS.md` 唯一权威；已有 `CLAUDE.md` 只留指针 | `skills/orca-team-setup/SKILL.md` |
| setup 直接追加或改写 `AGENTS.md` 中的 Agent skills | 重复 `## Agent skills` 标题先阻断；唯一既有标题按 owner 内容对待，必须显式批准替换或停止手工整理；完成验证要求唯一规范段 | `skills/orca-team-setup/SKILL.md` |
| setup 完成后可继续受理需求 | guide 在分诊和交接前核对 setup 文件是否已提交。待提交时列出路径，请 owner 提交后恢复原需求 | `bots/guide/SOUL.md`、`skills/orca-team-setup/SKILL.md` |
| 手动 skill 平台策略分散在执行器字段 | 源技能直接带 `disable-model-invocation: true`、`metadata.opencode/autoinvoke: "false"` 和 `agents/openai.yaml`；skills CLI 原样安装，不做安装后改写。skills-ref 校验前临时剥离 Claude 扩展字段 | `skills/*/SKILL.md`、`skills/*/agents/openai.yaml`、`.github/workflows/check.yml` |
| skill 调用名使用冒号命名空间 | 目录名和调用名统一使用 `orca-team-` 前缀；不使用冒号 | `skills/*/SKILL.md`、`scripts/check-frontmatter.mjs`、`scripts/check-formal.mjs` |
| GitHub/GitLab 可作为 tracker 或 issue source | 只支持本地 Markdown ticket authority；外部系统不是 queue，owner 确认的 canonical GitHub 对象必须经 triage 的 `external-intake.mjs` 导入，本地只留指针、最小元数据和规范化请求 | `skills/orca-team-setup/SKILL.md`、`skills/orca-team-setup/issue-tracker-local.md`、`skills/orca-team-triage/SKILL.md`、`skills/orca-team-triage/scripts/external-intake.mjs` |
| `code-review` 并行运行 Standards 和 Spec 子代理 | 固定角色 `qa` 先核对同一完整提交对，再在当前会话分别直接执行 Standards 和 Spec pass，负责复核、测试和双轴结论 | `bots/qa/SOUL.md`、`skills/orca-team-review/SKILL.md`、`skills/orca-team-setup/orca-team.md` |
| 通过自由文本向下游代理交接 | 固定角色使用共用信封和逐事件定义。workflow-event 校验字段，workflow-dispatch 统一校验发送与接收 | `skills/orca-team-workflow-event/`、`skills/orca-team-workflow-dispatch/` |
| 角色指令内固定跨角色交接路线 | setup 安装目标仓库的 `orca-workflow.json`，workflow-dispatch 执行阶段、事件、条件和目标角色配置。事件定义只描述消息；角色 SOUL 约束授权和写入动作 | `skills/orca-team-workflow-dispatch/`、`skills/orca-team-setup/SKILL.md` |
| 各角色重复推断 Git 前置条件 | workflow-gate 统一只读校验 setup contract、implementation workbench、review fixed point 和 merge refs；负责角色解释结果并执行唯一授权动作 | `skills/orca-team-workflow-gate/`、`bots/guide/SOUL.md`、`bots/architect/SOUL.md`、`bots/dispatch/SOUL.md`、`bots/qa/SOUL.md` |
| local 票状态变更留在工作树，由 owner 手动收尾 | `dispatch` 用 `ticket-state` 单行提交 `Status`。进入 `in-progress` 前检查其他活动票。`done` 绑定已审票头，重开及重试绑定原批准引用。计数为 `3` 时，QA 核验显式批准后可放行额外一轮，并保留计数 | `skills/orca-team-workflow-dispatch/scripts/ticket-state.mjs`、`bots/dispatch/SOUL.md`、`bots/qa/SOUL.md` |
| local frontier、投递恢复、worktree 状态和票分支合入由角色自由推断 | dispatch skill 用 `tickets`、`delivery-state`、`worktree` 和 `integration` 脚本分别计算、记账、对账和合入；脚本返回结构化结果，SOUL 只消费并记录 | `skills/orca-team-workflow-dispatch/scripts/`、`skills/orca-team-workflow-dispatch/SKILL.md`、`bots/dispatch/SOUL.md` |
| 派票、对账和重试各自推断票分支及合入进度 | 新分支统一为 `ticket/<NN>-<slug>`，复用唯一匹配的旧式 worktree。合入前持久记录 QA 意图，重试核对原提交对和单行状态提交，从已完成动作之后恢复 | `skills/orca-team-workflow-dispatch/scripts/`、`bots/dispatch/SOUL.md` |
| 默认分支合入后中断或终审证据漂移 | 合入先持久化原批准和后续动作，重试以默认分支第一父链中的已审合并恢复收尾。合入前检查本地忽略文件覆盖风险。真正的漂移经当前工作流修订的终审路由生成新轮次 | `skills/orca-team-workflow-dispatch/`、`bots/dispatch/SOUL.md` |
| 实现入库门检查整个 intake 目录 | 从信封的 `tracker.intake` 校验同一 slug 的已入库 Markdown；其他需求的草稿可继续分诊 | `skills/orca-team-workflow-gate/`、`bots/architect/SOUL.md`、`bots/dispatch/SOUL.md` |
| `to-spec` 把整份 spec 发到 issue tracker | spec 落 `.orca/<slug>/spec/`；ticket graph 只发布本地 Markdown 票 | `skills/orca-team-spec/SKILL.md`、`skills/orca-team-tickets/SKILL.md` |
| `implement-spec` 向泛用实现者扇出 | 已删除；由 `dispatch -> dev -> qa` 逐票处理 | `skills/orca-team-tickets/SKILL.md` |
| `implement` 以既有 spec 和 ticket 为输入 | 规格冲突或缺失的验收决定走 `dev -> dispatch -> architect -> dispatch -> dev`。写入绑定工作流修订和 integration 基线，并与撤销共用派发锁。取消意图在争锁前持久化。恢复保留原 worktree 改动和 QA 计数，范围变化交回 guide | `skills/orca-team-implement/SKILL.md`、`skills/orca-team-workflow-dispatch/SKILL.md`、`bots/dev/SOUL.md`、`bots/dispatch/SOUL.md`、`bots/architect/SOUL.md`、`bots/guide/SOUL.md` |
| `retro` 复盘实现与代码 | 新增固定 `retro` 角色和 `orca-team-retro`，只复盘协作流程并输出候选；代码/架构优化仍回 architect，issue 由 guide 建 | `bots/retro/SOUL.md`、`bots/dispatch/SOUL.md`、`skills/orca-team-retro/SKILL.md` |
| 外部 issue 可作为状态权威或自由写入面 | `status-mirror.mjs` 将状态投影绑定到已提交 intake 和外部指针。每次外部调用时，`awaiting-owner-review` 重验 integration tip，`done` 重验本地默认分支上的已批准 merge。失败保持 `pending` | `skills/orca-team-workflow-dispatch/scripts/status-mirror.mjs`、`skills/orca-team-workflow-dispatch/SKILL.md`、`bots/dispatch/SOUL.md` |
| 读取外部 issue 与写入本地 intake 共用正文校验 | `inspect` 原样返回会话内正文，`adopt` 对写入的规范化字段继续校验 Markdown 结构 | `skills/orca-team-triage/scripts/external-intake.mjs`、`skills/orca-team-triage/SKILL.md` |
| 终审报告写在 integration 工作树 | QA 用 `final-report-path` 将每轮报告写入 Git 共享目录，dispatch 核对轮次与绝对路径，合并前继续核验整个工作树 | `skills/orca-team-workflow-gate/`、`bots/qa/SOUL.md`、`bots/dispatch/SOUL.md` |
| 投递账本确认未送达后终止 | 核实未送达后，沿用原事件、正文和路由开启下次尝试。下一次核对使用该次尝试的证据，已送达记录为终态 | `skills/orca-team-workflow-dispatch/scripts/delivery-state.mjs`、`bots/dispatch/SOUL.md` |
| `improve-codebase-architecture` 用子代理扫描，可借助 `codebase-design` 比较接口方案 | `architect` 在主会话直接扫描指定范围，必要时用独立工作笔记比较接口草案。候选写入离线静态 HTML 报告，选定后走 clarify/domain/spec/tickets 链 | `skills/orca-team-improve-architecture/SKILL.md` |
| `research` 把整项调研交给后台代理 | 固定角色 `research` 在主会话分 pass 核查一手证据，并负责复核、报告与交接 | `skills/orca-team-research/SKILL.md` |
| `grilling` 将待查环境事实交给子代理 | `architect` 在主会话直接核查需要较多探索的明确事实问题，负责 owner 问答和设计树。跨角色调研按配置交接给 `research` | `skills/orca-team-clarify/SKILL.md`、`skills/orca-team-design/SKILL.md` |
| 长验证可放后台后结束回合，等待通知续跑 | review/handoff 必需的验证命令必须前台完成或在同一会话轮询到退出并记录结果；不得带未完成后台任务结束回合 | `skills/orca-team-review/SKILL.md`、`skills/orca-team-setup/orca-team.md`、`bots/qa/SOUL.md` |
| 机器验收可直接宣布完成 | 单票与终审只审查固定 SHA 对上的已提交内容，批准前校验完整提交对。final-spec 后必须进入 owner review 的 `needs-you` / `READY_FOR_OWNER_REVIEW`；owner 批准后才有 `READY_TO_MERGE`，拒绝按四类路由 | `bots/dispatch/SOUL.md`、`bots/qa/SOUL.md`、`skills/orca-team-setup/orca-team.md` |
| review finding 只有通过/失败观察 | QA finding 分为 `blocking`、`decision-required`、`non-blocking`；`decision-required` 必须进入 dispatch 持久决策门，owner 未绑定答复前阻塞受影响派发和 Owner Review | `bots/qa/SOUL.md`、`bots/dispatch/SOUL.md`、`skills/orca-team-review/SKILL.md`、`scripts/formal/dispatch.mjs` |
| owner 批准后由调度器合并默认分支 | 终审和批准绑定本地默认分支 tip。dispatch 用 `integration.mjs merge-default` 在批准的默认分支检出上执行普通两父合并，并核对已审文件树。记录 merge 后再输出 `READY_TO_MERGE`。答复以选项标签为规范词，裸批准映射到推荐项并先复述映射 | `bots/dispatch/SOUL.md`、`skills/orca-team-workflow-dispatch/scripts/integration.mjs` |
| 实现工作台按路径核验设计产物 | 按信封绑定 intake，要求 intake 和 spec 在 HEAD 与工作树均为普通文件，再检查干净状态 | `skills/orca-team-workflow-gate/scripts/gate.mjs` |
| 终审后的外部状态投影 | 直接通过或完成决策放行，都在 Owner Review 入口投影 `awaiting-owner-review`。同一轮沿用事件 ID，新终审轮次可取代同一提交对的待同步投影 | `bots/dispatch/SOUL.md`、`skills/orca-team-workflow-dispatch/scripts/status-mirror.mjs` |

维护时不要复制其他技能仓库的目录结构覆盖这里的扁平命名，也不要把本仓库 `docs/orca/` 当作 skill 运行时依赖。
