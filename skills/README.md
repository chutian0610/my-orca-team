# Orca Team Skills

所有 skill 都扁平放在本目录一级。目录名和 frontmatter 调用名都使用 `orca-team-` 前缀。命名跟随 Orca Team 动作，而不是上游实现名。

## 仅显式触发

源文件通过 `metadata.orca-team-invocation: "manual"` 声明调用方式，安装脚本为各客户端生成对应策略。

- **[orca-team-setup](./orca-team-setup/SKILL.md)** 配置选定的 tracker、标签映射、领域文档、Orca 合同和完成 gate。
- **[orca-team-triage](./orca-team-triage/SKILL.md)** 分诊本地 Markdown 或 GitHub intake issue，并生成可执行 brief。
- **[orca-team-design](./orca-team-design/SKILL.md)**: architect 入口；澄清需求并沉淀术语与 ADR。
- **[orca-team-spec](./orca-team-spec/SKILL.md)**: 把已澄清的上下文合成 spec，Orca 模式写入 `.orca/<slug>/spec/`。
- **[orca-team-tickets](./orca-team-tickets/SKILL.md)**: 把 spec 拆成带阻塞边的垂直切片，交给 `dispatch`。
- **[orca-team-improve-architecture](./orca-team-improve-architecture/SKILL.md)** 扫描架构改进候选，由 owner 选择是否进入设计流程。
- **[orca-team-retro](./orca-team-retro/SKILL.md)** 根据交付证据生成流程复盘和改进候选。

## 可自动调用

- **[orca-team-clarify](./orca-team-clarify/SKILL.md)**: 需求澄清原语；按轮次追问，事实由 agent 查证，决策由 owner 确认。
- **[orca-team-domain](./orca-team-domain/SKILL.md)**: 维护目标仓库的术语表与 ADR。
- **[orca-team-implement](./orca-team-implement/SKILL.md)**: dev 用红绿重构实现单张票。
- **[orca-team-review](./orca-team-review/SKILL.md)**: qa 审查 Standards 与 Spec；Orca 模式顺序执行。
- **[orca-team-research](./orca-team-research/SKILL.md)**: research bot 收集一手证据并产出结论报告。
- **[orca-team-prototype](./orca-team-prototype/SKILL.md)**: 只在必须用可运行答案收敛不确定性时做一次性原型。
- **[orca-team-workflow-event](./orca-team-workflow-event/SKILL.md)**：七个角色共用的信封、逐类型事件参考和字段校验。
- **[orca-team-workflow-dispatch](./orca-team-workflow-dispatch/SKILL.md)**：七个角色共用的跨角色路由、发送与接收入口。
