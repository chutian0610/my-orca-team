# Orca Team

[![Checks](https://github.com/chutian0610/my-orca-team/actions/workflows/check.yml/badge.svg)](https://github.com/chutian0610/my-orca-team/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

一组面向 Orca 的固定角色工程技能包。它把需求接入、澄清、调研、设计、拆票、实现、审查、合入和流程复盘拆成七个明确责任边界的 bot，并在 setup 时选择本地 Markdown 或 GitHub Issues 作为唯一权威 tracker。

- **固定角色**：`guide`、`research`、`architect`、`dispatch`、`dev`、`qa`、`retro`
- **固定流程**：入口分诊 → 澄清/调研 → spec/tickets → 逐票实现/审查 → spec 终审 → owner review → retro 候选 → 合入
- **Tracker 明确**：`local` 用 `.orca/` Markdown；`github` 用 configured repo 的 GitHub Issues 和 native relationships
- **可校验**：frontmatter、Orca 覆盖规则和角色合同都有静态检查

上游基线：[`mattpocock/skills`](https://github.com/mattpocock/skills) commit `688f28b1fffc493a91d0d92f4a41ec1a8a853194`。

## 快速开始

### 1. 安装到本机

要求：Node.js 22+、Git、`jq`、`rg` 和 Orca CLI。

```bash
npm ci
./scripts/link-skills.sh --codex
npm run install:orca-bots
```

`--codex` 把 15 个 skill 安装到 Codex 和 OpenCode 都能读取的 `~/.agents/skills`。两个 workflow skill 会成对完整复制，包含脚本、事件定义和工作流模板。更新这些副本需要重跑安装脚本。七个仅显式触发的 skill 会生成 Codex 和 OpenCode 的调用策略。 [OpenCode skill 搜索路径](https://opencode.ai/docs/skills/#discovery)

Claude Code 用户可以用 `--claude` 安装到 `~/.claude/skills`。省略参数会安装到两个目录。

`npm run install:orca-bots` 同步已存在 bot 的 `SOUL.md`，并沿用 Orca 里给这些 bot 设置的执行器和模型。现有 OpenCode bot 可以继续使用 OpenCode。`bots/manifest.json` 中的 Codex 默认值用于缺失 bot 的 `orca bot create --offer` 提案，创建须由 owner 批准。

`bots/` 是运行时配置源。Orca 生成的 `bot.json`、`AGENTS.md` 和 `CLAUDE.md` 不进本仓库。

日常更新时重跑安装命令即可同步本地文件。如果已有会话仍使用旧的 SOUL，重载 Orca bot。目标仓库的 handoff 协议版本变化时，按下一节升级 setup。

### 2. 在目标仓库启用

```text
/orca-team-setup
```

`guide` 会写入目标仓库的 `docs/agents/` 运行时合同、五个 triage 标签映射、默认工作流和完成 gate。跨角色交接要求 `docs/agents/orca-setup.json` 具有 `"status": "complete"` 和 `"handoffProtocolVersion": 2`，并绑定 `docs/agents/orca-workflow.json`。

setup 完成后，guide 会列出待提交的 setup 文件并暂停。owner 在目标仓库提交后，由 guide 核对提交和工作树，再分诊或交接。

直接在执行器里显式调用时，Codex 用 `$orca-team-setup`，OpenCode 用 `@orca-team-setup`。 [OpenCode skill 调用方式](https://opencode.ai/docs/skills/#loading)

跨 handoff 协议版本升级时，先核对进行中的 item、人工审批和未消费的旧 handoff，再同步全部 skill、SOUL 并重载。在现有目标仓库用 `/orca-team-setup` 升级运行时合同和 gate，沿用原 tracker，并在恢复分诊或交接前提交 setup 合同。旧文本消息需要从原有 tracker、item 与审批记录核实后再按新协议交接。

## 运行流程

目标仓库的 `docs/agents/orca-workflow.json` 配置阶段、触发事件、条件分支和下一角色，由 `orca-team-workflow-dispatch` 执行。下面是 setup 安装的默认流程。审批和 tracker 写权限由角色合同约束。 [工作流配置说明](./skills/orca-team-workflow-dispatch/references/workflow.md)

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

完整角色合同见 [`docs/orca/team-contract.md`](./docs/orca/team-contract.md)，端到端流程见 [`docs/orca/workflow.md`](./docs/orca/workflow.md)。

## Skill 目录

目录名和调用名统一使用跨平台安全的 `orca-team-` 前缀；不使用冒号命名空间。

| Skill | 阶段 | 用途 |
| --- | --- | --- |
| [`orca-team-setup`](./skills/orca-team-setup/SKILL.md) | 初始化 | 写入 tracker、标签映射、领域文档、运行时合同和完成 gate |
| [`orca-team-triage`](./skills/orca-team-triage/SKILL.md) | 接入 | 分诊本地 Markdown 或 GitHub intake issue，并生成 agent brief |
| [`orca-team-clarify`](./skills/orca-team-clarify/SKILL.md) | 澄清 | 按轮次追问，事实查证，决策由 owner 确认 |
| [`orca-team-design`](./skills/orca-team-design/SKILL.md) | 设计 | architect 入口，串联澄清与领域沉淀 |
| [`orca-team-domain`](./skills/orca-team-domain/SKILL.md) | 设计 | 维护术语表与 ADR |
| [`orca-team-research`](./skills/orca-team-research/SKILL.md) | 调研 | 收集证据并产出结论报告 |
| [`orca-team-prototype`](./skills/orca-team-prototype/SKILL.md) | 调研 | 用一次性原型收敛技术不确定性 |
| [`orca-team-spec`](./skills/orca-team-spec/SKILL.md) | 设计 | 合成可实现的技术方案 |
| [`orca-team-tickets`](./skills/orca-team-tickets/SKILL.md) | 计划 | 拆出带阻塞边的垂直切片 |
| [`orca-team-implement`](./skills/orca-team-implement/SKILL.md) | 实现 | dev 用红绿循环实现单张票 |
| [`orca-team-review`](./skills/orca-team-review/SKILL.md) | 审查 | qa 按 Standards 与 Spec 两轴审查 |
| [`orca-team-improve-architecture`](./skills/orca-team-improve-architecture/SKILL.md) | 设计 | architect 扫描 deepening 候选并生成临时 HTML 报告 |
| [`orca-team-retro`](./skills/orca-team-retro/SKILL.md) | 收尾 | owner 批准后的流程复盘与候选提案 |
| [`orca-team-workflow-event`](./skills/orca-team-workflow-event/SKILL.md) | 跨角色交接 | 共用 JSON 信封、事件 ID 和逐类型字段校验 |
| [`orca-team-workflow-dispatch`](./skills/orca-team-workflow-dispatch/SKILL.md) | 跨角色交接 | 校验路由和会话，统一通过 Orca 发送与接收 |

## 运行时产物

| 类型 | 位置 |
| --- | --- |
| Intake issue | local：`.orca/intake/YYYY-MM-DD-<slug>.md`；github：`orca/intake` labeled issue |
| Spec | `.orca/<slug>/spec/YYYY-MM-DD-<slug>.md` |
| Ticket | local：`.orca/<slug>/issues/NN-<slug>.md`；github：`orca/ticket` labeled sub-issue |
| Research report | `.orca/<slug>/research/YYYY-MM-DD-<topic>.md` |
| Prototype | `.orca/<slug>/prototype/` |
| Research return ledger | 按需：发生调研退回时为 `.orca/<slug>/returns.md` |
| Retro report | 按需：owner 要求复盘时为 `.orca/<slug>/retro/YYYY-MM-DD-retro.md` |
| Integration branch | `integrations/<slug>` |
| Ticket branch | local：`ticket/<NN>-<slug>`；github：`ticket/<issue-number>-<slug>` |
| Ticket worktree | Orca-managed worktree；路径和 ID 由 `orca worktree create --json` 返回 |

Ticket 只能是 `ready-for-agent`、`in-progress`、`done` 或 `blocked`；只有 `dispatch` 可改状态。审查返修最多三轮，超过后熔断并交 owner 裁决。票图完成后先做 spec 终审，再进入 `READY_FOR_OWNER_REVIEW`；owner 可要求 `retro` 复盘流程，最多生成 3 条候选，候选必须由 owner 批准并经 guide 建 intake。

## 维护与校验

```bash
npm ci
npm run check-frontmatter
npm run check-orca
npm run check-formal
```

`check-frontmatter` 解析 YAML 并检查 Agent Skills 字段和 Orca 命名规则。CI 还用固定版本的 [Agent Skills 官方校验器](https://agentskills.io/specification#validation) 验证仓库内的 15 个 skill。

`check-formal` 读取结构化事件定义、SOUL 交接入口和 dispatch 决策表，验证以下性质。

- 14 种事件分别验证 local 和 GitHub 正文，检查角色、事件名、tracker 和必填字段。通过模拟 Orca CLI 验证实际发送入口。
- 在同一仓库、同一 slug、两张就绪票的模型中，重复启动、发送失败或回执丢失后仍能按投递证据恢复。结果未知时等待核实。
- 人工批准的 16 种输入组合各自只有一个规定动作。旧请求和重复答复不能再次触发复盘或关闭。
- GitHub 重开成功但标签修改失败时从标签步骤恢复。跨 spec 阻塞只有在原生依赖方向正确、新 spec 完成且 owner 解除后才能重新终审。
- 合并权在批准后归 dispatch：审批问题必须写明批准后由 dispatch 执行 `main` 合并；SOUL 必须包含 `git merge --no-ff <Head SHA>` 和 12 种输入组合的合并决策表，且不得出现 `git push`。
- QA finding 按 `blocking`、`decision-required` 和 `non-blocking` 三类计数；`decision-required` 进入 18 种输入组合的持久决策门，未绑定 owner 答复不得派发阻塞票或进入 Owner Review。
- 声明为已存在的 artifact 路径按 4 种存在性组合归一，缺失路径改写为 `无（<类别>未发生）`；owner 答复按 3 种映射归一，裸批准落到推荐项。

负向回归测试在临时副本中修改合同并核对错误类型。真实群聊投递和 GitHub 写入另做端到端验收。

修改 skill、bot 或合同后必须完整运行这三项检查。同步上游前，先读 [`docs/orca/upstream-overrides.md`](./docs/orca/upstream-overrides.md)；不要把上游冒号命名、远端 tracker、泛用子代理或深层 skill 目录带回本仓库。

## 项目结构

```text
AGENTS.md                         维护者约束与保留范围
bots/<role>/SOUL.md               七个角色的运行时源
docs/orca/                        维护者文档，不是 skill 运行时依赖
skills/orca-team-<action>/        15 个扁平 skill
scripts/                          安装、链接和静态校验
.github/workflows/check.yml       GitHub Checks
```

## 文档

- [文档索引](./docs/README.md)
- [角色与 handoff 合同](./docs/orca/team-contract.md)
- [端到端工作流](./docs/orca/workflow.md)
- [上游同步覆盖点](./docs/orca/upstream-overrides.md)

## License

[MIT](./LICENSE)
