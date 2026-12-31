import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { defaultWorkflow, workflowPath } from "../skills/orca-team-workflow-dispatch/scripts/workflow.mjs";

const root = mkdtempSync(join(tmpdir(), "orca-ticket-state-"));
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
const runner = new URL("../skills/orca-team-workflow-dispatch/scripts/ticket-state.mjs", import.meta.url).pathname;
const revisionRunner = new URL("../skills/orca-team-workflow-dispatch/scripts/revision-state.mjs", import.meta.url).pathname;
const revisionMerge = ["merge", "--autostash", "--no-overwrite-ignore", "--no-edit"];

function git(repo, args) {
  return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
}

function assertClean(repo) {
  execFileSync("git", ["-C", repo, "diff", "--quiet"]);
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
  git(repo, ["config", "user.name", "Ticket State Test"]);
  git(repo, ["config", "user.email", "ticket-state@example.test"]);
  writeFileSync(join(repo, ".orca/docs/orca-setup.json"), JSON.stringify({
    status: "complete",
    handoffProtocolVersion: 5,
    issueTracker: "local",
  }));
  writeFileSync(join(repo, ".orca/example/issues/01-example.md"), "# 01\n\nTicket: 01-example\nStatus: ready-for-agent\nRework attempts: 0\n");
  writeFileSync(join(repo, "code.txt"), "start\n");
  commitAll(repo, "initial ticket graph");
  return repo;
}

function ticketState(repo, args, command = "commit-status") {
  const result = spawnSync(process.execPath, [runner, command, ...args], { encoding: "utf8" });
  const output = result.stdout.trim() || result.stderr.trim();
  return { status: result.status, output: JSON.parse(output) };
}

function statusArgs(repo, from, to, extra = []) {
  return ["--repo", repo, "--slug", "example", "--ticket", "01-example", "--from", from, "--to", to, ...extra];
}

test("ticket bookkeeping claims, closes, retries and blocks one exact status line", () => {
  const repo = newRepo("lifecycle");
  const claimed = ticketState(repo, statusArgs(repo, "ready-for-agent", "in-progress"));
  assert.equal(claimed.status, 0);
  assert.equal(claimed.output.action, "committed");
  assert.match(git(repo, ["show", "--name-only", "--format="]).trim(), /01-example\.md/);
  assertClean(repo);

  git(repo, ["checkout", "-b", "ticket/01-example"]);
  writeFileSync(join(repo, "code.txt"), "implemented\n");
  commitAll(repo, "feat(example): ticket 01");
  const reviewedHead = git(repo, ["rev-parse", "HEAD"]).trim();
  git(repo, ["checkout", "integrations/example"]);
  git(repo, ["merge", "--no-ff", "-m", "Merge ticket 01-example", reviewedHead]);

  const closed = ticketState(repo, statusArgs(repo, "in-progress", "done", ["--reviewed-head", reviewedHead]));
  assert.equal(closed.status, 0);
  assert.equal(closed.output.action, "committed");
  const retry = ticketState(repo, statusArgs(repo, "in-progress", "done", ["--reviewed-head", reviewedHead]));
  assert.equal(retry.status, 0);
  assert.equal(retry.output.action, "already-committed");
  assert.equal(retry.output.commit, closed.output.commit);

  const reopened = ticketState(repo, statusArgs(repo, "done", "in-progress", ["--owner-approval", "orca-msg-30"]));
  assert.equal(reopened.status, 0);
  const blocked = ticketState(repo, statusArgs(repo, "in-progress", "blocked"));
  assert.equal(blocked.status, 0);

  const unapproved = ticketState(repo, statusArgs(repo, "blocked", "in-progress"));
  assert.equal(unapproved.status, 1);
  assert.match(unapproved.output.error, /--owner-approval is required only for blocked or done -> in-progress/);
  assert.equal(readFileSync(join(repo, ".orca/example/issues/01-example.md"), "utf8").match(/Status: (\S+)/)[1], "blocked");
  const resumed = ticketState(repo, statusArgs(repo, "blocked", "in-progress", ["--owner-approval", "orca-msg-42"]));
  assert.equal(resumed.status, 0);
  assert.equal(resumed.output.action, "committed");
  assert.equal(resumed.output.ownerApproval, "orca-msg-42");
  assert.match(git(repo, ["log", "-1", "--format=%s"]).trim(), /in-progress \(owner-approved orca-msg-42\)/);
  const resumedRetry = ticketState(repo, statusArgs(repo, "blocked", "in-progress", ["--owner-approval", "orca-msg-42"]));
  assert.equal(resumedRetry.status, 0);
  assert.equal(resumedRetry.output.action, "already-committed");
  const differentApproval = ticketState(repo, statusArgs(repo, "blocked", "in-progress", ["--owner-approval", "different-msg"]));
  assert.equal(differentApproval.status, 1);
  assert.match(differentApproval.output.error, /retry differs/);
  const misplacedApproval = ticketState(repo, statusArgs(repo, "in-progress", "blocked", ["--owner-approval", "orca-msg-42"]));
  assert.equal(misplacedApproval.status, 1);
  assert.match(misplacedApproval.output.error, /--owner-approval is required only for blocked or done -> in-progress/);
  assertClean(repo);
});

test("a circuit reopen preserves the exhausted count and binds one owner decision", () => {
  const repo = newRepo("circuit-reopen");
  const ticket = join(repo, ".orca/example/issues/01-example.md");
  const competitor = join(repo, ".orca/example/issues/02-other.md");
  writeFileSync(ticket, "# 01\nStatus: blocked\nRework attempts: 3\n");
  writeFileSync(competitor, "# 02\nStatus: in-progress\nRework attempts: 0\n");
  commitAll(repo, "blocked ticket with another active ticket");
  const args = statusArgs(repo, "blocked", "in-progress", ["--owner-approval", "message-1"]);
  const rejected = ticketState(repo, args);
  assert.equal(rejected.status, 1);
  assert.match(rejected.output.error, /another ticket is already in-progress/);
  assert.match(readFileSync(ticket, "utf8"), /Status: blocked/);

  writeFileSync(competitor, "# 02\nStatus: done\nRework attempts: 0\n");
  commitAll(repo, "other ticket complete");
  const reopened = ticketState(repo, args);
  assert.equal(reopened.status, 0, reopened.output.error);
  assert.equal(readFileSync(ticket, "utf8"), "# 01\nStatus: in-progress\nRework attempts: 3\n");
  const verifyArgs = ["--repo", repo, "--slug", "example", "--ticket", "01-example", "--commit", reopened.output.commit];
  const verified = ticketState(repo, [...verifyArgs, "--owner-approval", "message-1"], "verify-reopen");
  assert.equal(verified.status, 0, verified.output.error);
  assert.equal(verified.output.from, "blocked");
  assert.equal(ticketState(repo, [...verifyArgs, "--owner-approval", "message-2"], "verify-reopen").status, 1);

  assert.equal(ticketState(repo, statusArgs(repo, "in-progress", "blocked")).status, 0);
  assert.equal(ticketState(repo, [...verifyArgs, "--owner-approval", "message-1"], "verify-reopen").status, 1);
  const reused = ticketState(repo, args);
  assert.equal(reused.status, 1);
  assert.match(reused.output.error, /approval was already used/);
  assert.equal(ticketState(repo, statusArgs(repo, "blocked", "in-progress", ["--owner-approval", "message-2"])).status, 0);
});

test("ticket bookkeeping requires a complete committed local setup gate", () => {
  const missing = newRepo("missing gate");
  git(missing, ["rm", "-q", ".orca/docs/orca-setup.json"]);
  git(missing, ["commit", "-q", "-m", "drop the gate"]);
  const missingResult = ticketState(missing, statusArgs(missing, "ready-for-agent", "in-progress"));
  assert.equal(missingResult.status, 1);
  assert.match(missingResult.output.error, /\.orca\/docs\/orca-setup\.json is missing or unreadable at HEAD/);

  for (const [key, gate, expected] of [
    ["github gate", { status: "complete", handoffProtocolVersion: 5, issueTracker: "github" }, /requires the local tracker/],
    ["legacy gate", { status: "complete", handoffProtocolVersion: 4, issueTracker: "local" }, /requires handoff protocol 5/],
    ["incomplete gate", { status: "pending", handoffProtocolVersion: 5, issueTracker: "local" }, /is incomplete or requires handoff protocol 5/],
  ]) {
    const repo = newRepo(key);
    writeFileSync(join(repo, ".orca/docs/orca-setup.json"), JSON.stringify(gate));
    commitAll(repo, "replace the gate");
    const rejected = ticketState(repo, statusArgs(repo, "ready-for-agent", "in-progress"));
    assert.equal(rejected.status, 1, key);
    assert.match(rejected.output.error, expected);
  }
});

test("ticket bookkeeping rejects ticket drift and the wrong branch", () => {
  const repo = newRepo("drift");
  writeFileSync(join(repo, ".orca/example/issues/01-example.md"), "# drifted title\n\nTicket: 01-example\nStatus: in-progress\nRework attempts: 0\n");
  const drift = ticketState(repo, statusArgs(repo, "ready-for-agent", "in-progress"));
  assert.equal(drift.status, 1);
  assert.match(drift.output.error, /drift unrelated/);
  assert.equal(git(repo, ["rev-parse", "integrations/example"]).trim(), git(repo, ["rev-parse", "HEAD"]).trim());

  const other = newRepo("wrong-branch");
  git(other, ["checkout", "-b", "feature"]);
  const wrongBranch = ticketState(other, statusArgs(other, "ready-for-agent", "in-progress"));
  assert.equal(wrongBranch.status, 1);
  assert.match(wrongBranch.output.error, /requires integrations\/example/);
});

function reviseActiveTicket(key) {
  const repo = newRepo(key);
  const ticket = ".orca/example/issues/01-example.md";
  assert.equal(ticketState(repo, statusArgs(repo, "ready-for-agent", "in-progress")).status, 0);
  const before = readFileSync(join(repo, ticket), "utf8") + "\n## Acceptance criteria\n\n- Return A or B.\n";
  writeFileSync(join(repo, ticket), before);
  commitAll(repo, "record the original criterion");
  git(repo, ["branch", "ticket/01-example"]);
  writeFileSync(join(repo, ticket), before.replace("Return A or B.", "Return A."));
  commitAll(repo, "revise the criterion while dev is paused");
  const revision = git(repo, ["rev-parse", "HEAD"]).trim();
  git(repo, ["checkout", "ticket/01-example"]);
  return { repo, ticket, revision, rework: before.replace("Rework attempts: 0", "Rework attempts: 1") };
}

test("dev can sync revised acceptance criteria with an uncommitted local QA count", () => {
  const { repo, ticket, revision, rework } = reviseActiveTicket("resume local QA rework");
  writeFileSync(join(repo, ticket), rework);
  writeFileSync(join(repo, "scratch.txt"), "untracked proof\n");
  writeFileSync(join(repo, "code.txt"), "partial implementation\n");
  const plainMerge = spawnSync("git", ["-C", repo, "merge", "--no-edit", revision], { encoding: "utf8" });
  assert.equal(plainMerge.status, 1);
  assert.match(plainMerge.stderr, /overwritten by merge/);

  git(repo, [...revisionMerge, revision]);
  assert.equal(git(repo, ["rev-parse", "HEAD"]).trim(), revision);
  assert.equal(readFileSync(join(repo, ticket), "utf8"), rework.replace("Return A or B.", "Return A."));
  assert.equal(readFileSync(join(repo, "code.txt"), "utf8"), "partial implementation\n");
  assert.equal(readFileSync(join(repo, "scratch.txt"), "utf8"), "untracked proof\n");
  assert.equal(git(repo, ["ls-files", "--unmerged"]), "");
  assert.equal(git(repo, ["stash", "list"]), "");
});

test("an autostash conflict leaves the paused work recoverable even when merge exits zero", () => {
  const { repo, ticket, revision, rework } = reviseActiveTicket("resume with conflicting local edits");
  const local = rework.replace("Return A or B.", "Return B.");
  writeFileSync(join(repo, ticket), local);
  const merged = spawnSync("git", ["-C", repo, ...revisionMerge, revision], { encoding: "utf8" });
  assert.equal(merged.status, 0);
  assert.match(git(repo, ["ls-files", "--unmerged"]), /01-example\.md/);
  assert.equal(git(repo, ["show", `stash@{0}:${ticket}`]), local);
});

test("the guarded revision merge preserves an ignored local draft at the new spec path", () => {
  const repo = newRepo("ignored draft");
  const spec = ".orca/revised.md";
  writeFileSync(join(repo, ".gitignore"), `/${spec}\n`);
  commitAll(repo, "ignore local draft");
  git(repo, ["branch", "ticket/01-example"]);
  writeFileSync(join(repo, spec), "approved spec\n");
  git(repo, ["add", "-f", spec]);
  git(repo, ["commit", "-m", "publish the revised spec"]);
  const revision = git(repo, ["rev-parse", "HEAD"]).trim();
  git(repo, ["checkout", "ticket/01-example"]);
  const pausedHead = git(repo, ["rev-parse", "HEAD"]).trim();
  writeFileSync(join(repo, spec), "local draft\n");

  const result = spawnSync("git", ["-C", repo, ...revisionMerge, revision], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /untracked working tree files would be overwritten/);
  assert.equal(readFileSync(join(repo, spec), "utf8"), "local draft\n");
  assert.equal(git(repo, ["rev-parse", "HEAD"]).trim(), pausedHead);
});

function revisionState(command, repo, ...args) {
  return spawnSync(process.execPath, [revisionRunner, command, repo, "example", ...args], { encoding: "utf8" });
}

function revisionBase(repo) {
  const source = readFileSync(defaultWorkflow);
  mkdirSync(join(repo, ".orca/docs"), { recursive: true });
  writeFileSync(join(repo, workflowPath), source);
  commitAll(repo, "record workflow revision");
  return [createHash("sha256").update(source).digest("hex"), git(repo, ["rev-parse", "HEAD"]).trim()];
}

test("the shared revision record serializes architect writes and dispatch cancellations", () => {
  const repo = newRepo("revision lock");
  const binding = revisionBase(repo);
  const worktree = join(root, "linked revision worktree");
  git(repo, ["worktree", "add", "--detach", worktree]);
  const lock = join(repo, ".git", "orca-dispatch-example.lock");
  assert.match(revisionState("check", worktree, "request-1").stderr, /hold the repository and slug dispatch lock/);
  mkdirSync(lock);
  assert.equal(revisionState("open", repo, "request-1", ...binding).status, 0);
  assert.equal(revisionState("open", repo, "request-1", ...binding).status, 0);
  rmdirSync(lock);

  // Architect holds the lock from checking through writing. Dispatch cannot
  // acquire it in this interval, so its cancellation follows this write.
  mkdirSync(lock);
  assert.equal(revisionState("check", repo, "request-1").status, 0);
  assert.equal(JSON.parse(revisionState("inspect", worktree).stdout).requestId, "request-1");
  assert.throws(() => mkdirSync(lock), { code: "EEXIST" });
  writeFileSync(join(worktree, "spec.md"), "completed before cancellation\n");
  rmdirSync(lock);

  // Converse ordering: after dispatch's cancellation, a resumed architect
  // session or a delayed request cannot write again.
  mkdirSync(lock);
  assert.equal(revisionState("retire", repo, "request-1", "cancelled").status, 0);
  assert.equal(revisionState("retire", repo, "request-1", "cancelled").status, 0);
  rmdirSync(lock);
  mkdirSync(lock);
  assert.match(revisionState("check", worktree, "request-1").stderr, /not current and open/);
  assert.equal(readFileSync(join(worktree, "spec.md"), "utf8"), "completed before cancellation\n");
  assert.equal(revisionState("open", repo, "request-2", ...binding).status, 0);
  assert.equal(revisionState("retire", repo, "request-2", "deferred").status, 0);
  assert.match(revisionState("open", repo, "request-1", ...binding).stderr, /already retired/);
  assert.match(revisionState("check", worktree, "request-2").stderr, /not current and open/);
  rmdirSync(lock);
});

test("cancelling a request before its write gate opens blocks a later replay", () => {
  const repo = newRepo("cancel before open");
  const lock = join(repo, ".git", "orca-dispatch-example.lock");
  mkdirSync(lock);
  assert.equal(revisionState("retire", repo, "never-sent", "cancelled").status, 0);
  assert.deepEqual(JSON.parse(revisionState("inspect", repo).stdout), { requestId: "never-sent", status: "cancelled" });
  assert.match(revisionState("open", repo, "never-sent", "a".repeat(64), "b".repeat(40)).stderr, /already retired/);
  rmdirSync(lock);
});

test("architect rechecks workflow and integration drift before writing, and can return a committed revision", () => {
  const repo = newRepo("revision drift");
  const binding = revisionBase(repo);
  const lock = join(repo, ".git", "orca-dispatch-example.lock");
  mkdirSync(lock);
  assert.equal(revisionState("open", repo, "request-1", ...binding).status, 0);
  assert.equal(revisionState("check", repo, "request-1").status, 0);

  const workflow = join(repo, workflowPath);
  const source = readFileSync(workflow, "utf8");
  writeFileSync(workflow, source + "\n");
  assert.match(revisionState("check", repo, "request-1").stderr, /workflow configuration drifted/);
  writeFileSync(workflow, source);
  writeFileSync(join(repo, "spec.md"), "approved design\n");
  commitAll(repo, "publish approved revision");
  const head = git(repo, ["rev-parse", "HEAD"]).trim();
  assert.match(revisionState("check", repo, "request-1").stderr, /integration tip differs/);
  assert.match(revisionState("open", repo, "request-1", binding[0], head).stderr, /cannot change an open revision request binding/);
  assert.equal(revisionState("check-return", repo, "request-1", head).status, 0);
  assert.match(revisionState("check-return", repo, "request-1", binding[1]).stderr, /integration tip differs/);

  git(repo, ["checkout", "-b", "ticket/other"]);
  assert.match(revisionState("check-return", repo, "request-1", head).stderr, /requires the integration branch checkout/);
  rmdirSync(lock);
});

test("one owner cancellation survives lock contention and is consumed after release", async () => {
  const repo = newRepo("queued cancellation");
  const binding = revisionBase(repo);
  const lock = join(repo, ".git", "orca-dispatch-example.lock");
  mkdirSync(lock);
  assert.equal(revisionState("open", repo, "request-1", ...binding).status, 0);
  const args = ["request-1", "item-1", "blocker-1", "owner-message-1"];
  assert.equal(revisionState("queue-cancel", repo, ...args).status, 0);
  assert.equal(JSON.parse(revisionState("wait-lock", repo, "10").stdout).acquired, false);
  assert.match(revisionState("check", repo, "request-1").stderr, /pending cancellation/);
  assert.match(revisionState("check-return", repo, "request-1", binding[1]).stderr, /pending cancellation/);
  assert.match(revisionState("retire", repo, "request-1", "completed").stderr, /pending cancellation/);

  const waiter = spawn(process.execPath, [revisionRunner, "wait-lock", repo, "example", "5000"]);
  const chunks = [];
  waiter.stdout.on("data", (chunk) => chunks.push(chunk));
  const acquired = new Promise((resolve, reject) => {
    waiter.on("error", reject);
    waiter.on("close", (status) => status === 0 ? resolve(JSON.parse(Buffer.concat(chunks))) : reject(new Error(`wait-lock exited ${status}`)));
  });
  await delay(150);
  rmdirSync(lock);
  assert.equal((await acquired).acquired, true);
  assert.deepEqual(JSON.parse(revisionState("pending-cancel", repo, "request-1").stdout), {
    requestId: args[0], itemId: args[1], blockerEventId: args[2], ownerDecisionRef: args[3],
  });
  assert.equal(revisionState("retire", repo, "request-1", "cancelled").status, 0);
  assert.equal(JSON.parse(revisionState("inspect", repo).stdout).status, "cancelled");
  rmdirSync(lock);
});
