# AGENTS.md

请使用中文对话。

## 运行时合同

- 固定七角色是 `guide`、`research`、`architect`、`dispatch`、`dev`、`qa`、`retro`。运行时权威源是 `bots/manifest.json` 和 `bots/<role>/SOUL.md`；角色疆域与 handoff 细节见 `docs/orca/team-contract.md`。
- 目标仓库的 setup gate 是 `docs/agents/orca-setup.json`。gate 缺失、损坏、不是 `complete` 或缺少当前 `handoffProtocolVersion` 时，`guide` 运行 `/orca-team-setup`；其他 bot 必须退回 `guide`。
- setup 必须让 owner 显式选择唯一 tracker：`local` 用 `.orca/` Markdown，`github` 只用配置仓库的 GitHub Issues 和 native relationships。不得混用 ticket 权威，也不接入其他 hosted tracker。
- triage 标签必配。不能因为当前 harness 看不到 `orca-team-triage` 就跳过配置。
- 跨角色工作只走合同 handoff。原生子代理只用于 `review`、`improve-architecture`、`research`、`clarify` 规定的角色内只读取证；结论、写入和交接仍由固定角色完成。

## 维护规则

- `skills/` 只保留 16 个一级目录：`setup`、`triage`、`clarify`、`design`、`domain`、`spec`、`tickets`、`research`、`prototype`、`implement`、`review`、`improve-architecture`、`retro`、`workflow-event`、`workflow-dispatch`、`workflow-gate`，目录和 frontmatter 一律加 `orca-team-` 前缀。不重新导入实现编排、wayfinder、PR、写作或教学类 skill。
- Orca 行为直接写在 `SKILL.md` 或 seed template 里；skill 运行时不得引用本仓库 `docs/orca/`。目标仓库合同只放在目标仓库 `docs/agents/`，通用事件协议随 skill 发布。
- 新增 skill 前先说明归属角色和流程步骤；修改 Orca 适配行为后更新 `docs/orca/upstream-overrides.md`。
- 修改 skill、bot 或合同后运行 `npm run check-frontmatter && npm run check-orca && npm run check-formal`。
