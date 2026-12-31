import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

// Exercise the real checker against individual contract regressions in isolation.
const root = fileURLToPath(new URL("..", import.meta.url));
const fixture = mkdtempSync(join(tmpdir(), "orca-formal-"));
after(() => rmSync(fixture, { recursive: true, force: true }));
for (const dir of ["bots", "skills", "docs", "scripts"]) {
  cpSync(join(root, dir), join(fixture, dir), { recursive: true });
}

const guide = "bots/guide/SOUL.md";
const dispatch = "bots/dispatch/SOUL.md";
const qa = "bots/qa/SOUL.md";
const transport = "skills/orca-team-workflow-dispatch/scripts/handoff.mjs";
const dispatchSkill = "skills/orca-team-workflow-dispatch/SKILL.md";
const ticketStateRunner = "skills/orca-team-workflow-dispatch/scripts/ticket-state.mjs";
const ticketsRunner = "skills/orca-team-workflow-dispatch/scripts/tickets.mjs";
const deliveryRunner = "skills/orca-team-workflow-dispatch/scripts/delivery-state.mjs";
const worktreeRunner = "skills/orca-team-workflow-dispatch/scripts/worktree.mjs";
const integrationRunner = "skills/orca-team-workflow-dispatch/scripts/integration.mjs";
const gateRunner = "skills/orca-team-workflow-gate/scripts/gate.mjs";
const gateSkill = "skills/orca-team-workflow-gate/SKILL.md";
const event = (type) => `skills/orca-team-workflow-event/references/events/${type}.json`;
const cases = [
  [transport, '"--chat", chat,', '"--chat", "chat-constant",', "handoff-safe-transport"],
  [dispatch, "仅在零张活动票时重算 frontier", "直接重算 frontier", "dispatch-resume"],
  [dispatch, "| 等待有效批准 |", "| READY_TO_MERGE |", "owner-release-table"],
  [guide, "local intake 记录 `Blocks: <old-slug>`", "local intake 记录 `Blocked by: <old-slug>`", "guide-retro-intake-authority"],
  [qa, "按情况 C 回报 dispatch `ticket.circuit-broken`", "按情况 C 回报 dispatch `ticket.other-circuit`", "qa-owner-rework-boundary"],
  [qa, "| 3 | 明确批准额外一轮 | 保留计数并交 dev |", "| 3 | 明确批准额外一轮 | 熔断 |", "qa-owner-rework-table"],
  [transport, '"--body-file", bodyPath', '"--body-file", "-"', "handoff-safe-transport"],
  [transport, "writeFileSync(bodyPath, JSON.stringify(body), { mode: 0o600 })", "writeFileSync(bodyPath, JSON.stringify(body), { mode: 0o666 })", "handoff-file-transport"],
  [transport, "rmSync(tempDirectory, { recursive: true, force: true })", "", "handoff-file-transport"],
  [guide, "回执协议：no-ack", "回执协议缺失", "soul-no-ack-protocol"],
  ["skills/orca-team-setup/orca-team.md", "An ordinary Orca ask or mail with a question is conversational: if the requester is waiting, answer it through Orca's ask-reply mechanism.", "Do not reply to ordinary asks", "ordinary-message-reply-scope"],
  ["docs/orca/team-contract.md", "普通 reply 只完成澄清、报告或通道探测，不得接手工作、变更 workflow stage、修改票、绕过门禁或新增范围；新范围仍回 guide。", "普通 reply 可以接手工作", "contract-ordinary-message-reply-scope"],
  ["skills/orca-team-retro/SKILL.md", /$/, "\nLegacy reference: ask-matt\n", "no-upstream-runtime"],
  ["skills/orca-team-improve-architecture/SKILL.md", "inline CSS", "Tailwind CDN", "architecture-offline"],
  [dispatch, "| 否 | * | 等待持锁者 |", "| 否 | * | 核对工单和活动票 |", "dispatch-restart-model"],
  [dispatch, "| 是 | 等待 | 保持原阶段 |", "| 是 | 等待 | 核对工单和活动票 |", "dispatch-restart-model"],
  [dispatch, "| 1 | 0 | 无 | 计算 frontier |", "| 1 | 0 | 无 | 创建工单 |", "dispatch-restart-model"],
  [dispatch, "| 1 | 1 | 无 | 记录派发意图 |", "| 1 | 1 | 无 | 计算 frontier |", "dispatch-restart-model"],
  [dispatch, "| 未知 | 核实投递 |", "| 未知 | 派当前票 |", "dispatch-restart-model"],
  [dispatch, "| 已送达待记账 | 保存回执 |", "| 已送达待记账 | 派当前票 |", "dispatch-restart-model"],
  [dispatch, "| 已记账 | 等待当前票完成 |", "| 已记账 | 计算 frontier |", "dispatch-restart-model"],
  [dispatch, /^3\. 接收 architect 的 `design\.revision-completed` 或 .*$/m, "3. 收到修订回传后直接恢复。", "dispatch-spec-revision-model"],
  [dispatch, "itemId、revisionRequestId、correlationId、repo、slug、ticket、integrationRef、baseSha", "itemId、correlationId、repo、slug、ticket、integrationRef、baseSha", "dispatch-spec-revision-model"],
  [dispatch, "| 待修订 | 修订回传 | 是 | * | 记录恢复意图 |", "| 待修订 | 修订回传 | * | * | 记录恢复意图 |", "dispatch-spec-revision-model"],
  [dispatch, "| 待 guide | 重新评估 | 是 | * | 重新请求修订 |", "| 待 guide | 重新评估 | 是 | * | 记录恢复意图 |", "dispatch-spec-revision-model"],
  [dispatch, "| 待恢复投递 | 取消原交付 | 是 | 确认未送达 | 记账并取消 |", "| 待恢复投递 | 取消原交付 | 是 | * | 记账并取消 |", "dispatch-spec-revision-model"],
  [dispatch, "| 已送达待记账 | * | 补记原回执 |", "| 已送达待记账 | * | 发送原事件 |", "dispatch-spec-revision-model"],
  [dispatch, "| 确认未送达 | 否 | 保持等待 |", "| 确认未送达 | 否 | 发送原事件 |", "dispatch-spec-revision-model"],
  ["bots/dev/SOUL.md", "git merge --autostash --no-overwrite-ignore --no-edit", "git merge --autostash --no-edit", "dev-spec-revision-sync"],
  ["bots/architect/SOUL.md", "持锁完成该次写入及必要的回读", "释放锁后再写入", "spec-revision-write-fence"],
  ["bots/architect/SOUL.md", "收到回复后重新持锁校验", "复用旧校验", "spec-revision-write-fence"],
  ["bots/architect/SOUL.md", "workflow revision、integration 原基线和当前检出分支", "当前请求 ID", "spec-revision-write-fence"],
  [dispatch, "在抢锁前运行 `revision-state.mjs queue-cancel`", "取得锁后再保存取消意图", "spec-revision-cancel-resume"],
  [dispatch, "同一回合继续重试", "超时后等待 owner 重发", "spec-revision-cancel-resume"],
  [dispatch, "处理修订回传和投递恢复消息前均须持锁回读 `pending-cancel`", "恢复消息可以直接发送", "spec-revision-cancel-resume"],
  [dispatch, "| 已持久化 | 未取得 | 保留意图并继续等待 |", "| 已持久化 | 未取得 | 保持原阶段 |", "dispatch-spec-revision-model"],
  [dispatch, "`revision-state.mjs retire`", "仅修改工单状态", "spec-revision-write-fence"],
  [dispatch, "| 是 | 是 | 是 | 进入 frontier |", "| 是 | 是 | 是 | 派当前票 |", "frontier-gate-table"],
  [dispatch, "### Frontier entry gates", "### Frontier gates", "dispatch-setup-contract-frontier-gate"],
  [dispatch, "`/orca-team-workflow-gate` 的 `implementation-workbench`", "手写 Git 校验", "dispatch-setup-contract-frontier-gate"],
  [gateSkill, "This skill never commits", "This skill may commit", "workflow-gate-runner-boundary"],
  [gateRunner, 'command === "setup-contract"', 'command === "display-contract"', "workflow-gate-runner-commands"],
  [dispatch, "local `Status` 的唯一写入通道是 `ticket-state.mjs`", "manual edits are allowed", "dispatch-ticket-state-soul"],
  [dispatch, "--reviewed-head <Head SHA>", "", "dispatch-ticket-state-soul"],
  [dispatchSkill, "Allowed transitions are `ready-for-agent -> in-progress`, `in-progress -> done`, `in-progress -> blocked`, owner-approved `done -> in-progress`, and owner-approved `blocked -> in-progress`.", "Any status change is allowed.", "dispatch-local-ticket-bookkeeping"],
  [dispatchSkill, "For `blocked` or `done` reopening, pass `--owner-approval <owner-approval-reference>`", "", "dispatch-local-ticket-bookkeeping"],
  [ticketStateRunner, 'const allowedTransitions = new Map([', 'const allowedStatuses = new Set([', "ticket-state-script-boundary"],
  [ticketStateRunner, '["blocked", ["in-progress"]],', "", "ticket-state-script-boundary"],
  [ticketStateRunner, '["blocked", ["in-progress"]],', "", "ticket-state-progress"],
  [ticketStateRunner, '["blocked", ["in-progress"]],', '["blocked", ["ready-for-agent"]],', "ticket-state-guarded-edges"],
  [ticketStateRunner, '["done", ["in-progress"]],', '["done", ["done"]],', "ticket-state-done-entry"],
  [ticketStateRunner, '["in-progress", ["done", "blocked"]],', '["in-progress", ["blocked"]],', "ticket-state-progress"],
  [ticketStateRunner, /readLocalSetup\(repo\);/g, "", "ticket-state-script-boundary"],
  [ticketStateRunner, "--owner-approval is required only for blocked or done -> in-progress", "", "ticket-state-script-boundary"],
  [dispatch, "执行 `blocked -> in-progress`，传 `--owner-approval <批准引用>`", "", "dispatch-ticket-state-soul"],
  [dispatch, "执行 `blocked -> in-progress`，传 `--owner-approval <批准引用>`", "", "local-transition-blocked-to-progress"],
  [dispatch, "frontier 只能由 `tickets.mjs select` 决定", "frontier can be inferred", "dispatch-runtime-soul"],
  [dispatch, "投递状态只能由 `delivery-state.mjs` 记账", "delivery receipts can be inferred", "dispatch-runtime-soul"],
  [dispatch, "worktree 只能由 `worktree.mjs reconcile/remove` 对账和清理", "worktrees can be inferred", "dispatch-runtime-soul"],
  [dispatch, "票分支合入只能由 `integration.mjs merge-ticket` 执行", "ticket merges can be inferred", "dispatch-runtime-soul"],
  [dispatchSkill, "Dispatch must not override a returned selection", "Dispatch may override a returned selection", "dispatch-local-frontier-runtime"],
  [ticketsRunner, /selectedTicket/g, "choice", "tickets-script-boundary"],
  [ticketsRunner, 'tokenPattern = /^\\d{2}-', 'tokenPattern = /^[a-z]-', "tickets-machine-format-boundary"],
  [deliveryRunner, 'statuses = ["prepared", "attempt-unknown", "recorded", "confirmed-undelivered"]', 'statuses = ["prepared", "sent"]', "delivery-state-script-boundary"],
  [deliveryRunner, 'record.sender === options["--sender"]', 'true', "delivery-state-script-boundary"],
  [deliveryRunner, 'throw new Error("record-sent requires an attempt-unknown delivery; run mark-attempted before the transport");', "", "delivery-state-script-boundary"],
  [deliveryRunner, 'throw new Error("confirm-not-sent requires an attempt-unknown delivery; run mark-attempted before the transport");', "", "delivery-state-script-boundary"],
  [deliveryRunner, "cannot mark a ${current.status} delivery as attempted", "", "delivery-state-model"],
  [gateRunner, 'throw new Error(`--spec must be a file inside ${specDirectory}/; got ${spec}`);', "", "workflow-gate-workbench-slug-binding"],
  [gateRunner, 'throw new Error(`--tickets-dir must be ${issuesDirectory}; got ${ticketsDirectory}`);', "", "workflow-gate-workbench-slug-binding"],
  [gateRunner, 'gate.value?.workflowConfig !== ".orca/docs/orca-workflow.json"', "false", "workflow-gate-workbench-slug-binding"],
  [worktreeRunner, "expected exactly one Orca worktree", "expected any Orca worktrees", "worktree-script-boundary"],
  [worktreeRunner, 'cleanup && worktreeId === undefined', 'false', "worktree-script-boundary"],
  [integrationRunner, 'git(repo, ["merge", "--no-ff", "--no-overwrite-ignore", "-m", message, head]', 'git(repo, ["merge", "--ff-only", "-m", message, head]', "integration-script-boundary"],
  [integrationRunner, 'git(repo, ["symbolic-ref", "--quiet", "HEAD"], { allowedCodes: [0, 1] }).stdout', '""', "integration-script-boundary"],
  [dispatch, "从 `ready-for-agent` 提交为 `in-progress`", "手动改为 in-progress", "transition-ready-to-progress"],
  [dispatch, "执行 `in-progress -> blocked`", "手动改为 blocked", "transition-progress-to-blocked"],
  [dispatch, "`done -> in-progress`", "`done -> ready-for-agent`", "local-transition-done-to-progress"],
  ["skills/orca-team-setup/orca-team.md", "Local ticket status bookkeeping: `dispatch` changes only the ticket `Status:` line through `/orca-team-workflow-dispatch`'s `ticket-state` script.", "", "seed-ticket-state-bookkeeping"],
  [dispatch, "## External wiring ownership", "## 外部接线", "dispatch-external-wiring-frontier-gate"],
  [dispatch, "| 是 | 否 | * | 是 | 重新终审 |", "| 是 | 否 | * | 是 | 等待有效批准 |", "owner-release-table"],
  [dispatch, "批准关联字段：item、request、base、head", "批准关联字段：item、base、head", "owner-release-table"],
  [dispatch, "| * | * | * | 否 | 保持原阶段 |", "| * | * | * | 否 | READY_TO_MERGE |", "owner-release-table"],
  [dispatch, "| retro pending | 向 retro 交接 |", "| closing | 关闭 item |", "owner-release-table"],
  [guide, "发送 `design.requested`。", "", "handoff-matrix"],
  [guide, "等待提交期间结束本轮，不分诊、不发 handoff", "等待提交期间可正常交接", "guide-setup-commit-before-handoff"],
  ["skills/orca-team-setup/SKILL.md", "ask the owner to commit before continuing", "continue without an owner commit", "setup-owner-commit-prompt"],
  [event("final-spec.requested"), '"itemId": "id", ', "", "handoff-field"],
  [guide, "不保留对话原文或粘贴原文", "保留对话原文和粘贴原文", "intake-persistence-authority"],
  ["skills/orca-team-setup/issue-tracker-local.md", "without that pointer the claimed platform is not authoritative", "the owner's claimed platform is authoritative", "intake-persistence-authority"],
  [qa, "发送 `final-spec.completed`。", "发送 `ticket.review-passed`。", "handoff-matrix"],
  [event("final-spec.completed"), ', "crossTicketChecks": "text"', "", "handoff-field"],
  [dispatch, "批准后由 dispatch 执行 main 合并", "进入合并", "merge-authority"],
  [dispatch, "直接通过的 `owner-review` 和已放行的 `final-decision` 都从本节开始", "只有 `owner-review` 从本节开始", "status-mirror-state-order"],
  [dispatch, "未批准时不得合并", "可按 owner 批准合并 main", "merge-authority"],
  [dispatch, "不得 push 或改写历史", "可执行 git push 或改写历史", "merge-authority"],
  [dispatch, "先按「合并默认分支」表执行合并，再在当前对话输出最终报告", "输出最终报告", "merge-before-ready"],
  [dispatch, "| 是 | 是 | 复杂 | 交 owner，保持 item open |", "| 是 | 是 | 复杂 | 合并并记录 merge commit |", "merge-decision-table"],
  [dispatch, "| 是 | 否 | * | 停止并核对工作树 |", "| 是 | 否 | * | 重新终审 |", "merge-decision-table"],
  [dispatch, "| 否 | 路径 | 改为 无（<类别>未发生）并记录 item |", "| 否 | 路径 | 保留 |", "artifact-reference-table"],
  [dispatch, "| 裸批准 | 当前 recommended 选项 | 先复述映射再执行 |", "| 裸批准 | 无 | 保持原阶段并复述选项 |", "reply-mapping-table"],
  [guide, /无（未发生退回）/g, ".orca/<slug>/returns.md", "ledger-conditional"],
  [qa, "的 `final-report-path` 以仓库、slug、`reviewId` 取得 Git 共享目录内的绝对路径", "的旧报告路径", "qa-report-artifact"],
  [event("final-spec.completed"), '"report": "finalReport", ', "", "handoff-field"],
  ["docs/orca/team-contract.md", "<git-common-dir>/orca-final-reports/<slug>/<reviewId>.md", "", "unified-workspace-path"],
  [event("ticket.review-passed"), '"decisions": "decisions"', '"decisions": "texts"', "qa-review-handoff-summary"],
  ["skills/orca-team-triage/SKILL.md", "--owner-approved --normalized-only", "--owner-approved", "issue-intake-boundary"],
  ["skills/orca-team-triage/scripts/external-intake.mjs", '"--normalized-only", flag: true', '"--normalized-only"', "external-intake-runner-boundary"],
  ["skills/orca-team-triage/scripts/external-intake.mjs", 'const state = "needs-triage";', 'const state = "ready-for-agent";', "external-intake-runner-boundary"],
  ["skills/orca-team-triage/scripts/external-intake.mjs", '{ name: "--category", required: true },', '{ name: "--category", required: true }, { name: "--state" },', "external-intake-runner-boundary"],
  ["bots/guide/SOUL.md", "`external-intake.mjs`", "manual external intake", "local-intake-guide-only"],
  ["skills/orca-team-workflow-dispatch/scripts/status-mirror.mjs", 'const statuses = ["prepared", "pending", "synced"]', 'const statuses = ["prepared", "failed", "synced"]', "status-mirror-runner-boundary"],
  ["skills/orca-team-workflow-dispatch/scripts/status-mirror.mjs", "done projection requires the bound default branch checkout", "skip the default branch checkout", "status-mirror-runner-boundary"],
  ["skills/orca-team-workflow-dispatch/scripts/status-mirror.mjs", "done projection is terminal for the local source", "allow a delayed owner-review projection", "status-mirror-runner-boundary"],
  ["skills/orca-team-workflow-dispatch/scripts/status-mirror.mjs", 'verifyBinding(repo, slug, record, source, "sync");', "", "status-mirror-runner-boundary"],
  ["skills/orca-team-triage/scripts/external-intake.mjs", "must not contain Markdown headings or HTML comments", "allow Markdown headings in normalized text", "external-intake-runner-boundary"],
  ["skills/orca-team-triage/scripts/external-intake.mjs", "--provider-command must be a PATH command or an absolute executable path", "allow relative provider paths", "external-intake-runner-boundary"],
  ["bots/dispatch/SOUL.md", "合并未成功前不得投影 `done`", "合并尝试后即可投影 `done`", "dispatch-status-mirror-boundary"],
  ["skills/orca-team-setup/orca-team.md", "never rolls back local review, merge or item state", "may roll back local review on mirror failure", "seed-status-mirror-boundary"],
  ["docs/orca/team-contract.md", "合并未成功前不得投影 `done`", "合并尝试后即可投影 `done`", "contract-status-mirror-boundary"],
  ["bots/qa/SOUL.md", /blocking=N；decision-required=N；non-blocking=N/g, "blocking=N；decision=N；non-blocking=N", "qa-review-report-contract"],
  [dispatch, "### 决策门（QA 发现跨票 scope/contract/deployment 问题后必做）", "### 决策门（可选）", "decision-required-gate"],
  [dispatch, "| 含糊或无关 | * | * | 保持 decision pending |", "| 含糊或无关 | * | * | 消费决策并重算 frontier |", "decision-gate-table"],
  ["skills/orca-team-setup/orca-team.md", "Setup contract commit gate", "Setup contract display gate", "seed-setup-contract-commit-gate"],
  ["skills/orca-team-setup/orca-team.md", "Implementation workbench commit gate", "Implementation workbench advisory gate", "seed-workflow-gate-boundary"],
  ["skills/orca-team-setup/orca-team.md", "External system wiring ownership is part of the approved ticket graph", "External system wiring is advisory", "seed-external-wiring-gate"],
  ["skills/orca-team-spec/SKILL.md", "## External wiring ownership", "## Wiring notes", "spec-external-wiring-template"],
  ["bots/architect/SOUL.md", "## Testing Decisions", "## Test Notes", "spec-template-architect-alignment"],
  ["skills/orca-team-tickets/SKILL.md", "\nStatus: ready-for-agent\n", "\n**Status:** ready-for-agent\n", "ticket-machine-template"],
  ["skills/orca-team-tickets/SKILL.md", "\nBlocked by: None\n", "\n**Blocked by:** None\n", "ticket-machine-template"],
  ["skills/orca-team-tickets/SKILL.md", "\nRework attempts: 0\n", "\n**Rework attempts:** 0\n", "ticket-machine-template"],
  ["skills/orca-team-tickets/SKILL.md", "Build an external wiring ownership map before drafting dependencies", "Consider external wiring later", "ticket-external-wiring-map"],
  ["bots/architect/SOUL.md", "owner 未确认归属前不得发布或交接", "owner 未确认归属前也可交接", "external-wiring-review-gate"],
  ["skills/orca-team-review/SKILL.md", "external-system wiring owner", "deployment-ownership", "external-wiring-review-gate"],
  ["skills/orca-team-review/SKILL.md", "`/orca-team-workflow-gate` `fixed-point`", "manual Git checks", "review-runtime-fixed-point"],
  ["skills/orca-team-review/SKILL.md", "A coverage gap never counts as an empty findings list", "Treat a coverage gap as an empty findings list", "review-independent-axes"],
  ["skills/orca-team-review/SKILL.md", "Do not end the turn with a background command still running", "End the turn while a background command runs", "review-required-verification-completion"],
  ["skills/orca-team-setup/orca-team.md", "Never leave required evidence on a background process and rely on a later notification, schedule, peer message, or wake to resume the workflow.", "A later wake may resume pending background verification", "seed-required-verification-completion"],
  ["bots/qa/SOUL.md", "不得带着仍在运行的后台命令结束回合", "可以在后台命令运行时结束回合", "qa-required-verification-completion"],
  ["skills/orca-team-setup/orca-team.md", "No child agents, background agents, workers, or bots are launched for their evidence gathering.", "Launch child agents for evidence gathering", "seed-direct-verification-boundary"],
  ["skills/orca-team-improve-architecture/SKILL.md", "inspect the affected call paths directly in the current session", "delegate the affected call paths to a child agent", "architecture-improvement-boundary"],
  ["skills/orca-team-setup/SKILL.md", "Never keep both layouts as authoritative.", "Keep docs/agents alongside .orca/docs", "contract-layout-migration"],
  ["skills/orca-team-setup/SKILL.md", "Count exact `## Agent skills` headings.", "Count the first `## Agent skills` heading.", "agent-skills-duplicate-rule"],
  ["skills/orca-team-setup/SKILL.md", "If exactly one exists, show its current body and the proposed Orca Team section, then ask whether replacement is approved.", "Append the proposed section after the existing one", "agent-skills-existing-section-rule"],
  ["skills/orca-team-setup/SKILL.md", "Do not write any target-repo file until the owner explicitly approves replacement or chooses to stop for manual consolidation.", "Continue setup while asking about replacement", "agent-skills-write-gate"],
  ["skills/orca-team-setup/SKILL.md", "the Agent skills replacement decision, with the existing and proposed section bodies when `AGENTS.md` already has one", "the Agent skills replacement decision", "agent-skills-decision-draft"],
  ["skills/orca-team-setup/SKILL.md", "`AGENTS.md` contains exactly one `## Agent skills` section naming all four and the workflow JSON, with `.orca/docs/orca-setup.json` as the setup gate", "`AGENTS.md` contains an `## Agent skills` section naming all four and the workflow JSON", "agent-skills-uniqueness-verification"],
  ["skills/orca-team-workflow-dispatch/scripts/workflow.mjs", 'export const workflowPath = ".orca/docs/orca-workflow.json";', 'export const workflowPath = "docs/agents/orca-workflow.json";', "contract-layout-runtime"],
  ["skills/orca-team-setup/SKILL.md", "`.orca/docs/adr/` is the only Orca-managed ADR authority. Existing `docs/adr/` is a migration source, never a live second authority.", "`docs/adr/` remains the ADR authority", "adr-authority"],
  ["skills/orca-team-setup/SKILL.md", "If both directories contain files, stop before any write and ask the owner to consolidate them manually; setup must not merge or choose a winner.", "Merge both ADR directories automatically", "adr-layout-migration"],
  ["skills/orca-team-setup/SKILL.md", "any `.orca/docs/adr/` files are tracked and clean, `docs/adr/` is absent, and no skill file was edited to store target-repo state", "any `.orca/docs/adr/` files are optional and unchecked", "adr-layout-verification"],
  ["skills/orca-team-setup/orca-team.md", "ADRs: `.orca/docs/adr/NNNN-<slug>.md`; this is the only Orca-managed ADR authority.", "ADRs: `docs/adr/NNNN-<slug>.md`", "seed-adr-authority"],
  ["skills/orca-team-workflow-gate/scripts/gate.mjs", 'for (const path of [`.orca/${slug}/returns.md`, "GLOSSARY.md", ".orca/docs/adr"])', 'for (const path of [`.orca/${slug}/returns.md`, "GLOSSARY.md", "docs/adr"])', "gate-adr-authority"],
  ["skills/orca-team-workflow-gate/scripts/gate.mjs", /failures\.push\(checkFailure\("adr-layout", "legacy docs\/adr must be migrated to \.orca\/docs\/adr by setup", \{ path: "docs\/adr" \}\)\);/g, "", "gate-legacy-adr-rejection"],
  ["skills/orca-team-workflow-event/scripts/protocol.mjs", "export const protocolVersion = 5;", "export const protocolVersion = 4;", "handoff-setup-version"],
  ["skills/orca-team-domain/ADR-FORMAT.md", "ADRs live in `.orca/docs/adr/`", "ADRs live in `docs/adr/`", "domain-adr-authority"],
  ["skills/orca-team-domain/SKILL.md", "If no `.orca/docs/adr/` exists, create it when the first ADR is needed.", "If no `docs/adr/` exists, create it when the first ADR is needed.", "domain-adr-layout"],
  ["docs/orca/team-contract.md", "setup gate `complete` 只表示配置可读", "setup gate `complete` 表示可以直接实现", "contract-setup-contract-commit-gate"],
  ["docs/orca/team-contract.md", "外部系统接线必须在票图中归属", "外部系统接线可以延后决定", "contract-external-wiring-gate"],
  [guide, /$/, "\norca orchestration send --type handoff\n", "handoff-safe-transport"],
  [qa, "先执行 dispatch skill 的 `accept`", "直接消费正文", "handoff-entrypoint"],
  [event("design.requested"), '"request": "text"', '"briefPath": "artifact"', "handoff-field"],
  ["skills/orca-team-setup/setup-manifest.json", '"handoffProtocolVersion": 5', '"handoffProtocolVersion": 4', "handoff-setup-version"],
  ["skills/orca-team-implement/SKILL.md", "use `/orca-team-workflow-event`", "skip the event schema", "workflow-event-dependency"],
];

for (const [index, [path, before, afterText, property]] of cases.entries()) {
  test(`${index + 1}. ${property} rejects a regression in ${path}`, () => {
    const target = join(fixture, path);
    const original = readFileSync(target, "utf8");
    const mutated = original.replace(before, afterText);
    assert.notEqual(mutated, original, "fixture must change");
    try {
      writeFileSync(target, mutated);
      const result = spawnSync(process.execPath, ["scripts/check-formal.mjs"], {
        cwd: fixture,
        encoding: "utf8",
      });
      assert.equal(result.status, 1, result.stderr || result.stdout);
      assert.ok(result.stderr.includes(`FAIL ${property}:`), result.stderr);
    } finally {
      writeFileSync(target, original);
    }
  });
}
