import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const root = mkdtempSync(join(tmpdir(), "orca-status-mirror-"));
after(() => rmSync(root, { recursive: true, force: true }));
const runner = new URL("../skills/orca-team-workflow-dispatch/scripts/status-mirror.mjs", import.meta.url).pathname;
const source = "github:example/project#123";

function git(repo, args) {
  const result = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || `git ${args.join(" ")} failed`);
  return result.stdout.trim();
}

function commitAll(repo, message) {
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", message]);
}

function lock(repo, slug, action) {
  const path = join(git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]), `orca-dispatch-${slug}.lock`);
  mkdirSync(path, { recursive: true });
  try {
    return action();
  } finally {
    rmSync(path, { recursive: true, force: true });
  }
}

function run(args, env = {}) {
  const result = spawnSync(process.execPath, [runner, ...args], {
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

function newRepo(key) {
  const repo = join(root, key);
  mkdirSync(join(repo, ".orca/docs"), { recursive: true });
  mkdirSync(join(repo, ".orca/intake"), { recursive: true });
  git(repo, ["init", "--initial-branch", "main"]);
  git(repo, ["config", "user.name", "Status Mirror Test"]);
  git(repo, ["config", "user.email", "status-mirror@example.test"]);
  writeFileSync(join(repo, ".orca/docs/orca-setup.json"), JSON.stringify({
    status: "complete",
    handoffProtocolVersion: 5,
    issueTracker: "local",
  }));
  writeFileSync(join(repo, ".orca/intake/2026-12-31-dark-mode.md"), [
    "# intake",
    "",
    "Source: external:github",
    `External Source: ${source}`,
    "External URL: https://github.com/example/project/issues/123",
    "",
  ].join("\n"));
  writeFileSync(join(repo, "start.txt"), "start\n");
  commitAll(repo, "base");
  return repo;
}

function makeProvider(key) {
  const provider = join(root, `${key}.mjs`);
  writeFileSync(provider, [
    "#!/usr/bin/env node",
    "const args = process.argv.slice(2);",
    "if (process.env.STATUS_MIRROR_PROVIDER_FAIL === '1') process.exit(2);",
    "const [, , , owner, repository, issue, projection, eventId, localCommit, decisionRef] = args;",
    "process.stdout.write(JSON.stringify({",
    "  source: `github:${owner}/${repository}#${issue}`,",
    "  projection,",
    "  externalState: projection === 'done' ? 'closed' : 'open',",
    "  evidence: `${projection}:${eventId}:${localCommit}:${decisionRef}`,",
    "}));",
    "",
  ].join("\n"));
  chmodSync(provider, 0o755);
  return provider;
}

function prepareAwaiting(repo, eventId, base, head) {
  return lock(repo, "example", () => run([
    "prepare", repo, "example",
    "--event-id", eventId,
    "--projection", "awaiting-owner-review",
    "--source", source,
    "--review-id", "review-1",
    "--base-sha", base,
    "--head-sha", head,
  ]));
}

function sync(repo, provider, eventId, env = {}) {
  return lock(repo, "example", () => run([
    "sync", repo, "example",
    "--event-id", eventId,
    "--provider-command", provider,
  ], env));
}

test("awaiting-owner-review projection is prepared, synced and retried idempotently", () => {
  const repo = newRepo("awaiting");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "approved integration\n");
  commitAll(repo, "final spec head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  const provider = makeProvider("awaiting-provider");

  const prepared = prepareAwaiting(repo, "final-spec-event-1", base, head);
  assert.equal(prepared.status, 0, JSON.stringify(prepared.output));
  assert.equal(prepared.output.action, "prepared");
  assert.equal(prepared.output.record.status, "prepared");
  const preparedAgain = prepareAwaiting(repo, "final-spec-event-1", base, head);
  assert.equal(preparedAgain.output.action, "existing");

  const synced = sync(repo, provider, "final-spec-event-1");
  assert.equal(synced.status, 0, JSON.stringify(synced.output));
  assert.equal(synced.output.record.status, "synced");
  assert.match(synced.output.record.providerEvidence, /^awaiting-owner-review:final-spec-event-1:/);
  const retried = sync(repo, provider, "final-spec-event-1");
  assert.equal(retried.output.action, "existing");
  assert.equal(retried.output.record.providerEvidence, synced.output.record.providerEvidence);
});

test("provider failure remains pending without changing local authority and can retry", () => {
  const repo = newRepo("pending");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "approved integration\n");
  commitAll(repo, "final spec head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  const provider = makeProvider("pending-provider");
  const intake = join(repo, ".orca/intake/2026-12-31-dark-mode.md");
  const intakeBefore = readFileSync(intake, "utf8");

  assert.equal(prepareAwaiting(repo, "final-spec-event-pending", base, head).status, 0);
  const failed = sync(repo, provider, "final-spec-event-pending", { STATUS_MIRROR_PROVIDER_FAIL: "1" });
  assert.equal(failed.status, 1);
  assert.equal(failed.output.ok, false);
  const inspect = lock(repo, "example", () => run(["inspect", repo, "example", "--event-id", "final-spec-event-pending"]));
  assert.equal(inspect.output.records[0].status, "pending");
  assert.equal(inspect.output.records[0].attempts, 1);
  assert.equal(readFileSync(intake, "utf8"), intakeBefore);

  const retried = sync(repo, provider, "final-spec-event-pending");
  assert.equal(retried.status, 0);
  assert.equal(retried.output.record.status, "synced");
  assert.equal(retried.output.record.attempts, 2);
});

test("done projection binds a verified default-branch merge and approval", () => {
  const repo = newRepo("done");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "approved integration\n");
  commitAll(repo, "final spec head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "main"]);
  git(repo, ["merge", "--no-ff", "-m", "Merge approved integration", head]);
  const mergeCommit = git(repo, ["rev-parse", "HEAD"]);
  const provider = makeProvider("done-provider");

  const prepared = lock(repo, "example", () => run([
    "prepare", repo, "example",
    "--event-id", "owner-approved-event-1",
    "--projection", "done",
    "--source", source,
    "--review-id", "review-1",
    "--base-sha", base,
    "--head-sha", head,
    "--merge-commit", mergeCommit,
    "--approval", "orca-owner-msg-123",
  ]));
  assert.equal(prepared.status, 0, JSON.stringify(prepared.output));
  assert.equal(prepared.output.record.localCommit, mergeCommit);

  const synced = sync(repo, provider, "owner-approved-event-1");
  assert.equal(synced.status, 0, JSON.stringify(synced.output));
  assert.equal(synced.output.record.status, "synced");
  assert.equal(synced.output.record.providerEvidence, "done:owner-approved-event-1:" + mergeCommit + ":orca-owner-msg-123");
});

test("done rejects an ordinary commit that is not a two-parent merge", () => {
  const repo = newRepo("reject-done");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "approved integration\n");
  commitAll(repo, "final spec head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "main"]);
  writeFileSync(join(repo, "ordinary.txt"), "not a merge\n");
  commitAll(repo, "ordinary default branch commit");
  const ordinary = git(repo, ["rev-parse", "HEAD"]);

  const rejected = lock(repo, "example", () => run([
    "prepare", repo, "example",
    "--event-id", "owner-approved-event-bad",
    "--projection", "done",
    "--source", source,
    "--review-id", "review-1",
    "--base-sha", base,
    "--head-sha", head,
    "--merge-commit", ordinary,
    "--approval", "orca-owner-msg-123",
  ]));
  assert.equal(rejected.status, 1);
  assert.match(rejected.output.error, /second parent/);
});

test("preparation requires a clean worktree and the dispatch lock", () => {
  const repo = newRepo("guards");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "approved integration\n");
  commitAll(repo, "final spec head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  const noLock = run([
    "prepare", repo, "example",
    "--event-id", "final-spec-event-lock",
    "--projection", "awaiting-owner-review",
    "--source", source,
    "--review-id", "review-1",
    "--base-sha", base,
    "--head-sha", head,
  ]);
  assert.equal(noLock.status, 1);
  assert.match(noLock.output.error, /dispatch lock/);

  git(repo, ["checkout", "integrations/example"]);
  writeFileSync(join(repo, "dirty.txt"), "dirty\n");
  const dirty = lock(repo, "example", () => run([
    "prepare", repo, "example",
    "--event-id", "final-spec-event-dirty",
    "--projection", "awaiting-owner-review",
    "--source", source,
    "--review-id", "review-1",
    "--base-sha", base,
    "--head-sha", head,
  ]));
  assert.equal(dirty.status, 1);
  assert.match(dirty.output.error, /clean worktree/);
});
