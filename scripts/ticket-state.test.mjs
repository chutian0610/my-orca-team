import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const root = mkdtempSync(join(tmpdir(), "orca-ticket-state-"));
after(() => rmSync(root, { recursive: true, force: true }));
const runner = new URL("../skills/orca-team-workflow-dispatch/scripts/ticket-state.mjs", import.meta.url).pathname;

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
  git(repo, ["init", "--initial-branch", "integrations/example"]);
  git(repo, ["config", "user.name", "Ticket State Test"]);
  git(repo, ["config", "user.email", "ticket-state@example.test"]);
  writeFileSync(join(repo, ".orca/example/issues/01-example.md"), "# 01\n\nTicket: 01-example\nStatus: ready-for-agent\nRework attempts: 0\n");
  writeFileSync(join(repo, "code.txt"), "start\n");
  commitAll(repo, "initial ticket graph");
  return repo;
}

function ticketState(repo, args) {
  const result = spawnSync(process.execPath, [runner, "commit-status", ...args], { encoding: "utf8" });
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

  const reopened = ticketState(repo, statusArgs(repo, "done", "in-progress"));
  assert.equal(reopened.status, 0);
  const blocked = ticketState(repo, statusArgs(repo, "in-progress", "blocked"));
  assert.equal(blocked.status, 0);
  assertClean(repo);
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
