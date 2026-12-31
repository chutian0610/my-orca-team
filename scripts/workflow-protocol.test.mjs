import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { loadCatalog, protocolVersion, validateMessage } from "../skills/orca-team-workflow-event/scripts/protocol.mjs";
import { acceptMessage, prepareMessage } from "../skills/orca-team-workflow-dispatch/scripts/handoff.mjs";

import { defaultWorkflow, loadWorkflow, workflowPath } from "../skills/orca-team-workflow-dispatch/scripts/workflow.mjs";

const catalog = loadCatalog();
const defaultConfig = JSON.parse(readFileSync(defaultWorkflow, "utf8"));
const dbRoot = mkdtempSync(join(tmpdir(), "orca-handoff-"));
after(() => rmSync(dbRoot, { recursive: true, force: true }));
const runner = fileURLToPath(new URL("../skills/orca-team-workflow-dispatch/scripts/handoff.mjs", import.meta.url));

test("dispatch CLI gives installation guidance when the event skill is missing", () => {
  const folder = join(dbRoot, "isolated", "orca-team-workflow-dispatch", "scripts");
  mkdirSync(folder, { recursive: true });
  const isolatedRunner = join(folder, "handoff.mjs");
  copyFileSync(runner, isolatedRunner);
  copyFileSync(new URL("../skills/orca-team-workflow-dispatch/scripts/workflow.mjs", import.meta.url), join(folder, "workflow.mjs"));
  const result = spawnSync(process.execPath, [isolatedRunner, "prepare", "guide", "lab", "unused.json"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /Install orca-team-workflow-event beside orca-team-workflow-dispatch/);
  assert.doesNotMatch(result.stderr, /ERR_MODULE_NOT_FOUND/);
});
function newRepo(key, version = protocolVersion) {
  const repo = join(dbRoot, key);
  mkdirSync(join(repo, ".orca/docs"), { recursive: true });
  writeFileSync(join(repo, ".orca/docs/orca-setup.json"), JSON.stringify({
    status: "complete", handoffProtocolVersion: version, workflowConfig: workflowPath, issueTracker: "local",
    issueTrackerConfig: {},
  }));
  copyFileSync(defaultWorkflow, join(repo, workflowPath));
  return repo;
}
const repo = newRepo("local workspace");

const spec = ".orca/example/spec/example.md";
const report = "/tmp/unit-repo/.git/orca-final-reports/example/review-42.md";
const ref = "refs/heads/integrations/example";
const commits = { baseSha: "a".repeat(40), headSha: "b".repeat(40) };
const br = { id: "wt-1", path: "/tmp/unit-worktree", branch: "refs/heads/ticket/01-example" };
const findings = { blocking: 0, "decision-required": 0, "non-blocking": 0 };
const approval = "Owner approved #approval-1";
const designBlocker = { question: "Which error is part of the public contract?", evidence: ["Spec §3 and acceptance criterion 2 prescribe different errors"] };
const resolution = "Acceptance criterion 2 now agrees with §3";
const revisionSha = "c".repeat(40);
const examples = {
  "design.requested": ["guide", "architect", { returnAttempts: 0 }],
  "research.requested": ["guide", "research", { returnAttempts: 0 }],
  "research.completed": ["research", "guide", { report: ".orca/example/research/test.md", summary: "Confirmed", needsOwnerDecision: false, returnAttempts: 0 }],
  "research.returned": ["architect", "guide", { question: "Which retry policy?", returnLedger: ".orca/example/returns.md", returnAttempts: 1 }],
  "implementation.requested": ["architect", "dispatch", { spec, ownerApproval: approval }],
  "ticket.assigned": ["dispatch", "dev", { spec, worktree: br, integrationRef: ref, reworkAttempts: 0 }],
  "ticket.spec-blocked": ["dev", "dispatch", { spec, worktree: br, integrationRef: ref, ...commits, reworkAttempts: 1, implementationEventId: "implementation-1", ...designBlocker }],
  "design.revision-requested": ["dispatch", "architect", { spec, itemId: "item-1", blockerEventId: "blocker-1", integrationRef: ref, baseSha: commits.baseSha, ...designBlocker }],
  "design.revision-completed": ["architect", "dispatch", { spec, itemId: "item-1", revisionRequestId: "revision-request-1", integrationRef: ref, baseSha: commits.baseSha, revisionSha, resolution, ownerApproval: approval }],
  "design.revision-deferred": ["architect", "dispatch", { itemId: "item-1", revisionRequestId: "revision-request-1", integrationRef: ref, baseSha: commits.baseSha, reason: "Requires owner to confirm new scope with guide" }],
  "ticket.resumed": ["dispatch", "dev", { spec, worktree: br, integrationRef: ref, baseSha: revisionSha, headSha: commits.headSha, reworkAttempts: 1, blockerEventId: "blocker-1", revisionEventId: "revision-1", resolution }],
  "ticket.review-requested": ["dev", "qa", { spec, worktree: br, integrationRef: ref, ...commits, reworkAttempts: 0, testSummary: "Tests passed" }],
  "ticket.rework-requested": ["qa", "dev", { spec, worktree: br, integrationRef: ref, reworkAttempts: 1, defects: ["Missing assertion"], source: "ticket-review" }],
  "ticket.review-passed": ["qa", "dispatch", { worktree: br, ...commits, standards: { ...findings }, spec: { ...findings }, testSummary: "Tests passed", decisions: [], reworkAttempts: 0 }],
  "ticket.circuit-broken": ["qa", "dispatch", { branch: br.branch, source: "ticket-review", reworkAttempts: 3, defects: ["Still failing"] }],
  "ticket.owner-rework-requested": ["dispatch", "qa", { spec, worktree: br, integrationRef: ref, reworkAttempts: 2, ownerApproval: approval, defects: ["Missing requirement"] }],
  "final-spec.requested": ["dispatch", "qa", { itemId: "item-1", reviewId: "review-42", ...commits, baseRef: "refs/heads/main", integrationRef: ref, spec }],
  "final-spec.completed": ["qa", "dispatch", { itemId: "item-1", reviewId: "review-42", ...commits, specPath: spec, report, standards: { ...findings }, spec: { ...findings }, decisions: [], testSummary: "Passed", crossTicketChecks: "Checked seams" }],
  "retro.requested": ["dispatch", "retro", { itemId: "item-1", spec, finalSpecReport: report, finalSpecSummary: "Standards and Spec passed", integrationRef: ref, ownerApproval: approval }],
};

function envelope(type) {
  const payload = structuredClone(examples[type][2]);
  if (type === "design.requested") payload.request = "Design feature";
  if (type === "research.requested") payload.question = "Clarify retries";
  if (type.startsWith("ticket.") || type.startsWith("design.revision-")) {
    payload.ticket = ".orca/example/issues/01.md";
  }
  if (["implementation.requested", "final-spec.requested", "final-spec.completed"].includes(type)) payload.ticketsDir = ".orca/example/issues";
  if (type === "retro.requested") payload.tickets = [".orca/example/issues/01.md"];
  const tracker = { mode: "local", intake: ".orca/intake/example.md" };
  return { protocolVersion, type, eventId: "event-42", correlationId: "feature-42", repo, slug: "example", originRoom: "lab", ack: "no-ack", tracker, payload };
}

function prepare(sender, room, body, stage) {
  const configStage = stage ?? defaultConfig.transitions.find((rule) => rule.event === body.type).from;
  const { revision } = loadWorkflow(body.repo, catalog);
  return prepareMessage(sender, room, configStage, revision, body);
}

test("the official manifest has all seven original bots and a reference for each route", () => {
  const manifest = JSON.parse(readFileSync(new URL("../bots/manifest.json", import.meta.url), "utf8"));
  const names = manifest.bots.map((bot) => bot.role).sort();
  assert.deepEqual(names, ["architect", "dev", "dispatch", "guide", "qa", "research", "retro"]);
  for (const bot of manifest.bots) {
    const soul = readFileSync(new URL(`../bots/${bot.role}/${bot.soul}`, import.meta.url), "utf8");
    assert.ok(soul.startsWith(`# ${bot.role}\n`) && soul.includes("orca-team-workflow-dispatch"));
  }
  assert.deepEqual([...catalog.keys()].sort(), Object.keys(examples).sort());
  const covered = new Set(Object.values(defaultConfig.stages).map(({ role }) => role));
  assert.ok([...catalog.values()].every((definition) => !Object.hasOwn(definition, "from") && !Object.hasOwn(definition, "to")));
  assert.deepEqual([...covered].sort(), names);
});

for (const [type, [from, to]] of Object.entries(examples)) {
  test(`${type} has one canonical local route`, () => {
    const body = envelope(type);
    const prepared = prepare(from, "lab", body);
    assert.equal(prepared.to, `bot:${to}`);
    assert.equal(prepared.subject, `${type}:event-42`);
    assert.deepEqual(acceptMessage(from, to, prepared.subject, "lab", "msg-123", prepared.body),
      { messageId: "msg-123", message: prepared.body, transition: prepared.transition });
    for (const key of Object.keys(catalog.get(type).required)) {
      const incomplete = structuredClone(body);
      delete incomplete.payload[key];
      assert.throws(() => validateMessage(incomplete, catalog), /missing payload/);
    }
  });
}

test("a spec blocker during implementation or QA rework returns to the same implementation handler", () => {
  for (const start of ["ticket.assigned", "ticket.rework-requested"]) {
    const events = [start, "ticket.spec-blocked", "design.revision-requested", "design.revision-completed", "ticket.resumed", "ticket.review-requested"];
    const bodies = events.map((type) => envelope(type));
    const [, blocker, request, completion, resume, review] = bodies;
    bodies.forEach((body, index) => { body.eventId = `revision-step-${index}`; });
    blocker.payload.implementationEventId = bodies[0].eventId;
    request.payload.blockerEventId = resume.payload.blockerEventId = blocker.eventId;
    completion.payload.revisionRequestId = request.eventId;
    resume.payload.revisionEventId = completion.eventId;
    blocker.payload.reworkAttempts = resume.payload.reworkAttempts = review.payload.reworkAttempts = bodies[0].payload.reworkAttempts;
    review.payload.baseSha = resume.payload.baseSha;

    const { revision } = loadWorkflow(bodies[0].repo, catalog);
    let stage = defaultConfig.transitions.find(({ event }) => event === start).from;
    const reached = [];
    for (const body of bodies) {
      const [sender, recipient] = examples[body.type];
      const prepared = prepareMessage(sender, "lab", stage, revision, body);
      const accepted = acceptMessage(sender, recipient, prepared.subject, "lab", "msg-123", prepared.body);
      reached.push(accepted.transition.handler);
      stage = accepted.transition.stage;
    }
    assert.deepEqual(reached, ["implementation", "spec-blocked", "design-revision", "design-resolved", "implementation", "ticket-review"]);
    assert.throws(() => prepareMessage("dispatch", "lab", "spec-blocked", revision, resume), /no workflow transition/);
    assert.throws(() => prepareMessage("dev", "lab", "implementation", revision, request), /no workflow transition/);
  }
});

test("owner-approved circuit recovery reaches dev at count three and returns to ordinary QA", () => {
  const reopened = envelope("ticket.owner-rework-requested");
  Object.assign(reopened.payload, { reworkAttempts: 3, reopenCommit: revisionSha, approvalRef: "orca-msg-42" });
  const request = prepare("dispatch", "lab", reopened, "ticket-blocked");
  assert.equal(request.transition.handler, "ticket-review");
  const qa = acceptMessage("dispatch", "qa", request.subject, "lab", "msg-reopen", request.body);

  const rework = envelope("ticket.rework-requested");
  Object.assign(rework.payload, { reworkAttempts: 3, reopenCommit: revisionSha, source: "owner-review" });
  const sent = prepare("qa", "lab", rework, qa.transition.stage);
  const dev = acceptMessage("qa", "dev", sent.subject, "lab", "msg-rework", sent.body);
  assert.equal(dev.transition.handler, "implementation");
  assert.equal(dev.message.payload.reworkAttempts, 3);
  assert.equal(dev.message.payload.reopenCommit, reopened.payload.reopenCommit);

  const review = envelope("ticket.review-requested");
  Object.assign(review.payload, { reworkAttempts: 3, baseSha: dev.message.payload.reopenCommit });
  assert.equal(prepare("dev", "lab", review, dev.transition.stage).transition.handler, "ticket-review");
  assert.equal(prepare("qa", "lab", envelope("ticket.circuit-broken"), "ticket-review").transition.handler, "ticket-blocked");
  assert.equal(prepare("qa", "lab", envelope("ticket.review-passed"), "ticket-review").transition.handler, "frontier");

  delete reopened.payload.approvalRef;
  assert.throws(() => validateMessage(reopened), /reopenCommit together with approvalRef/);
  rework.payload.source = "ticket-review";
  assert.throws(() => validateMessage(rework), /requires an owner-review rework/);
});

test("existing workflow revisions without the optional spec revision routes still accept normal handoffs", () => {
  const repo = newRepo("workflow without revision loop");
  const legacy = structuredClone(defaultConfig);
  const revisionStages = ["spec-blocked", "design-revision", "design-resolved", "design-deferred"];
  for (const stage of revisionStages) delete legacy.stages[stage];
  legacy.transitions = legacy.transitions.filter(({ from, event }) => !revisionStages.includes(from) && event !== "ticket.spec-blocked");
  writeFileSync(join(repo, workflowPath), JSON.stringify(legacy));

  assert.equal(prepare("dispatch", "lab", { ...envelope("ticket.assigned"), repo }).to, "bot:dev");
  assert.equal(prepare("dev", "lab", { ...envelope("ticket.review-requested"), repo }).to, "bot:qa");
  assert.throws(() => prepare("dev", "lab", { ...envelope("ticket.spec-blocked"), repo }), /no workflow transition/);
});

test("partially configured spec revision routes are refused during workflow inspection", () => {
  const repo = newRepo("partial revision loop");
  const revisionEvents = ["ticket.spec-blocked", "design.revision-requested", "design.revision-completed", "design.revision-deferred", "ticket.resumed"];
  const requiredRoutes = defaultConfig.transitions.filter(({ event }) => revisionEvents.includes(event) || event === "ticket.review-requested");
  for (const removed of requiredRoutes) {
    const config = { ...defaultConfig, transitions: defaultConfig.transitions.filter((rule) => rule !== removed) };
    writeFileSync(join(repo, workflowPath), JSON.stringify(config));
    assert.throws(() => loadWorkflow(repo, catalog), /spec revision/, `${removed.from} + ${removed.event}`);
  }
  const otherStage = structuredClone(defaultConfig);
  otherStage.stages["other-implementation"] = { role: "dev", handler: "implementation" };
  otherStage.transitions.find(({ event }) => event === "ticket.resumed").branches[0].to = "other-implementation";
  writeFileSync(join(repo, workflowPath), JSON.stringify(otherStage));
  assert.throws(() => loadWorkflow(repo, catalog), /must resume its originating implementation stage/);

  const otherDesign = structuredClone(defaultConfig);
  otherDesign.stages["other-design"] = { role: "architect", handler: "design-revision" };
  const retry = otherDesign.transitions.find(({ from, event }) => from === "design-deferred" && event === "design.revision-requested");
  retry.branches[0].to = "other-design";
  writeFileSync(join(repo, workflowPath), JSON.stringify(otherDesign));
  assert.throws(() => loadWorkflow(repo, catalog), /must retry its originating design stage/);

  const conditional = structuredClone(defaultConfig);
  conditional.transitions.find(({ event }) => event === "ticket.resumed").branches[0].when = [
    { field: "payload.reworkAttempts", op: "eq", value: 0 },
  ];
  writeFileSync(join(repo, workflowPath), JSON.stringify(conditional));
  assert.throws(() => loadWorkflow(repo, catalog), /requires a default route/);
});

test("a deferred revision returns to dispatch for re-evaluation, with no direct route to resume", () => {
  const body = envelope("design.revision-deferred");
  const prepared = prepare("architect", "lab", body);
  const { stage, revision } = acceptMessage("architect", "dispatch", prepared.subject, "lab", "msg-guide", prepared.body).transition;
  assert.equal(stage, "design-deferred");
  const retry = envelope("design.revision-requested");
  assert.equal(prepareMessage("dispatch", "lab", stage, revision, retry).transition.handler, "design-revision");
  const resume = envelope("ticket.resumed");
  assert.throws(() => prepareMessage("dispatch", "lab", stage, revision, resume), /no workflow transition/);
});

test("workflow inspection rejects overlapping revision branches while allowing disjoint guards", () => {
  const repo = newRepo("overlapping revision conditions");
  const config = structuredClone(defaultConfig);
  const resume = config.transitions.find(({ event }) => event === "ticket.resumed");
  resume.branches.unshift(
    { to: "implementation", when: [{ field: "payload.reworkAttempts", op: "gt", value: 0 }] },
    { to: "implementation", when: [{ field: "payload.reworkAttempts", op: "eq", value: 1 }] },
  );
  writeFileSync(join(repo, workflowPath), JSON.stringify(config));
  assert.throws(() => loadWorkflow(repo, catalog), /overlapping branches for design-resolved \+ ticket.resumed/);

  resume.branches[1].when[0].value = 0;
  writeFileSync(join(repo, workflowPath), JSON.stringify(config));
  assert.equal(prepare("dispatch", "lab", { ...envelope("ticket.resumed"), repo }).to, "bot:dev");
});

test("a local spec revision cannot carry a ticket contract comment ID", () => {
  for (const type of ["design.revision-completed", "ticket.resumed"]) {
    const body = envelope(type);
    body.payload.ticketContract = "IC_example";
    assert.throws(() => validateMessage(body, catalog), /unexpected payload.ticketContract/);
  }
});

test("rejects aliases, incompatible versions, extra fields and unauthorized routes", () => {
  const body = envelope("ticket.assigned");
  const { subject, body: bound } = prepare("dispatch", "lab", body);
  assert.throws(() => prepare("dispatch-v2", "lab", body), /requires sender/);
  assert.throws(() => acceptMessage("dispatch", "qa", subject, "lab", "msg-123", bound), /different receiver/);
  assert.throws(() => acceptMessage("dispatch", "dev", "old-subject", "lab", "msg-123", bound), /Orca subject/);
  assert.throws(() => acceptMessage("dispatch", "dev", subject, "wrong-room", "msg-123", bound), /origin room/);
  assert.throws(() => validateMessage({ ...body, from: "dispatch" }), /message requires exactly/);
  assert.throws(() => validateMessage({ ...body, type: "实现票" }), /unknown message type/);
  assert.throws(() => validateMessage({ ...body, protocolVersion: 1 }), /unsupported protocol version/);
});

test("local tracker fields, tickets and payloads cannot be mixed", () => {
  const local = envelope("ticket.assigned");
  assert.throws(() => validateMessage({ ...local, tracker: { ...local.tracker, repository: "example/project" } }), /invalid local tracker/);
  assert.throws(() => validateMessage({ ...local, tracker: { ...local.tracker, intake: 1 } }), /invalid local tracker/);
  assert.throws(() => validateMessage({ ...local, payload: { ...local.payload, ticket: 1 } }), /invalid payload.ticket/);
  assert.throws(() => validateMessage({ ...local, payload: { ...local.payload, ticket: "../outside.md" } }), /invalid payload.ticket/);
});

test("QA result rules enforce severity and decision evidence", () => {
  const pass = envelope("ticket.review-passed");
  pass.payload.standards.blocking = 1;
  assert.throws(() => validateMessage(pass), /contains blocking/);
  const completed = envelope("final-spec.completed");
  completed.payload.spec["decision-required"] = 1;
  assert.throws(() => validateMessage(completed), /one decision record/);
  completed.payload.decisions.push({ question: "Call owner?", tickets: ["../outside.md"] });
  assert.throws(() => validateMessage(completed), /invalid payload.decisions/);
  completed.payload.decisions[0].tickets = [".orca/example/issues/01.md"];
  assert.equal(validateMessage(completed).type, "final-spec.completed");
});

test("catalog CLI exposes the same per-type definitions used in validation", () => {
  const path = fileURLToPath(new URL("../skills/orca-team-workflow-event/scripts/message.mjs", import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath, [path, "catalog"], { encoding: "utf8" }));
  assert.deepEqual(result, [...catalog.values()]);
});

test("setup binding blocks legacy gates and mismatched tracker modes", () => {
  const body = envelope("ticket.assigned");
  assert.throws(() => prepare("dispatch", "lab", { ...body, repo: newRepo("old gate", 0) }),
    /requires the structured handoff upgrade/);
  const githubRepo = newRepo("github workspace");
  writeFileSync(join(githubRepo, ".orca/docs/orca-setup.json"), JSON.stringify({
    status: "complete", handoffProtocolVersion: protocolVersion, workflowConfig: workflowPath, issueTracker: "github",
    issueTrackerConfig: { repository: "example/project" },
  }));
  assert.throws(() => prepare("dispatch", "lab", { ...body, repo: githubRepo }), /tracker mode differs/);
});

test("terminal state branches retain full evidence and three allowed rework deliveries", () => {
  const terminal = envelope("final-spec.completed");
  terminal.payload.standards.blocking = 1;
  assert.throws(() => validateMessage(terminal), /require a defect list/);
  terminal.payload.defects = ["Missing approved behavior"];
  assert.equal(validateMessage(terminal).type, terminal.type);
  const retry = envelope("ticket.rework-requested");
  retry.payload.reworkAttempts = 3;
  assert.equal(validateMessage(retry).type, retry.type);
  retry.payload.reworkAttempts = 4;
  assert.throws(() => validateMessage(retry), /invalid payload.reworkAttempts/);
});

test("repository configuration selects phases, conditions and actual receivers", () => {
  const repo = newRepo("configured routing");
  const workflow = structuredClone(defaultConfig);
  workflow.stages["architecture-after-research"] = { role: "architect", handler: "design" };
  const research = workflow.transitions.find((rule) => rule.event === "research.completed");
  research.branches[1] = { to: "architecture-after-research", when: [
    { field: "payload.needsOwnerDecision", op: "eq", value: false },
    { field: "payload.returnAttempts", op: "eq", value: 0 },
  ] };
  research.branches.push({ to: "research-followup" });
  const completeImplementation = workflow.transitions.find((rule) => rule.event === "implementation.requested");
  workflow.transitions.push({ ...completeImplementation, from: "architecture-after-research" });
  writeFileSync(join(repo, workflowPath), JSON.stringify(workflow));

  const result = { ...envelope("research.completed"), repo };
  const prepared = prepare("research", "lab", result);
  assert.equal(prepared.to, "bot:architect");
  const accepted = acceptMessage("research", "architect", prepared.subject, "lab", "msg-workflow", prepared.body);
  assert.equal(accepted.transition.stage, "architecture-after-research");
  assert.equal(accepted.transition.handler, "design");
  const implementation = { ...envelope("implementation.requested"), repo };
  assert.equal(prepareMessage("architect", "lab", accepted.transition.stage, accepted.transition.revision, implementation).to,
    "bot:dispatch");

  result.payload.returnAttempts = 1;
  result.payload.returnLedger = ".orca/example/returns.md";
  assert.equal(prepare("research", "lab", result).transition.handler, "research-followup");
  result.payload.needsOwnerDecision = true;
  result.payload.decisionReason = "Need a choice";
  assert.equal(prepare("research", "lab", result).transition.handler, "research-decision");
  assert.throws(() => prepare("research", "lab", result, "intake"), /requires sender guide/);

  const incompatible = workflow.transitions.find((rule) => rule.event === "ticket.assigned");
  incompatible.branches[0].to = "owner-review";
  writeFileSync(join(repo, workflowPath), JSON.stringify(workflow));
  assert.throws(() => loadWorkflow(repo, catalog), /cannot receive ticket.assigned/);
});

test("unsafe final-review branches cannot bypass blocking or a pending owner decision", () => {
  const repo = newRepo("final review gate");
  const body = { ...envelope("final-spec.completed"), repo };
  body.payload.standards["decision-required"] = 1;
  body.payload.decisions.push({ question: "Call owner?", tickets: [".orca/example/issues/01.md"] });
  assert.equal(prepare("qa", "lab", body).transition.handler, "final-decision");
  body.payload.spec.blocking = 1;
  body.payload.defects = ["Missing approved behavior"];
  assert.equal(prepare("qa", "lab", body).transition.handler, "final-blocked");

  const workflow = structuredClone(defaultConfig);
  const review = workflow.transitions.find((rule) => rule.event === "final-spec.completed");
  review.branches = [{ to: "owner-review" }];
  writeFileSync(join(repo, workflowPath), JSON.stringify(workflow));
  assert.throws(() => prepare("qa", "lab", body), /requires the final-blocked handler/);
  body.payload.spec.blocking = 0;
  delete body.payload.defects;
  assert.throws(() => prepare("qa", "lab", body), /requires the final-decision handler/);
});

test("final-review outcomes can request a new review with the same workflow revision", () => {
  const repo = newRepo("restart final review");
  const { revision } = loadWorkflow(repo, catalog);
  for (const stage of ["owner-review", "final-decision", "final-blocked"]) {
    const completed = { ...envelope("final-spec.completed"), repo };
    if (stage === "final-decision") {
      completed.payload.standards["decision-required"] = 1;
      completed.payload.decisions.push({ question: "Confirm rollout?", tickets: [".orca/example/issues/01.md"] });
    }
    if (stage === "final-blocked") {
      completed.payload.spec.blocking = 1;
      completed.payload.defects = ["Missing approved behavior"];
    }
    const outcome = prepareMessage("qa", "lab", "final-review", revision, completed);
    assert.equal(outcome.transition.stage, stage);
    const request = { ...envelope("final-spec.requested"), repo, eventId: `retry-${stage}` };
    request.payload.reviewId = `review-${stage}`;
    const pending = prepareMessage("dispatch", "lab", outcome.transition.stage, revision, request);
    const accepted = acceptMessage("dispatch", "qa", pending.subject, "lab", "msg-retry", pending.body);
    assert.equal(accepted.transition.stage, "final-review");
    assert.equal(accepted.transition.revision, revision);
    assert.equal(accepted.message.payload.reviewId, request.payload.reviewId);
  }
});

test("an installed workflow can repeat its last configured final-review route without changing revision", () => {
  const repo = newRepo("installed final review");
  const workflow = structuredClone(defaultConfig);
  workflow.transitions = workflow.transitions.filter(({ from, event }) =>
    event !== "final-spec.requested" || ["frontier", "ticket-decision"].includes(from));
  writeFileSync(join(repo, workflowPath), JSON.stringify(workflow));
  const { revision } = loadWorkflow(repo, catalog);
  const request = { ...envelope("final-spec.requested"), repo };
  const previous = prepareMessage("dispatch", "lab", "ticket-decision", revision, request);
  const evidence = acceptMessage("dispatch", "qa", previous.subject, "lab", "msg-previous", previous.body);
  const retry = { ...request, eventId: "new-event", payload: { ...request.payload, reviewId: "new-review" } };
  const prepared = prepareMessage("dispatch", "lab", evidence.message.workflow.stage, evidence.transition.revision, retry);
  assert.equal(prepared.transition.stage, "final-review");
  assert.notEqual(prepared.subject, previous.subject);
  assert.equal(prepared.transition.revision, revision);
});

test("delivery refuses drift, missing configuration and overlapping conditions", () => {
  const repo = newRepo("workflow drift");
  const message = { ...envelope("design.requested"), repo };
  const revision = loadWorkflow(repo, catalog).revision;
  const prepared = prepare("guide", "lab", message);
  assert.throws(() => acceptMessage("guide", "architect", prepared.subject, "lab", "msg-workflow", message),
    /prepare a handoff bound to the workflow/);
  const workflow = structuredClone(defaultConfig);
  const design = workflow.transitions.find((rule) => rule.event === "design.requested");
  const when = [{ field: "payload.returnAttempts", op: "eq", value: 0 }];
  design.branches.push({ to: "design", when }, { to: "design", when });
  writeFileSync(join(repo, workflowPath), JSON.stringify(workflow));
  assert.throws(() => acceptMessage("guide", "architect", prepared.subject, "lab", "msg-workflow", prepared.body),
    /drifted from the recorded revision/);
  assert.throws(() => prepare("guide", "lab", message), /ambiguous branches/);
  rmSync(join(repo, workflowPath));
  assert.throws(() => prepareMessage("guide", "lab", "intake", revision, message), /Run \/orca-team-setup/);
});

test("actual send entrypoint passes validated JSON by private file and cleans it up", () => {
  const body = envelope("design.requested");
  body.payload.request = "Quotes ' and \\` and $(echo never-run)\nSecond line";
  const path = join(dbRoot, "request file.json");
  const cli = join(dbRoot, "fake-orca");
  const installedRunner = join(dbRoot, "installed-handoff.mjs");
  symlinkSync(runner, installedRunner);
  const workflow = JSON.parse(execFileSync(process.execPath, [runner, "inspect-workflow", body.repo], { encoding: "utf8" }));
  writeFileSync(path, JSON.stringify(body));
  const { body: bound } = JSON.parse(execFileSync(process.execPath,
    [runner, "prepare", "guide", "lab", workflow.config.entry, workflow.revision, path], { encoding: "utf8" }));
  writeFileSync(path, JSON.stringify(bound));
  const marker = join(dbRoot, "body-path");
  writeFileSync(cli, `#!${process.execPath}\nconst fs = require("node:fs");\nconst index = process.argv.indexOf("--body-file");\nconst bodyPath = process.argv[index + 1];\nconst stat = fs.statSync(bodyPath);\nif ((stat.mode & 0o077) !== 0) process.exit(2);\nfs.writeFileSync(${JSON.stringify(marker)}, bodyPath);\nconsole.log(JSON.stringify({ok:true,args:process.argv.slice(2),body:JSON.parse(fs.readFileSync(bodyPath,"utf8"))}));\n`, { mode: 0o700 });
  const args = ["send", "guide", "lab", "chat-001", path];
  const env = { ...process.env, ORCA_CLI_COMMAND: cli };
  const receipt = JSON.parse(execFileSync(process.execPath, [installedRunner, ...args], { encoding: "utf8", env }));
  assert.deepEqual(receipt.body, bound);
  const deliveredBodyPath = readFileSync(marker, "utf8");
  assert.equal(existsSync(deliveredBodyPath), false);
  assert.deepEqual(receipt.args, [
    "orchestration", "send", "--to", "bot:architect", "--type", "handoff", "--chat", "chat-001",
    "--subject", "design.requested:event-42", "--body-file", deliveredBodyPath, "--json",
  ]);
  const invalid = spawnSync(process.execPath, [runner, "send", "dev", ...args.slice(2)], { encoding: "utf8", env });
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, "");
  assert.match(invalid.stderr, /requires sender guide/);
});
