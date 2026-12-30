# 目标仓库的工作流配置

Setup 把本 skill 的 [默认工作流](../assets/orca-workflow.json) 安装到目标仓库的 `docs/agents/orca-workflow.json`。这是跨角色阶段转换的配置源。安装后，owner 可以在七个固定角色和各自已支持的职责内调整配置。

- `version` 是配置格式版本，当前为 `1`。 `entry` 是 guide 开始受理时的阶段 ID。
- `stages` 把阶段 ID 映射到 `role` 和 `handler`。阶段 ID 可改名。同一个 handler 可以用于多个阶段。handler 对应 SOUL 已支持的角色动作，发送和接收哪些事件受该动作的权限限制。
- `transitions` 按 `from` 阶段和 `event` 选中一条转换。每个 `branches[].to` 指向一个目标阶段，目标阶段的 `role` 决定接收者。
- `when` 内的条件必须全部满足。每条条件使用 `field`、`op`、`value`，例如 `{"field":"payload.decisions.length","op":"gt","value":0}`。可用操作为 `eq`、`ne`、`gt`、`exists`。比较不做类型转换，缺失字段只匹配 `exists: false`。同一转换最多可有一个省略 `when` 的默认分支；命中多个条件分支、没有可用分支或引用未知阶段时停止。
- `inspect-workflow <repository>` 返回配置及文件修订标识。首个 intake 固定该标识，后续交接和重试沿用。变更配置后，新需求使用新修订；旧任务的待处理交接需由 owner 核对并明确恢复，不能直接以新修订继续。

例如，默认调研完成后交回 guide。若要让已有明确结论的调研直接进入 architect 的设计阶段，可以把 `research.completed` 的默认分支改为 `{"to":"design"}`，保留需要 owner 裁决时的 `research-decision` 分支。终审和单票 QA 的阻塞、待裁决和 owner 审批仍受对应处理规则约束。

事件的公共信封与 payload 格式由 `orca-team-workflow-event` 定义。投递正文额外带上 `workflow: { stage, revision }`，由 dispatch 的 `prepare` 绑定。接收时再次核对配置和真实角色，并返回目标阶段。
