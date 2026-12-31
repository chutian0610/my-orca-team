# Orca Team

[![Checks](https://github.com/chutian0610/my-orca-team/actions/workflows/check.yml/badge.svg)](https://github.com/chutian0610/my-orca-team/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

一组面向 Orca 的固定角色工程技能包。`guide`、`research`、`architect`、`dispatch`、`dev`、`qa`、`retro` 七个角色负责需求接入、澄清、调研、设计、拆票、实现、审查、合入和流程复盘；本地 Markdown 是唯一权威 tracker，外部系统只能作为 owner 确认后的 intake 指针来源。

## 快速开始

要求 Node.js 22+、Git、`jq` 和 Orca CLI。推荐先在 Orca 界面手动创建一个临时引导 bot：`orca-team-install`，purpose 写 `运行 Orca Team 安装脚本，不处理业务需求`。它的唯一职责是执行安装命令、展示审批结果并在完成后提示清理。

```bash
ORCA_TEAM_REPO="chutian0610/my-orca-team"
ORCA_TEAM_SRC="$(mktemp -d)"
git clone --depth 1 "https://github.com/$ORCA_TEAM_REPO.git" "$ORCA_TEAM_SRC"
npx skills@latest add "$ORCA_TEAM_SRC" -g -s '*' -a codex opencode claude-code -y
(cd "$ORCA_TEAM_SRC" && npm run install:orca-bots -- --offer)
```

`skills` 仍负责安装 16 个 skill，并原样携带三个执行器的调用策略；浅克隆只用于复用同一份源码同步 bot 的 `SOUL.md`。

让 `orca-team-install` 在一次会话中执行这段命令。owner 在 Orca 卡片上接受 7 个提案后，让它重跑同目录的 `npm run install:orca-bots` 同步 `SOUL.md`。Orca CLI 只能提交 `bot create --offer` 审批卡，不能绕过 owner 直接创建 bot。安装完成后重载 Orca bots，并可以删除临时引导 bot。

在 Orca 会话里对 `guide` 提出需求即可。`guide` 会在目标仓库缺少或需要升级 setup gate 时运行 `/orca-team-setup`，然后按角色合同分诊和交接。

群聊由 owner 在 Orca 界面创建，例如 `开发小队`，再把七个固定角色加入房间。当前 Orca CLI 能列出和打开每个 bot 在群房间中的座席，但没有创建群房间或把 bot 加入房间的命令。

## 文档

- [使用与流程](./docs/usage.md)
- [文档索引](./docs/README.md)
- [角色与 handoff 合同](./docs/orca/team-contract.md)
- [端到端工作流](./docs/orca/workflow.md)

## License

[MIT](./LICENSE)
