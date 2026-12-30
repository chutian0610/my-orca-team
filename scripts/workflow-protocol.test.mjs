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
function newRepo(key, mode, version = protocolVersion) {
  const repo = join(dbRoot, key);
  mkdirSync(join(repo, ".orca/docs"), { recursive: true });
  writeFileSync(join(repo, ".orca/docs/orca-setup.json"), JSON.stringify({
    status: "complete", handoffProtocolVersion: version, workflowConfig: workflowPath, issueTracker: mode,
    issueTrackerConfig: mode === "github" ? { repository: "example/project" } : {},
  }));
  copyFileSync(defaultWorkflow, join(repo, workflowPath));
  return repo;
}
const repos = { local: newRepo("local workspace", "local"), github: newRepo("github workspace", "github") };

const spec = ".orca/example/spec/example.md";
const report = ".orca/example/pilot-001-final-spec.md";
const ref = "refs/heads/integrations/example";
const commits = { baseSha: "a".repeat(40), headSha: "b".repeat(40) };
const br = { id: "wt-1", path: "/tmp/unit-worktree", branch: "refs/heads/ticket/01-example" };
const findings = { blocking: 0, "decision-required": 0, "non-blocking": 0 };
const approval = "Owner approved #approval-1";
const examples = {
  "design.requested": ["guide", "architect", { returnAttempts: 0 }],
  "research.requested": ["guide", "research", { returnAttempts: 0 }],
  "research.completed": ["research", "guide", { report: ".orca/example/research/test.md", summary: "Confirmed", needsOwnerDecision: false, returnAttempts: 0 }],
  "research.returned": ["architect", "guide", { question: "Which retry policy?", returnLedger: ".orca/example/returns.md", returnAttempts: 1 }],
  "implementation.requested": ["architect", "dispatch", { spec, ownerApproval: approval }],
  "ticket.assigned": ["dispatch", "dev", { spec, worktree: br, integrationRef: ref, reworkAttempts: 0 }],
  "ticket.review-requested": ["dev", "qa", { spec, worktree: br, integrationRef: ref, ...commits, reworkAttempts: 0, testSummary: "Tests passed" }],
  "ticket.rework-requested": ["qa", "dev", { spec, worktree: br, integrationRef: ref, reworkAttempts: 1, defects: ["Missing assertion"], source: "ticket-review" }],
  "ticket.review-passed": ["qa", "dispatch", { worktree: br, ...commits, standards: { ...findings }, spec: { ...findings }, testSummary: "Tests passed", decisions: [], reworkAttempts: 0 }],
  "ticket.circuit-broken": ["qa", "dispatch", { branch: br.branch, source: "ticket-review", reworkAttempts: 3, defects: ["Still failing"] }],
  "ticket.owner-rework-requested": ["dispatch", "qa", { spec, worktree: br, integrationRef: ref, reworkAttempts: 2, ownerApproval: approval, defects: ["Missing requirement"] }],
  "final-spec.requested": ["dispatch", "qa", { itemId: "item-1", reviewId: "review-42", ...commits, baseRef: "refs/heads/main", integrationRef: ref, spec }],
  "final-spec.completed": ["qa", "dispatch", { itemId: "item-1", reviewId: "review-42", ...commits, specPath: spec, report, standards: { ...findings }, spec: { ...findings }, decisions: [], testSummary: "Passed", crossTicketChecks: "Checked seams" }],
  "retro.requested": ["dispatch", "retro", { itemId: "item-1", spec, finalSpecReport: report, finalSpecSummary: "Standards and Spec passed", integrationRef: ref, ownerApproval: approval }],
};

function envelope(type, mode = "local") {
  const payload = structuredClone(examples[type][2]);
  if (type === "design.requested" && mode === "local") payload.request = "Design feature";
  if (type === "research.requested" && mode === "local") payload.question = "Clarify retries";
  if (type.startsWith("ticket.")) payload.ticket = mode === "local" ? ".orca/example/issues/01.md" : 101;
  if (["implementation.requested", "final-spec.requested", "final-spec.completed"].includes(type) && mode === "local") payload.ticketsDir = ".orca/example/issues";
  if (type === "retro.requested") payload.tickets = [mode === "local" ? ".orca/example/issues/01.md" : 101];
  const tracker = mode === "local" ? { mode, intake: ".orca/intake/example.md" } :
    { mode, repository: "example/project", intake: 100 };
  return { protocolVersion, type, eventId: "event-42", correlationId: "feature-42", repo: repos[mode], slug: "example", originRoom: "lab", ack: "no-ack", tracker, payload };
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
  test(`${type} has one canonical route and validates both tracker payloads`, () => {
    for (const mode of ["local", "github"]) {
      const body = envelope(type, mode);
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
    }
  });
}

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

test("local and GitHub tracker fields, tickets and payloads cannot be mixed", () => {
  const local = envelope("ticket.assigned");
  assert.throws(() => validateMessage({ ...local, tracker: { ...local.tracker, repository: "example/project" } }), /invalid local tracker/);
  assert.throws(() => validateMessage({ ...local, payload: { ...local.payload, ticket: 1 } }), /invalid payload.ticket/);
  const github = envelope("ticket.assigned", "github");
  assert.throws(() => validateMessage({ ...github, payload: { ...github.payload, ticket: "../outside.md" } }), /invalid payload.ticket/);
  const graph = envelope("implementation.requested", "github");
  assert.throws(() => validateMessage({ ...graph, payload: { ...graph.payload, ticketsDir: ".orca/example/issues" } }), /unexpected payload.ticketsDir/);
});

test("QA result rules enforce severity and decision evidence", () => {
  const pass = envelope("ticket.review-passed");
  pass.payload.standards.blocking = 1;
  assert.throws(() => validateMessage(pass), /contains blocking/);
  const completed = envelope("final-spec.completed", "github");
  completed.payload.spec["decision-required"] = 1;
  assert.throws(() => validateMessage(completed), /one decision record/);
  completed.payload.decisions.push({ question: "Call owner?", tickets: [".orca/example/issues/01.md"] });
  assert.throws(() => validateMessage(completed), /invalid payload.decisions/);
  completed.payload.decisions[0].tickets = [101];
  assert.equal(validateMessage(completed).type, "final-spec.completed");
});

test("catalog CLI exposes the same per-type definitions used in validation", () => {
  const path = fileURLToPath(new URL("../skills/orca-team-workflow-event/scripts/message.mjs", import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath, [path, "catalog"], { encoding: "utf8" }));
  assert.deepEqual(result, [...catalog.values()]);
});

test("setup binding blocks legacy gates, mismatched tracker mode and foreign GitHub repos", () => {
  const body = envelope("ticket.assigned");
  assert.throws(() => prepare("dispatch", "lab", { ...body, repo: newRepo("old gate", "local", 0) }),
    /requires the structured handoff upgrade/);
  assert.throws(() => prepare("dispatch", "lab", { ...body, repo: repos.github }), /differs from target setup/);
  const github = envelope("ticket.assigned", "github");
  github.tracker.repository = "someone/else";
  assert.throws(() => prepare("dispatch", "lab", github), /GitHub repository differs/);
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
  const repo = newRepo("configured routing", "local");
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
  const repo = newRepo("final review gate", "local");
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

test("delivery refuses drift, missing configuration and overlapping conditions", () => {
  const repo = newRepo("workflow drift", "local");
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
