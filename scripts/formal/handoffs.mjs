import { readFileSync } from "node:fs";
import { loadCatalog } from "../../skills/orca-team-workflow-event/scripts/protocol.mjs";
import { defaultWorkflow, validateWorkflow } from "../../skills/orca-team-workflow-dispatch/scripts/workflow.mjs";

// Independent minimum evidence and role matrix for the production protocol.
const review = ["baseSha", "headSha", "standards", "spec", "testSummary", "decisions"];
const implementation = ["ticket", "worktree", "integrationRef", "reworkAttempts"];
const events = [
  ["design.requested", "guide", "architect", ["returnAttempts"], ["request"]],
  ["research.requested", "guide", "research", ["returnAttempts"], ["question"]],
  ["research.completed", "research", "guide", ["report", "summary", "needsOwnerDecision", "returnAttempts"]],
  ["research.returned", "architect", "guide", ["question", "returnLedger", "returnAttempts"]],
  ["implementation.requested", "architect", "dispatch", ["spec", "ownerApproval"], ["ticketsDir"]],
  ["ticket.assigned", "dispatch", "dev", implementation],
  ["ticket.spec-blocked", "dev", "dispatch", [...implementation, "baseSha", "headSha", "implementationEventId", "question", "evidence"]],
  ["design.revision-requested", "dispatch", "architect", ["itemId", "blockerEventId", "ticket", "integrationRef", "baseSha", "question", "evidence"]],
  ["design.revision-completed", "architect", "dispatch", ["itemId", "revisionRequestId", "ticket", "integrationRef", "baseSha", "revisionSha", "spec", "resolution", "ownerApproval"]],
  ["design.revision-deferred", "architect", "dispatch", ["itemId", "revisionRequestId", "ticket", "integrationRef", "baseSha", "reason"]],
  ["ticket.resumed", "dispatch", "dev", [...implementation, "baseSha", "headSha", "blockerEventId", "revisionEventId", "spec", "resolution"]],
  ["ticket.review-requested", "dev", "qa", [...implementation, "baseSha", "headSha", "testSummary"]],
  ["ticket.rework-requested", "qa", "dev", [...implementation, "defects", "source"]],
  ["ticket.review-passed", "qa", "dispatch", ["ticket", "worktree", "reworkAttempts", ...review]],
  ["ticket.circuit-broken", "qa", "dispatch", ["ticket", "branch", "source", "reworkAttempts", "defects"]],
  ["ticket.owner-rework-requested", "dispatch", "qa", [...implementation, "ownerApproval", "defects"]],
  ["final-spec.requested", "dispatch", "qa", ["itemId", "reviewId", "baseSha", "headSha", "baseRef", "integrationRef", "spec"], ["ticketsDir"]],
  ["final-spec.completed", "qa", "dispatch", ["itemId", "reviewId", ...review, "specPath", "report", "crossTicketChecks"], ["ticketsDir"]],
  ["retro.requested", "dispatch", "retro", ["itemId", "tickets", "spec", "finalSpecReport", "finalSpecSummary", "integrationRef", "ownerApproval"]],
];

export function verifyHandoffs(souls, check) {
  let catalog;
  let workflow;
  try {
    catalog = loadCatalog();
    workflow = validateWorkflow(JSON.parse(readFileSync(defaultWorkflow, "utf8")), catalog);
  } catch (error) {
    check(false, "handoff-matrix", error.message);
    return { edgeCount: 0, variantCount: 0 };
  }
  const declared = new Map();
  for (const [role, soul] of souls) {
    check(!/orca orchestration (?:send|reply\s+--id)\b/.test(soul), "handoff-safe-transport", `${role} bypassed the shared runner`);
    check(soul.includes("/orca-team-workflow-event") && soul.includes("/orca-team-workflow-dispatch") &&
      soul.includes("先执行 dispatch skill 的 `accept`") && soul.includes("dispatch skill 的 `send`"),
    "handoff-entrypoint", role);
    for (const [, type] of soul.matchAll(/^ +发送 `([^\x60]+)`。$/gm)) {
      check(!declared.has(type), "handoff-matrix", `duplicate sender for ${type}`);
      declared.set(type, role);
    }
  }
  for (const [type, from, to, required, local = []] of events) {
    const def = catalog.get(type);
    const routes = workflow.transitions.filter((rule) => rule.event === type);
    if (!check(def && routes.length > 0 && routes.every((rule) => workflow.stages[rule.from].role === from &&
      rule.branches.every((branch) => workflow.stages[branch.to].role === to)),
    "handoff-matrix", `invalid default route for ${type}`)) continue;
    check(declared.get(type) === from, "handoff-matrix", `missing sender entrypoint for ${type}`);
    check(souls.get(to).includes(`${type}`), "handoff-matrix", `missing receiver entrypoint for ${type}`);
    for (const field of required) {
      check(Object.hasOwn(def.required, field), "handoff-field", `${type} requires ${field}`);
    }
    for (const field of local) {
      check(Object.hasOwn(def.localRequired ?? {}, field) || Object.hasOwn(def.localOrOptional ?? {}, field),
        "handoff-field", `${type} requires local ${field}`);
    }
    if (type === "final-spec.completed" || type === "ticket.review-passed") {
      check(def.required.standards === "findings" && def.required.spec === "findings" &&
        def.required.decisions === "decisions", "qa-review-handoff-summary", type);
    }
    declared.delete(type);
    catalog.delete(type);
  }
  check(declared.size === 0 && catalog.size === 0, "handoff-matrix", "unexpected senders or event definitions");
  return {
    edgeCount: new Set(events.map(([, from, to]) => `${from}:${to}`)).size,
    variantCount: events.length * 2,
  };
}
