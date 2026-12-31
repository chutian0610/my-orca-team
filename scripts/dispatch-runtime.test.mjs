import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const root = mkdtempSync(join(tmpdir(), "orca-dispatch-runtime-"));
after(async () => {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      rmSync(root, { recursive: true, force: true });
      return;
    } catch (error) {
      if (error.code !== "ENOTEMPTY") throw error;
      await delay(20);
    }
  }
  rmSync(root, { recursive: true, force: true });
});

const ticketsRunner = new URL("../skills/orca-team-workflow-dispatch/scripts/tickets.mjs", import.meta.url).pathname;
const deliveryRunner = new URL("../skills/orca-team-workflow-dispatch/scripts/delivery-state.mjs", import.meta.url).pathname;
const worktreeRunner = new URL("../skills/orca-team-workflow-dispatch/scripts/worktree.mjs", import.meta.url).pathname;
const integrationRunner = new URL("../skills/orca-team-workflow-dispatch/scripts/integration.mjs", import.meta.url).pathname;
const ticketStateRunner = new URL("../skills/orca-team-workflow-dispatch/scripts/ticket-state.mjs", import.meta.url).pathname;

function run(file, args, env = {}) {
  const result = spawnSync(process.execPath, [file, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  const output = result.stdout.trim() || result.stderr.trim();
  let value;
  try {
    value = JSON.parse(output);
  } catch {
    value = { raw: output };
  }
  return { status: result.status, output: value };
}

function git(repo, args) {
  return spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
}

function commitAll(repo, message) {
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", message]);
}

function newRepo(key) {
  const repo = join(root, key);
  mkdirSync(join(repo, ".orca/example/issues"), { recursive: true });
  mkdirSync(join(repo, ".orca/docs"), { recursive: true });
  git(repo, ["init", "--initial-branch", "integrations/example"]);
  git(repo, ["config", "user.name", "Dispatch Runtime Test"]);
  git(repo, ["config", "user.email", "dispatch-runtime@example.test"]);
  writeFileSync(join(repo, ".orca/docs/orca-setup.json"), JSON.stringify({
    status: "complete",
    handoffProtocolVersion: 5,
    issueTracker: "local",
  }));
  const tickets = {
    base: { status: "ready-for-agent", blockedBy: [] },
    dependent: { status: "ready-for-agent", blockedBy: ["01-base"] },
    queued: { status: "ready-for-agent", blockedBy: ["02-dependent"] },
    independent: { status: "ready-for-agent", blockedBy: [] },
  };
  for (const [index, [id, ticket]] of Object.entries(tickets).entries()) {
    const number = String(index + 1).padStart(2, "0");
    writeFileSync(join(repo, `.orca/example/issues/${number}-${id}.md`), [
      `# ${number}: ${id}`,
      "",
      "What to build",
      "",
      `Blocked by: ${ticket.blockedBy.length === 0 ? "None" : ticket.blockedBy.join(",")}`,
      "",
      `Status: ${ticket.status}`,
      "",
      "Rework attempts: 0",
      "",
    ].join("\n"));
  }
  writeFileSync(join(repo, "code.txt"), "start\n");
  commitAll(repo, "initial ticket graph");
  return repo;
}

function ticketState(repo, args) {
  return run(ticketStateRunner, ["commit-status", "--repo", repo, "--slug", "example", ...args]);
}

test("local ticket graph selects the smallest ready frontier and preserves serial discipline", () => {
  const repo = newRepo("frontier");
  const inspect = run(ticketsRunner, ["inspect", "--repo", repo, "--slug", "example"]);
  assert.equal(inspect.status, 0, JSON.stringify(inspect.output));
  assert.equal(inspect.output.action, "ready");
  assert.equal(inspect.output.selectedTicket, "01-base");
  assert.deepEqual(inspect.output.readyTickets, ["01-base", "04-independent"]);

  const select = run(ticketsRunner, ["select", "--repo", repo, "--slug", "example"]);
  assert.equal(select.output.action, "assign");
  assert.equal(select.output.selectedTicket, "01-base");

  const claimed = ticketState(repo, [
    "--ticket", "01-base", "--from", "ready-for-agent", "--to", "in-progress",
  ]);
  assert.equal(claimed.status, 0, claimed.output.error);
  const waiting = run(ticketsRunner, ["select", "--repo", repo, "--slug", "example"]);
  assert.equal(waiting.output.action, "wait-active");
  assert.equal(waiting.output.selectedTicket, "01-base");

  const duplicated = structuredClone(inspect.output.tickets);
  duplicated.push(duplicated[0]);
  assert.notEqual(JSON.stringify(duplicated), JSON.stringify(inspect.output.tickets));
});

test("the published ticket template parses as a machine-readable ticket", () => {
  const repo = newRepo("template");
  const skill = readFileSync(new URL("../skills/orca-team-tickets/SKILL.md", import.meta.url), "utf8");
  const template = skill.match(/```markdown\n([\s\S]*?)```/)[1]
    .replace("<NN>", "05-template")
    .replace("<Ticket title>", "Template ticket");
  writeFileSync(join(repo, ".orca/example/issues/05-template.md"), template);
  commitAll(repo, "publish a ticket from the skill template");

  const inspect = run(ticketsRunner, ["inspect", "--repo", repo, "--slug", "example"]);
  assert.equal(inspect.status, 0, JSON.stringify(inspect.output));
  assert.deepEqual(inspect.output.tickets.find((ticket) => ticket.id === "05-template"), {
    id: "05-template",
    path: ".orca/example/issues/05-template.md",
    status: "ready-for-agent",
    reworkAttempts: 0,
    blockedBy: [],
  });

  writeFileSync(join(repo, ".orca/example/issues/05-template.md"), template
    .replace("Blocked by: None", "**Blocked by:** None")
    .replace("Status: ready-for-agent", "**Status:** ready-for-agent")
    .replace("Rework attempts: 0", "**Rework attempts:** 0"));
  commitAll(repo, "publish a bold-field ticket");
  const rejected = run(ticketsRunner, ["inspect", "--repo", repo, "--slug", "example"]);
  assert.equal(rejected.status, 1);
  assert.match(rejected.output.error, /05-template must contain exactly one Status: line/);
});

test("delivery state records prepared, attempted, sent and reconciled outcomes exactly once", () => {
  const repo = newRepo("delivery");
  const lock = join(repo, ".git", "orca-dispatch-example.lock");
  const body = join(root, "delivery-body.json");
  const revision = createHash("sha256").update("workflow revision").digest("hex");
  assert.match(revision, /^[a-f0-9]{64}$/);
  writeFileSync(body, JSON.stringify({ eventId: "event-1" }));
  mkdirSync(lock);

  const base = [
    "--event-id", "event-1", "--stage", "frontier", "--workflow-revision", revision,
    "--recipient", "bot:dev", "--body-file", body,
  ];
  const withChat = [...base, "--sender", "dispatch", "--origin-room", "room-1", "--target-chat", "chat-1"];
  const unprepared = run(deliveryRunner, ["inspect", repo, "example", "--event-id", "event-1"]);
  assert.equal(unprepared.status, 0, unprepared.output.error);
  assert.deepEqual(unprepared.output.records, []);
  const prepared = run(deliveryRunner, ["prepare", repo, "example", ...withChat]);
  assert.equal(prepared.status, 0, prepared.output.error);
  assert.equal(prepared.output.action, "prepared");
  const replay = run(deliveryRunner, ["prepare", repo, "example", ...withChat]);
  assert.equal(replay.output.action, "existing");

  const skippedSent = run(deliveryRunner, ["record-sent", repo, "example", ...withChat, "--orca-message-id", "orca-early"]);
  assert.equal(skippedSent.status, 1);
  assert.match(skippedSent.output.error, /record-sent requires an attempt-unknown delivery/);
  const skippedNotSent = run(deliveryRunner, ["confirm-not-sent", repo, "example", ...withChat, "--evidence", "not found"]);
  assert.equal(skippedNotSent.status, 1);
  assert.match(skippedNotSent.output.error, /confirm-not-sent requires an attempt-unknown delivery/);
  assert.equal(run(deliveryRunner, ["inspect", repo, "example", "--event-id", "event-1"]).output.records[0].status, "prepared");

  writeFileSync(body, JSON.stringify({ eventId: "event-1", changed: true }));
  const drift = run(deliveryRunner, ["mark-attempted", repo, "example", ...withChat]);
  assert.equal(drift.status, 1);
  assert.match(drift.output.error, /body or route differs/);
  writeFileSync(body, JSON.stringify({ eventId: "event-1" }));

  const routeDrift = run(deliveryRunner, ["mark-attempted", repo, "example", ...withChat,
    "--sender", "qa"]);
  assert.equal(routeDrift.status, 1);
  assert.match(routeDrift.output.error, /body or route differs/);

  const attempted = run(deliveryRunner, ["mark-attempted", repo, "example", ...withChat]);
  assert.equal(attempted.output.record.status, "attempt-unknown");
  const delivered = run(deliveryRunner, ["record-sent", repo, "example", ...withChat, "--orca-message-id", "orca-1"]);
  assert.equal(delivered.output.record.status, "recorded");
  const deliveredReplay = run(deliveryRunner, ["record-sent", repo, "example", ...withChat, "--orca-message-id", "orca-1"]);
  assert.equal(deliveredReplay.output.action, "existing");
  const notSent = run(deliveryRunner, ["confirm-not-sent", repo, "example", ...withChat, "--evidence", "not found"]);
  assert.equal(notSent.status, 1);
  assert.match(notSent.output.error, /cannot become a non-delivery|recorded delivery/);

  const undelivered = ["--event-id", "event-2", ...withChat.slice(2)];
  assert.equal(run(deliveryRunner, ["prepare", repo, "example", ...undelivered]).status, 0);
  assert.equal(run(deliveryRunner, ["mark-attempted", repo, "example", ...undelivered]).status, 0);
  const confirmed = run(deliveryRunner, ["confirm-not-sent", repo, "example", ...undelivered, "--evidence", "orca lookup: no message"]);
  assert.equal(confirmed.output.record.status, "confirmed-undelivered");
  const confirmReplay = run(deliveryRunner, ["confirm-not-sent", repo, "example", ...undelivered, "--evidence", "orca lookup: no message"]);
  assert.equal(confirmReplay.output.action, "existing");
  assert.equal(run(deliveryRunner, ["record-sent", repo, "example", ...undelivered, "--orca-message-id", "orca-2"]).status, 1);
  assert.equal(run(deliveryRunner, ["mark-attempted", repo, "example", ...undelivered, "--target-chat", "wrong-chat"]).status, 1);
  const retried = run(deliveryRunner, ["mark-attempted", repo, "example", ...undelivered]);
  assert.equal(retried.output.action, "marked");
  assert.equal(retried.output.record.status, "attempt-unknown");
  assert.deepEqual(retried.output.record.priorReconciliations, [{
    evidence: confirmed.output.record.evidence,
    reconciledAt: confirmed.output.record.reconciledAt,
  }]);
  assert.equal(run(deliveryRunner, ["mark-attempted", repo, "example", ...undelivered]).status, 1);
  const staleEvidence = run(deliveryRunner, ["confirm-not-sent", repo, "example", ...undelivered, "--evidence", "orca lookup: no message"]);
  assert.equal(staleEvidence.status, 1);
  assert.match(staleEvidence.output.error, /earlier attempt/);
  const confirmedAgain = run(deliveryRunner, ["confirm-not-sent", repo, "example", ...undelivered, "--evidence", "orca lookup after attempt 2: no message"]);
  assert.equal(confirmedAgain.output.record.status, "confirmed-undelivered");
  assert.equal(run(deliveryRunner, ["mark-attempted", repo, "example", ...undelivered]).output.action, "marked");
  const recovered = run(deliveryRunner, ["record-sent", repo, "example", ...undelivered, "--orca-message-id", "orca-2"]);
  assert.equal(recovered.output.record.status, "recorded");
  assert.equal(recovered.output.record.priorReconciliations.length, 2);
  assert.equal(run(deliveryRunner, ["mark-attempted", repo, "example", ...undelivered]).status, 1);
  rmSync(lock, { recursive: true, force: true });
});

function fakeOrcaScript(path, firstWorktree) {
  writeFileSync(path, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2).join(" ");
const marker = ${JSON.stringify(`${path}.removed`)};
if (args.startsWith("worktree list")) {
  const worktrees = fs.existsSync(marker) ? [] : [${JSON.stringify(firstWorktree)}];
  process.stdout.write(JSON.stringify({ worktrees }));
} else if (args.startsWith("worktree rm")) {
  fs.writeFileSync(marker, "");
  process.stdout.write(JSON.stringify({ removed: true, branchDeleteOutcome: "deleted" }));
} else {
  process.exit(2);
}
`);
  chmodSync(path, 0o755);
}

test("Orca worktree reconcile accepts one matching local worktree and validates removal", () => {
  const repo = newRepo("worktree");
  const lock = join(repo, ".git", "orca-dispatch-example.lock");
  mkdirSync(lock);
  const command = join(root, "fake-orca.cjs");
  const worktree = {
    id: "wt-1",
    path: join(root, "wt-1"),
    branch: "refs/heads/ticket/01-example",
    baseRef: "refs/heads/integrations/example",
    hostId: "local",
  };
  fakeOrcaScript(command, worktree);
  const env = { ORCA_CLI_COMMAND: command };
  const located = run(worktreeRunner, ["reconcile", "--repo", repo, "--slug", "example", "--ticket", "01-base"], env);
  assert.equal(located.status, 0, located.output.error);
  assert.equal(located.output.branch, worktree.branch);
  const reconciled = run(worktreeRunner, [
    "reconcile", "--repo", repo, "--slug", "example", "--ticket", "01-base",
    "--worktree-id", "wt-1", "--worktree-path", worktree.path,
  ], env);
  assert.equal(reconciled.status, 0, reconciled.output.error);
  assert.equal(reconciled.output.worktree.id, "wt-1");

  const wrongId = run(worktreeRunner, [
    "reconcile", "--repo", repo, "--slug", "example", "--ticket", "01-base",
    "--worktree-id", "wt-2", "--worktree-path", worktree.path,
  ], env);
  assert.equal(wrongId.status, 1);
  assert.match(wrongId.output.error, /ID differs/);

  const removed = run(worktreeRunner, [
    "remove", "--repo", repo, "--slug", "example", "--ticket", "01-base",
    "--worktree-id", "wt-1", "--worktree-path", worktree.path,
  ], env);
  assert.equal(removed.status, 0, removed.output.error);
  assert.equal(removed.output.action, "removed");
  assert.equal(removed.output.branchStillExists, false);
  const retried = run(worktreeRunner, [
    "remove", "--repo", repo, "--slug", "example", "--ticket", "01-base",
    "--worktree-id", "wt-1", "--worktree-path", worktree.path,
  ], env);
  assert.equal(retried.status, 0, retried.output.error);
  assert.equal(retried.output.action, "already-removed");
  rmSync(lock, { recursive: true, force: true });
});

test("worktree reconcile reuses a legacy branch and rejects ambiguous branch names", () => {
  const repo = newRepo("legacy-worktree");
  mkdirSync(join(repo, ".git", "orca-dispatch-example.lock"));
  const command = join(root, "legacy-orca.cjs");
  const worktree = {
    id: "wt-legacy",
    path: join(root, "wt-legacy"),
    branch: "refs/heads/ticket/01-base-example",
    baseRef: "refs/heads/integrations/example",
    hostId: "local",
  };
  fakeOrcaScript(command, worktree);
  const args = ["reconcile", "--repo", repo, "--slug", "example", "--ticket", "01-base"];
  const env = { ORCA_CLI_COMMAND: command };
  git(repo, ["branch", "ticket/01-base-example"]);
  const legacy = run(worktreeRunner, args, env);
  assert.equal(legacy.status, 0, legacy.output.error);
  assert.equal(legacy.output.branch, worktree.branch);
  git(repo, ["branch", "ticket/01-example"]);
  const ambiguous = run(worktreeRunner, args, env);
  assert.equal(ambiguous.status, 1);
  assert.match(ambiguous.output.error, /ambiguous/);

  git(repo, ["branch", "-D", "ticket/01-example", "ticket/01-base-example"]);
  writeFileSync(`${command}.removed`, "");
  const available = run(worktreeRunner, args, env);
  assert.equal(available.status, 0, available.output.error);
  assert.equal(available.output.action, "available");
  assert.equal(available.output.branch, "refs/heads/ticket/01-example");
});

test("integration runner performs only the bound no-ff ticket merge", () => {
  const repo = newRepo("merge");
  const lock = join(repo, ".git", "orca-dispatch-example.lock");
  mkdirSync(lock);
  const claim = ticketState(repo, [
    "--ticket", "01-base", "--from", "ready-for-agent", "--to", "in-progress",
  ]);
  assert.equal(claim.status, 0, JSON.stringify(claim.output));
  writeFileSync(join(repo, ".git/info/exclude"), "/draft.txt\n");
  git(repo, ["checkout", "-b", "ticket/01-example"]);
  writeFileSync(join(repo, "code.txt"), "implemented\n");
  writeFileSync(join(repo, "draft.txt"), "reviewed file\n");
  assert.equal(git(repo, ["add", "-f", "draft.txt"]).status, 0);
  commitAll(repo, "feat(example): ticket 01");
  const head = git(repo, ["rev-parse", "HEAD"]).stdout.trim();
  const integration = git(repo, ["rev-parse", "integrations/example"]).stdout.trim();
  git(repo, ["checkout", "integrations/example"]);

  const noLock = join(repo, ".git", "orca-dispatch-other.lock");
  rmSync(lock, { recursive: true, force: true });
  mkdirSync(noLock);
  const locked = run(integrationRunner, [
    "merge-ticket", "--repo", repo, "--slug", "example", "--ticket", "01-base",
    "--base", integration, "--head", head,
  ]);
  assert.equal(locked.status, 1);
  assert.match(locked.output.error, /hold the repository and slug dispatch lock/);
  rmSync(noLock, { recursive: true, force: true });
  mkdirSync(lock);

  const mergeArgs = [
    "--repo", repo, "--slug", "example", "--ticket", "01-base",
    "--base", integration, "--head", head,
  ];
  const ready = run(integrationRunner, ["inspect-ticket-merge", ...mergeArgs]);
  assert.equal(ready.status, 0, ready.output.error);
  assert.equal(ready.output.action, "ready");
  assert.equal(git(repo, ["rev-parse", "HEAD"]).stdout.trim(), integration);
  const draft = join(repo, "draft.txt");
  writeFileSync(draft, "local ignored draft\n");
  const conflict = run(integrationRunner, ["merge-ticket", ...mergeArgs]);
  assert.equal(conflict.status, 1);
  assert.match(conflict.output.error, /would be overwritten by merge/);
  assert.equal(readFileSync(draft, "utf8"), "local ignored draft\n");
  assert.equal(git(repo, ["rev-parse", "HEAD"]).stdout.trim(), integration);
  rmSync(draft);

  const merged = run(integrationRunner, ["merge-ticket", ...mergeArgs]);
  assert.equal(merged.status, 0, merged.output.error);
  const mergeCommit = merged.output.mergeCommit;
  const parents = git(repo, ["rev-list", "--parents", "-n", "1", mergeCommit]).stdout.trim().split(/\s+/);
  assert.equal(parents.length, 3);
  assert.equal(parents[1], integration);
  assert.equal(parents[2], head);
  const retried = run(integrationRunner, ["merge-ticket", ...mergeArgs]);
  assert.equal(retried.status, 0, retried.output.error);
  assert.equal(retried.output.action, "already-merged");
  assert.equal(retried.output.mergeCommit, mergeCommit);

  const detached = git(repo, ["checkout", "--detach", integration]);
  assert.equal(detached.status, 0);
  const wrongCheckout = run(integrationRunner, [
    "merge-ticket", "--repo", repo, "--slug", "example", "--ticket", "02-dependent",
    "--base", mergeCommit, "--head", mergeCommit,
  ]);
  assert.equal(wrongCheckout.status, 1);
  assert.match(wrongCheckout.output.error, /integration branch checkout/);
  git(repo, ["checkout", "integrations/example"]);

  assert.equal(git(repo, ["branch", "-d", "ticket/01-example"]).status, 0);
  const cleaned = run(integrationRunner, ["inspect-ticket-merge", ...mergeArgs]);
  assert.equal(cleaned.status, 0, cleaned.output.error);
  assert.equal(cleaned.output.action, "already-merged");
  assert.equal(cleaned.output.mergeCommit, mergeCommit);

  const done = ticketState(repo, [
    "--ticket", "01-base", "--from", "in-progress", "--to", "done",
    "--reviewed-head", head,
  ]);
  assert.equal(done.status, 0, done.output.error);
  const booked = run(integrationRunner, ["inspect-ticket-merge", ...mergeArgs]);
  assert.equal(booked.status, 0, booked.output.error);
  assert.equal(booked.output.action, "already-done");
  assert.equal(booked.output.statusCommit, done.output.commit);
  const next = run(ticketsRunner, ["select", "--repo", repo, "--slug", "example"]);
  assert.equal(next.output.action, "assign");
  assert.equal(next.output.selectedTicket, "02-dependent");
  assert.equal(next.output.readyTickets.includes("03-queued"), false);

  git(repo, ["commit", "--allow-empty", "-m", "advance integration"]);
  const drifted = run(integrationRunner, ["inspect-ticket-merge", ...mergeArgs]);
  assert.equal(drifted.status, 1);
  assert.match(drifted.output.error, /does not point at.*or a recognized result/);
  rmSync(lock, { recursive: true, force: true });
});

test("default merge binds the approved local base even when origin is behind", () => {
  const repo = newRepo("default-merge");
  mkdirSync(join(repo, ".git", "orca-dispatch-example.lock"));
  const remoteTip = git(repo, ["rev-parse", "HEAD"]).stdout.trim();
  git(repo, ["update-ref", "refs/remotes/origin/main", remoteTip]);
  git(repo, ["checkout", "-b", "main"]);
  writeFileSync(join(repo, "previous.txt"), "already delivered locally\n");
  commitAll(repo, "previous delivery");
  const localTip = git(repo, ["rev-parse", "HEAD"]).stdout.trim();
  git(repo, ["checkout", "integrations/example"]);
  assert.equal(git(repo, ["merge", "--ff-only", "main"]).status, 0);
  assert.equal(git(repo, ["mv", "code.txt", "code-renamed.txt"]).status, 0);
  assert.equal(git(repo, ["mv", "code-renamed.txt", "CODE.txt"]).status, 0);
  writeFileSync(join(repo, "CODE.txt"), "next delivery\n");
  writeFileSync(join(repo, "draft.txt"), "reviewed file\n");
  commitAll(repo, "next delivery");
  const head = git(repo, ["rev-parse", "HEAD"]).stdout.trim();
  git(repo, ["checkout", "main"]);
  const args = ["merge-default", "--repo", repo, "--slug", "example", "--head", head];

  const remote = run(integrationRunner, [...args, "--default-ref", "refs/remotes/origin/main", "--base", remoteTip]);
  assert.equal(remote.status, 1);
  assert.match(remote.output.error, /local default branch/);
  const stale = run(integrationRunner, [...args, "--default-ref", "refs/heads/main", "--base", remoteTip]);
  assert.equal(stale.status, 1);
  assert.match(stale.output.error, /does not point at the approved base/);
  assert.equal(git(repo, ["rev-parse", "HEAD"]).stdout.trim(), localTip);

  const approved = [...args.slice(1), "--default-ref", "refs/heads/main", "--base", localTip];
  const draft = join(repo, "draft.txt");
  writeFileSync(join(repo, ".git/info/exclude"), "/draft.txt\n");
  writeFileSync(draft, "local ignored draft\n");
  const conflict = run(integrationRunner, ["merge-default", ...approved]);
  assert.equal(conflict.status, 1);
  assert.match(conflict.output.error, /would be overwritten by merge/);
  assert.equal(readFileSync(draft, "utf8"), "local ignored draft\n");
  assert.equal(git(repo, ["rev-parse", "HEAD"]).stdout.trim(), localTip);
  rmSync(draft);

  const unrelated = git(repo, ["commit-tree", `${localTip}^{tree}`, "-p", localTip, "-m", "empty change"]).stdout.trim();
  assert.equal(git(repo, ["merge", "--no-ff", "--no-commit", unrelated]).status, 0);
  assert.equal(git(repo, ["status", "--porcelain"]).stdout, "");
  const busy = run(integrationRunner, ["merge-default", ...approved]);
  assert.equal(busy.status, 1, JSON.stringify(busy.output));
  assert.match(busy.output.error, /MERGE_HEAD exists|conclude your merge/);
  assert.equal(git(repo, ["rev-parse", "MERGE_HEAD"]).stdout.trim(), unrelated);
  assert.equal(git(repo, ["rev-parse", "refs/heads/main"]).stdout.trim(), localTip);
  assert.equal(git(repo, ["merge", "--abort"]).status, 0);

  assert.equal(git(repo, ["config", "merge.verifySignatures", "true"]).status, 0);
  const unsigned = run(integrationRunner, ["merge-default", ...approved]);
  assert.equal(unsigned.status, 1, JSON.stringify(unsigned.output));
  assert.match(unsigned.output.error, /signature/i);
  assert.equal(git(repo, ["rev-parse", "main"]).stdout.trim(), localTip);
  assert.equal(git(repo, ["status", "--porcelain"]).stdout, "");
  assert.equal(git(repo, ["config", "--unset", "merge.verifySignatures"]).status, 0);

  const merged = run(integrationRunner, ["merge-default", ...approved]);
  assert.equal(merged.status, 0, merged.output.error);
  assert.equal(git(repo, ["show", "-s", "--format=%P", merged.output.mergeCommit]).stdout.trim(), `${localTip} ${head}`);
  assert.equal(git(repo, ["symbolic-ref", "HEAD"]).stdout.trim(), "refs/heads/main");
  assert.equal(git(repo, ["rev-parse", "refs/heads/main"]).stdout.trim(), merged.output.mergeCommit);
  assert.equal(git(repo, ["status", "--porcelain"]).stdout, "");
  assert.equal(git(repo, ["rev-parse", "refs/remotes/origin/main"]).stdout.trim(), remoteTip);

  const retried = run(integrationRunner, ["merge-default", ...approved]);
  assert.equal(retried.status, 0, retried.output.error);
  assert.equal(retried.output.action, "already-merged");
  assert.equal(retried.output.mergeCommit, merged.output.mergeCommit);

  assert.equal(git(repo, ["commit", "--allow-empty", "-m", "later delivery"]).status, 0);
  const laterTip = git(repo, ["rev-parse", "HEAD"]).stdout.trim();
  assert.equal(git(repo, ["checkout", "integrations/example"]).status, 0);
  assert.equal(git(repo, ["commit", "--allow-empty", "-m", "later integration change"]).status, 0);
  const recovered = run(integrationRunner, ["inspect-default-merge", ...approved]);
  assert.equal(recovered.status, 0, recovered.output.error);
  assert.equal(recovered.output.action, "already-merged");
  assert.equal(recovered.output.mergeCommit, merged.output.mergeCommit);
  assert.equal(recovered.output.defaultTip, laterTip);
  assert.equal(git(repo, ["rev-parse", "main"]).stdout.trim(), laterTip);

  const baseTree = git(repo, ["rev-parse", `${localTip}^{tree}`]).stdout.trim();
  const wrongTree = git(repo, ["commit-tree", baseTree, "-p", localTip, "-p", head, "-m", "same parents, different tree"]);
  assert.equal(wrongTree.status, 0, wrongTree.stderr);
  assert.equal(git(repo, ["update-ref", "refs/heads/main", wrongTree.stdout.trim(), laterTip]).status, 0);
  const drifted = run(integrationRunner, ["inspect-default-merge", ...approved]);
  assert.equal(drifted.status, 0, drifted.output.error);
  assert.equal(drifted.output.action, "drifted");
  assert.equal(drifted.output.mergeCommit, undefined);
});
