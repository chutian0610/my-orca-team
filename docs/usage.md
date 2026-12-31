# 使用与流程

## 安装

仓库的 skill 安装只走 [skills CLI](https://skills.sh/)。为了同时安装 bot 运行时源，先浅克隆仓库到临时目录，再让 skills CLI 安装本地目录中的 16 个 skill：

```bash
ORCA_TEAM_REPO="chutian0610/my-orca-team"
ORCA_TEAM_SRC="$(mktemp -d)"
git clone --depth 1 "https://github.com/$ORCA_TEAM_REPO.git" "$ORCA_TEAM_SRC"
npx skills@latest add "$ORCA_TEAM_SRC" -g -s '*' -a codex opencode claude-code -y
(cd "$ORCA_TEAM_SRC" && npm run install:orca-bots -- --offer)
```

`--offer` 会为缺失 bot 提交 `orca bot create --offer` 审批卡。owner 接受后，重跑同目录的 `npm run install:orca-bots`；脚本会备份并更新已存在 bot 的 `SOUL.md`，然后重载 Orca bots。Orca CLI 不能绕过 owner 直接创建 bot，也不能在创建参数中携带完整 `SOUL.md`。

### 更新

重新浅克隆 `main` 到新的临时目录，重复执行同一条 skills CLI `add` 命令；CLI 会覆盖同名 skill。然后在同一目录重跑 bot 同步并重载 Orca bots：

```bash
ORCA_TEAM_REPO="chutian0610/my-orca-team"
ORCA_TEAM_SRC="$(mktemp -d)"
git clone --depth 1 "https://github.com/$ORCA_TEAM_REPO.git" "$ORCA_TEAM_SRC"
npx skills@latest add "$ORCA_TEAM_SRC" -g -s '*' -a codex opencode claude-code -y
(cd "$ORCA_TEAM_SRC" && npm run install:orca-bots)
```

如果更新时发现固定角色 bot 缺失，把最后一条命令改成 `npm run install:orca-bots -- --offer`，先提交 owner 审批卡。skills 安装不会改写调用策略；浅克隆只用于复用同一份源码安装 bot 的 `SOUL.md`。

### 引导安装

如果本机还没有任何 Orca Team bot，先在 Orca 界面手动创建一个临时 bot `orca-team-install`，purpose 使用 `运行 Orca Team 安装脚本，不处理业务需求`。然后把上面的安装命令交给这个 bot 执行。它可以从自己的会话安全地提交七个固定角色的创建审批卡；owner 接受后，再让它重跑 `npm run install:orca-bots`。确认七个角色的 `SOUL.md` 已同步并重载 Orca bots 后，删除这个临时 bot。

不要给引导 bot 配置业务权限或把它加入工作流。它只是安装器的人类审批入口，不能替代 `guide`。

### 群聊

群聊由 owner 在 Orca 界面创建，例如 `开发小队`，再把 `guide`、`research`、`architect`、`dispatch`、`dev`、`qa`、`retro` 加入房间。当前 Orca CLI 能通过 `orca bot chats --bot <name> --all` 列出和通过 `orca bot chats open <chat-id>` 打开 bot 的群房间座席；座席 ID 以 `bot-group-member-` 开头。CLI 没有创建群房间或把既有 bot 加入房间的命令，因此安装脚本不能自动完成这一步。

`setup`、`triage`、`design`、`spec`、`tickets`、`improve-architecture` 和 `retro` 只能显式触发。它们的 SKILL.md 直接携带 `disable-model-invocation: true` 和 `metadata.opencode/autoinvoke: "false"`，Codex 配置在 `agents/openai.yaml` 中关闭隐式调用；`npx skills` 原样安装这些策略。其余 skill 可由对应角色按上下文自动调用；显式调用时 Codex 用 `$orca-team-setup`，OpenCode 用 `@orca-team-setup`，Claude Code 用 `/orca-team-setup`。

## 启动

在 Orca 会话里向 `guide` 提出需求。目标仓库没有 `.orca/docs/orca-setup.json`、gate 损坏或协议版本过期时，`guide` 运行 `/orca-team-setup`；其他角色遇到未完成 gate 必须退回 `guide`。

setup 会写入 `.orca/docs/` 运行时合同、五个 triage 标签映射、默认工作流和完成 gate。owner 提交 setup 文件后，`guide` 核对提交和工作树，再继续分诊或交接。已经使用 `docs/agents/` 的仓库会被 setup 识别为旧布局并迁移到 `.orca/docs/`；ADR 统一放在 `.orca/docs/adr/`，旧 `docs/adr/` 会在 owner 批准后迁移。

## 默认流程

目标仓库的 `.orca/docs/orca-workflow.json` 配置阶段、触发事件、条件分支和下一角色，由 `orca-team-workflow-dispatch` 执行。审批和 tracker 写权限由角色合同约束。

```mermaid
flowchart LR
    O[Owner] --> G[guide]
    G --> R[research]
    R --> G
    G --> A[architect]
    A --> D[dispatch]
    D --> V[dev]
    D --> Q[qa]
    V --> Q[qa]
    Q --> D
    Q --> V
    D -->|final-spec 通过| OR[READY_FOR_OWNER_REVIEW]
    OR -->|批准| DM[dispatch 合入 main]
    DM --> T[READY_TO_MERGE]
    T -. 复盘 .-> RT[retro]
    T -. 跳过复盘 .-> C[关闭 item]
    RT --> O
```

| 角色 | 职责 | 关键边界 |
| --- | --- | --- |
| `guide` | setup gate、本地 intake、只读工作台 | 不实现、不设计、不派票、不合入 |
| `research` | 收集一手证据，必要时做一次性原型 | 不写最终 spec 和业务代码 |
| `architect` | 澄清、领域文档、spec、票图 | 不实现，未经 owner 确认不派发 |
| `dispatch` | 票状态、frontier、票分支合入 integration、spec 终审路由、owner review 状态 | 不接新需求、不实现、不审查、未经 owner 批准不合并 main、不 push、不经 owner 批准宣布 READY_TO_MERGE |
| `dev` | 实现派发的单张票 | 不选票、不建分支/worktree、不合入 |
| `qa` | 单票审查、spec 终审、边界测试、全量验证 | 不修业务 Bug、不改票状态、不建 retro issue、不合入 |
| `retro` | owner 批准后的流程复盘与改进候选 | 不评审代码/架构、不改 tracker、不建 issue/intake、不合入 |

完整角色合同见 [team-contract.md](./orca/team-contract.md)，端到端流程见 [workflow.md](./orca/workflow.md)。

## Skill 目录

目录名和调用名统一使用跨平台安全的 `orca-team-` 前缀；不使用冒号命名空间。

| Skill | 阶段 | 用途 |
| --- | --- | --- |
| [`orca-team-setup`](../skills/orca-team-setup/SKILL.md) | 初始化 | 写入 tracker、标签映射、领域文档、运行时合同和完成 gate |
| [`orca-team-triage`](../skills/orca-team-triage/SKILL.md) | 接入 | 分诊本地 Markdown intake，通过 external-intake runner 采纳外部对象引用，并生成 agent brief |
| [`orca-team-clarify`](../skills/orca-team-clarify/SKILL.md) | 澄清 | 按轮次追问，事实查证，决策由 owner 确认 |
| [`orca-team-design`](../skills/orca-team-design/SKILL.md) | 设计 | architect 入口，串联澄清与领域沉淀 |
| [`orca-team-domain`](../skills/orca-team-domain/SKILL.md) | 设计 | 维护术语表与 ADR |
| [`orca-team-research`](../skills/orca-team-research/SKILL.md) | 调研 | 收集证据并产出结论报告 |
| [`orca-team-prototype`](../skills/orca-team-prototype/SKILL.md) | 调研 | 用一次性原型收敛技术不确定性 |
| [`orca-team-spec`](../skills/orca-team-spec/SKILL.md) | 设计 | 合成可实现的技术方案 |
| [`orca-team-tickets`](../skills/orca-team-tickets/SKILL.md) | 计划 | 拆出带阻塞边的垂直切片 |
| [`orca-team-implement`](../skills/orca-team-implement/SKILL.md) | 实现 | dev 用红绿循环实现单张票 |
| [`orca-team-review`](../skills/orca-team-review/SKILL.md) | 审查 | qa 按 Standards 与 Spec 两轴审查 |
| [`orca-team-improve-architecture`](../skills/orca-team-improve-architecture/SKILL.md) | 设计 | architect 扫描 deepening 候选并生成临时 HTML 报告 |
| [`orca-team-retro`](../skills/orca-team-retro/SKILL.md) | 收尾 | owner 批准后的流程复盘与候选提案 |
| [`orca-team-workflow-event`](../skills/orca-team-workflow-event/SKILL.md) | 跨角色交接 | 共用 JSON 信封、事件 ID 和逐类型字段校验 |
| [`orca-team-workflow-dispatch`](../skills/orca-team-workflow-dispatch/SKILL.md) | 跨角色交接 | 校验路由和会话，统一通过 Orca 发送与接收 |
| [`orca-team-workflow-gate`](../skills/orca-team-workflow-gate/SKILL.md) | 跨角色前置检查 | 只读校验入库产物、审查提交对和 merge refs |

## 运行时产物

| 类型 | 位置 |
| --- | --- |
| Intake issue | `.orca/intake/YYYY-MM-DD-<slug>.md` |
| Spec | `.orca/<slug>/spec/YYYY-MM-DD-<slug>.md` |
| Ticket | `.orca/<slug>/issues/NN-<slug>.md` |
| Research report | `.orca/<slug>/research/YYYY-MM-DD-<topic>.md` |
| Prototype | `.orca/<slug>/prototype/` |
| Research return ledger | 按需：发生调研退回时为 `.orca/<slug>/returns.md` |
| Retro report | 按需：owner 要求复盘时为 `.orca/<slug>/retro/YYYY-MM-DD-retro.md` |
| Integration branch | `integrations/<slug>` |
| Ticket branch | `ticket/<NN>-<slug>` |
| Ticket worktree | Orca-managed worktree；路径和 ID 由 `orca worktree create --json` 返回 |

Ticket 只能是 `ready-for-agent`、`in-progress`、`done` 或 `blocked`；只有 `dispatch` 可改状态。审查返修最多三轮，超过后熔断并交 owner 裁决。票图完成后先做 spec 终审，再进入 `READY_FOR_OWNER_REVIEW`；owner 可要求 `retro` 复盘流程，最多生成 3 条候选，候选必须由 owner 批准并经 guide 建 intake。

## 维护与校验

```bash
npm ci
npm run check-frontmatter
npm run check-orca
npm run check-formal
```

`check-frontmatter` 解析 YAML 并检查 Agent Skills 字段和 Orca 命名规则。CI 还用固定版本的 [Agent Skills 官方校验器](https://agentskills.io/specification#validation) 验证仓库内的 16 个 skill。

`check-formal` 读取结构化事件定义、SOUL 交接入口和 dispatch 决策表，验证以下性质。

- 结构化事件验证 local 正文，检查角色、事件名、tracker 和必填字段。通过模拟 Orca CLI 验证实际发送入口。
- GitHub intake 只能经 owner 批准进入本地 Markdown：canonical 指针和最小元数据入库，外部正文/评论不持久化。
- GitHub status mirror 是单向投影：终审通过和 owner 批准合并后分别投影 owner-review/done；done 绑定默认分支 ref 和两父 merge，失败保持 pending 并可重试，不回滚本地权威。
- 实现中的规格阻塞支持修订、转 guide、重新评估与取消。检查覆盖配置闭环、旧请求、失配的提交或审批、重复回传、丢失回执，以及 local 返修计数保存在工作树时的 Git 同步与冲突保留。
- 在同一仓库、同一 slug、两张就绪票的模型中，重复启动、发送失败或回执丢失后仍能按投递证据恢复。结果未知时等待核实。
- 人工批准的 16 种输入组合各自只有一个规定动作。旧请求和重复答复不能再次触发复盘或关闭。
- 跨 spec 阻塞只有在票依赖方向正确、新 spec 完成且 owner 解除后才能重新终审。
- 合并权在批准后归 dispatch：审批问题必须写明批准后由 dispatch 执行 `main` 合并；SOUL 必须包含 `git merge --no-ff <Head SHA>` 和 12 种输入组合的合并决策表，且不得出现 `git push`。
- QA finding 按 `blocking`、`decision-required` 和 `non-blocking` 三类计数；`decision-required` 进入 18 种输入组合的持久决策门，未绑定 owner 答复不得派发阻塞票或进入 Owner Review。
- 声明为已存在的 artifact 路径按 4 种存在性组合归一，缺失路径改写为 `无（<类别>未发生）`；owner 答复按 3 种映射归一，裸批准落到推荐项。

负向回归测试在临时副本中修改合同并核对错误类型。真实群聊投递另做端到端验收。

修改 skill、bot 或合同后必须完整运行这三项检查。修改 Orca 适配行为时，先读 [upstream-overrides.md](./orca/upstream-overrides.md)，保持命名、tracker、角色内委托和目录约定一致。
