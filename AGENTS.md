# AGENTS.md

请使用中文进行对话。

## Orca 约束

- 固定角色是 `guide`、`research`、`architect`、`dispatch`、`dev`、`qa`、`retro`；维护者视角的角色疆域和 handoff 见 `docs/orca/team-contract.md`，运行时源是 `bots/<role>/SOUL.md` 与 `bots/manifest.json`。
- 目标仓库的 setup gate 是 `docs/agents/orca-setup.json`，交接阶段与路由由 `docs/agents/orca-workflow.json` 配置。任一配置缺失、损坏、gate 不是 `complete` 或未声明当前 `handoffProtocolVersion` 时，`guide` 运行 `/orca-team-setup`，其他 bot 必须退回 `guide`。
- 目标仓库 setup 时必须显式选择唯一 tracker：`local` 或 `github`。`local` 使用 `.orca/` Markdown；`github` 只使用配置仓库的 GitHub Issues 和 native relationships。不得混合 ticket 权威，也不支持其他 hosted tracker。
- triage 标签永远必配；不能因为某个 harness 当前看不到 `orca-team-triage` 就跳过配置。
- Orca 模式下不使用泛用子代理替代角色。跨角色工作只走合同里的 handoff。

## 维护规则

- 只保留 Orca 流程需要的 skill，新增前先说明它属于哪个角色和哪一步。
- 上游基线：`mattpocock/skills` commit `688f28b1fffc493a91d0d92f4a41ec1a8a853194`。
- Skill 目录扁平放在 `skills/` 一级，目录名和 frontmatter 调用名都用跨平台安全的 `orca-team-` 前缀。名字跟随 Orca 动作命名，不沿用上游实现名；Orca 行为直接写在 SKILL.md 或 seed template 里。
- 修改上游行为后，更新 `docs/orca/upstream-overrides.md`。
- 修改 skill、bot 或合同后运行：`npm run check-frontmatter && npm run check-orca && npm run check-formal`。

## 保留范围

`skills/` 只保留 15 个一级目录：`orca-team-setup`、`orca-team-triage`、`orca-team-design`、`orca-team-clarify`、`orca-team-domain`、`orca-team-spec`、`orca-team-tickets`、`orca-team-implement`、`orca-team-review`、`orca-team-improve-architecture`、`orca-team-retro`、`orca-team-research`、`orca-team-prototype`、`orca-team-workflow-event`、`orca-team-workflow-dispatch`。两个 workflow skill 由七个角色共用，分别负责事件定义和跨角色交接。不要重新导入实现编排、wayfinder、PR、写作或教学类 skill。运行时不得引用本仓库 `docs/orca/`；目标项目合同位于目标仓库的 `docs/agents/`，通用事件协议随 skill 发布。
