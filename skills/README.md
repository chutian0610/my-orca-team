# Orca Team Skills

所有 skill 都扁平放在本目录一级。目录名和 frontmatter 调用名都使用 `orca-team-` 前缀。命名跟随 Orca Team 动作，而不是上游实现名。

## 仅显式触发

源文件通过 `disable-model-invocation: true`、`metadata.opencode/autoinvoke: "false"` 和 `agents/openai.yaml` 声明调用方式。用 `npx skills` 安装时，Claude Code、OpenCode 和 Codex 分别读取对应策略，安装过程不需要额外改写副本。

- **[orca-team-setup](./orca-team-setup/SKILL.md)** 配置选定的 tracker、标签映射、领域文档、Orca 合同和完成 gate。
- **[orca-team-triage](./orca-team-triage/SKILL.md)** 分诊本地 Markdown 或 GitHub intake issue，并生成可执行 brief。
- **[orca-team-design](./orca-team-design/SKILL.md)**: architect 入口；澄清需求并沉淀术语与 ADR。
- **[orca-team-spec](./orca-team-spec/SKILL.md)**: 把已澄清的上下文合成 spec，Orca 模式写入 `.orca/<slug>/spec/`。
- **[orca-team-tickets](./orca-team-tickets/SKILL.md)**: 把 spec 拆成带阻塞边的垂直切片，交给 `dispatch`。
- **[orca-team-improve-architecture](./orca-team-improve-architecture/SKILL.md)** 由 architect 委托只读代码扫描、验证候选，再请 owner 选择。
- **[orca-team-retro](./orca-team-retro/SKILL.md)** 根据交付证据生成流程复盘和改进候选。

## 可自动调用

- **[orca-team-clarify](./orca-team-clarify/SKILL.md)** 按轮澄清需求，按需委托事实查证，决策由 owner 确认。
- **[orca-team-domain](./orca-team-domain/SKILL.md)**: 维护目标仓库的术语表与 ADR。
- **[orca-team-implement](./orca-team-implement/SKILL.md)**: dev 用红绿重构实现单张票。
- **[orca-team-review](./orca-team-review/SKILL.md)** Standards 与 Spec 各交一个只读原生子代理，由 qa 复核并出具报告。
- **[orca-team-research](./orca-team-research/SKILL.md)** 委托子代理查找独立的一手证据，由 research bot 复核并产出报告。
- **[orca-team-prototype](./orca-team-prototype/SKILL.md)**: 只在必须用可运行答案收敛不确定性时做一次性原型。
- **[orca-team-workflow-event](./orca-team-workflow-event/SKILL.md)**：七个角色共用的信封、逐类型事件参考和字段校验。
- **[orca-team-workflow-dispatch](./orca-team-workflow-dispatch/SKILL.md)**：七个角色共用的跨角色路由、发送与接收入口。
- **[orca-team-workflow-gate](./orca-team-workflow-gate/SKILL.md)**：七个相关角色共用的只读前置 gate runner。

## 安装与显式触发

运行 `npx skills@latest add . -g -s '*' -a codex opencode claude-code -y` 后，OpenCode、Codex 和 Claude Code 都能读取全部 16 个 skill。OpenCode 显式调用使用 `@orca-team-setup` 这类 skill ID；Codex 使用 `$orca-team-setup`；Claude Code 使用 `/orca-team-setup`。

可用 `opencode api GET /api/skill` 检查新版 skill 是否已注册。显式调用时使用 `@orca-team-setup` 等原有 skill ID。 [OpenCode skill 调用方式](https://opencode.ai/docs/skills/#loading)
