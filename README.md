# Orca Team Skills

所有 skill 都扁平放在 `skills/` 一级；目录名和 frontmatter 调用名都使用 `orca-team-` 前缀。
上游基线：`mattpocock/skills` commit `688f28b1fffc493a91d0d92f4a41ec1a8a853194`。

## 安装

```bash
./scripts/link-skills.sh
npm run install:orca-bots
```

`link-skills.sh` 会把保留的 skill symlink 到本地 harness 目录。`install:orca-bots.sh` 以 `bots/manifest.json` 为源，把 `bots/<role>/SOUL.md` 幂等安装到现有 bot；缺失 bot 时只输出 `orca bot create --offer` 提案命令，等 owner 批准。安装后重载 Orca bots。

`bots/` 是 Orca 团队的运行时配置源；本仓库不跟踪 Orca 生成的 `bot.json`、`AGENTS.md` 或 `CLAUDE.md`。

## Skill 命名

目录名和 harness 里的调用名都必须能在跨平台文件系统上安全落地，因此统一使用 `orca-team-<action>`。命名跟随 Orca Team 的动作，而不是上游实现名：

| 上游概念 | 本仓库目录 | 调用名 | Orca 用途 |
| --- | --- | --- | --- |
| setup | `skills/orca-team-setup` | `/orca-team-setup` | 目标仓库配置与完成 gate |
| grilling | `skills/orca-team-clarify` | `/orca-team-clarify` | 决策澄清原语 |
| grill-with-docs | `skills/orca-team-design` | `/orca-team-design` | architect 需求澄清入口 |
| domain-modeling | `skills/orca-team-domain` | `/orca-team-domain` | 术语表与 ADR |
| to-spec | `skills/orca-team-spec` | `/orca-team-spec` | 技术方案 |
| to-tickets | `skills/orca-team-tickets` | `/orca-team-tickets` | 票图 |
| tdd | `skills/orca-team-implement` | `/orca-team-implement` | dev 单票实现 |
| code-review | `skills/orca-team-review` | `/orca-team-review` | qa 两轴审查 |
| triage | `skills/orca-team-triage` | `/orca-team-triage` | issue/PR 分诊 |
| research | `skills/orca-team-research` | `/orca-team-research` | 证据调研 |
| prototype | `skills/orca-team-prototype` | `/orca-team-prototype` | 可行性原型 |

在目标仓库运行 `/orca-team-setup`。只有 `docs/agents/orca-setup.json` 标记为 `complete` 后，才允许进入 architect、dispatch、dev 或 qa 流程。

## Orca 合同

- 角色：`guide -> research -> guide`、`guide -> architect`、`architect -> dispatch`、`dispatch -> dev`、`dev -> qa`、`qa -> dispatch/dev`。
- Spec：`.orca/<slug>/spec/YYYY-MM-DD-<slug>.md`
- Tickets：`.orca/<slug>/issues/NN-<slug>.md`
- Research：`.orca/<slug>/research/YYYY-MM-DD-<topic>.md`
- Return ledger：`.orca/<slug>/returns.md`
- Prototype：`.orca/<slug>/prototype/`
- Integration branch：`integrations/<slug>`
- Ticket branch：`ticket/<NN>-<slug>`
- Ticket states：`ready-for-agent`、`in-progress`、`done`、`blocked`
- Issue tracker：`.orca/intake/YYYY-MM-DD-<slug>.md`；本地 Markdown 唯一

`docs/orca/` 是维护者文档，不是运行时合同。skill 安装后只能读取目标仓库中的 `docs/agents/`；`/orca-team-setup` 会把内嵌 seed 复制到那里。维护者合同见 [`docs/orca/team-contract.md`](./docs/orca/team-contract.md)，同步上游时的覆盖点见 [`docs/orca/upstream-overrides.md`](./docs/orca/upstream-overrides.md)。

## 保留的 Skill

| Skill | 用途 |
| --- | --- |
| `orca-team-setup` | 写入本地 tracker、标签映射、领域文档、Orca 合同和完成 gate |
| `orca-team-triage` | 本地 issue 分诊与 agent brief |
| `orca-team-clarify` | 按轮次澄清决策 |
| `orca-team-design` | architect 入口，澄清并沉淀领域文档 |
| `orca-team-domain` | 维护术语与 ADR |
| `orca-team-spec` | 合成技术方案 |
| `orca-team-tickets` | 拆出带阻塞边的垂直切片 |
| `orca-team-implement` | dev 实现单票 |
| `orca-team-review` | qa 审查 Standards 与 Spec |
| `orca-team-research` | 调研与证据报告 |
| `orca-team-prototype` | 一次性可行性原型 |

## 校验

```bash
npm run check-frontmatter
npm run check-orca
npm run check-formal
```
