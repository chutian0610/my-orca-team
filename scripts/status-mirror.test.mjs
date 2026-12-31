import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const root = mkdtempSync(join(tmpdir(), "orca-status-mirror-"));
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
  writeFileSync(join(repo, ".orca/intake/2026-12-31-example.md"), [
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

function prepareAwaiting(repo, eventId, base, head, reviewId = "review-1") {
  return lock(repo, "example", () => run([
    "prepare", repo, "example",
    "--event-id", eventId,
    "--projection", "awaiting-owner-review",
    "--source", source,
    "--review-id", reviewId,
    "--base-sha", base,
    "--head-sha", head,
  ]));
}

function prepareDone(repo, arguments_ = []) {
  return lock(repo, "example", () => run(["prepare", repo, "example", ...arguments_]));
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
  assert.equal(prepared.output.record.intake, ".orca/intake/2026-12-31-example.md");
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

test("mirror rejects another feature's pointer and reviewed head before calling a provider", () => {
  const repo = newRepo("cross-feature");
  const otherSource = "github:example/project#456";
  writeFileSync(join(repo, ".orca/intake/2026-12-31-other.md"), `# Other\n\nExternal Source: ${otherSource}\n`);
  commitAll(repo, "adopt a separate feature");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["branch", "integrations/other", base]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "example implementation\n");
  commitAll(repo, "review example feature");
  const head = git(repo, ["rev-parse", "HEAD"]);
  const options = ["--event-id", "cross-feature-event", "--projection", "awaiting-owner-review",
    "--source", otherSource, "--review-id", "review-1", "--base-sha", base, "--head-sha", head];

  const wrongPointer = lock(repo, "example", () => run(["prepare", repo, "example", ...options]));
  assert.equal(wrongPointer.status, 1);
  assert.match(wrongPointer.output.error, /2026-12-31-example\.md.*does not contain the bound External Source/);
  const wrongHead = lock(repo, "other", () => run(["prepare", repo, "other", ...options]));
  assert.equal(wrongHead.status, 1);
  assert.match(wrongHead.output.error, /integrations\/other does not point to the reviewed head/);

  const prepared = prepareAwaiting(repo, "legacy-mirror", base, head);
  assert.equal(prepared.status, 0);
  const { intake, ...legacyRecord } = prepared.output.record;
  const ledger = join(repo, ".git/orca-status-mirrors/example.json");
  writeFileSync(ledger, JSON.stringify([{ ...legacyRecord, source: otherSource }]));
  const rejected = sync(repo, makeProvider("unneeded-provider"), legacyRecord.eventId);
  assert.equal(rejected.status, 1);
  assert.match(rejected.output.error, /does not contain the bound External Source/);
  assert.equal(JSON.parse(readFileSync(ledger, "utf8"))[0].status, "pending");
});

test("provider failure remains pending without changing local authority and can retry", () => {
  const repo = newRepo("pending");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "approved integration\n");
  commitAll(repo, "final spec head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  const provider = makeProvider("pending-provider");
  const intake = join(repo, ".orca/intake/2026-12-31-example.md");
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

test("a pending owner-review projection cannot sync after the integration tip advances", () => {
  const repo = newRepo("awaiting-drift");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "reviewed implementation\n");
  commitAll(repo, "first review head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  const provider = makeProvider("awaiting-drift-provider");
  const eventId = "final-spec-before-drift";
  assert.equal(prepareAwaiting(repo, eventId, base, head).status, 0);
  assert.equal(sync(repo, provider, eventId, { STATUS_MIRROR_PROVIDER_FAIL: "1" }).status, 1);

  writeFileSync(join(repo, "feature.txt"), "updated implementation\n");
  commitAll(repo, "new review required");
  const retried = sync(repo, provider, eventId);
  assert.equal(retried.status, 1);
  assert.match(retried.output.error, /integrations\/example does not point to the reviewed head/);
  const record = lock(repo, "example", () =>
    run(["inspect", repo, "example", "--event-id", eventId])).output.records[0];
  assert.equal(record.status, "pending");
  assert.equal(record.providerEvidence, null);
  assert.equal(record.attempts, 2);
});

test("done projection binds a verified merge and approval after the default branch advances", () => {
  const repo = newRepo("done");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "approved integration\n");
  commitAll(repo, "final spec head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "main"]);
  git(repo, ["merge", "--no-ff", "-m", "Merge approved integration", head]);
  const mergeCommit = git(repo, ["rev-parse", "HEAD"]);
  writeFileSync(join(repo, "later.txt"), "later delivery\n");
  commitAll(repo, "later delivery");
  git(repo, ["branch", "-d", "integrations/example"]);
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
    "--default-ref", "refs/heads/main",
  ]));
  assert.equal(prepared.status, 0, JSON.stringify(prepared.output));
  assert.equal(prepared.output.record.localCommit, mergeCommit);
  assert.equal(prepared.output.record.defaultRef, "refs/heads/main");
  const preparedAgain = prepareDone(repo, [
    "--event-id", "owner-approved-event-1",
    "--projection", "done",
    "--source", source,
    "--review-id", "review-1",
    "--base-sha", base,
    "--head-sha", head,
    "--merge-commit", mergeCommit,
    "--approval", "orca-owner-msg-123",
    "--default-ref", "refs/heads/main",
  ]);
  assert.equal(preparedAgain.status, 0, JSON.stringify(preparedAgain.output));
  assert.equal(preparedAgain.output.action, "existing");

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
    "--default-ref", "refs/heads/main",
  ]));
  assert.equal(rejected.status, 1);
  assert.match(rejected.output.error, /second parent/);
});

test("sync re-verifies the bound merge on the default branch's first-parent history", () => {
  const repo = newRepo("sync-reverify");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "approved integration\n");
  commitAll(repo, "final spec head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "main"]);
  git(repo, ["merge", "--no-ff", "-m", "Merge approved integration", head]);
  const mergeCommit = git(repo, ["rev-parse", "HEAD"]);
  const eventId = "owner-approved-event-reverify";
  const prepared = prepareDone(repo, [
    "--event-id", eventId, "--projection", "done", "--source", source,
    "--review-id", "review-1", "--base-sha", base, "--head-sha", head,
    "--merge-commit", mergeCommit, "--approval", "orca-owner-msg-123",
    "--default-ref", "refs/heads/main",
  ]);
  assert.equal(prepared.status, 0, JSON.stringify(prepared.output));
  const provider = makeProvider("reverify-provider");

  git(repo, ["reset", "--hard", "HEAD^"]);
  const drifted = sync(repo, provider, eventId);
  assert.equal(drifted.status, 1);
  assert.match(drifted.output.error, /first-parent history/);
  const pending = lock(repo, "example", () => run(["inspect", repo, "example", "--event-id", eventId]));
  assert.equal(pending.output.records[0].status, "pending");
  assert.equal(pending.output.records[0].attempts, 1);
  assert.equal(pending.output.records[0].providerEvidence, null);

  writeFileSync(join(repo, "other.txt"), "unrelated default branch work\n");
  commitAll(repo, "unrelated delivery");
  git(repo, ["merge", "--no-ff", "-m", "merge staging delivery", mergeCommit]);
  const secondParent = sync(repo, provider, eventId);
  assert.equal(secondParent.status, 1);
  assert.match(secondParent.output.error, /first-parent history/);

  git(repo, ["reset", "--hard", mergeCommit]);
  writeFileSync(join(repo, "later.txt"), "later default branch work\n");
  commitAll(repo, "later default branch work");
  const synced = sync(repo, provider, eventId);
  assert.equal(synced.status, 0, JSON.stringify(synced.output));
  assert.equal(synced.output.record.status, "synced");
  assert.equal(synced.output.record.attempts, 3);
});

test("done requires the exact reviewed parents and bound default branch checkout", () => {
  const repo = newRepo("done-binding");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "approved integration\n");
  commitAll(repo, "final spec head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "main"]);
  writeFileSync(join(repo, "drift.txt"), "default drift\n");
  commitAll(repo, "unexpected default base");
  const unexpectedBase = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["merge", "--no-ff", "-m", "Merge from unexpected base", head]);
  const unexpectedMerge = git(repo, ["rev-parse", "HEAD"]);
  const metadata = [
    "--projection", "done", "--source", source, "--review-id", "review-1",
    "--head-sha", head, "--approval", "orca-owner-msg-123",
  ];
  const wrongBase = prepareDone(repo, [
    "--event-id", "done-wrong-base", "--base-sha", base,
    "--merge-commit", unexpectedMerge, "--default-ref", "refs/heads/main", ...metadata,
  ]);
  assert.equal(wrongBase.status, 1);
  assert.match(wrongBase.output.error, /first parent/);
  git(repo, ["checkout", "-b", "candidate-main", base]);
  git(repo, ["merge", "--no-ff", "-m", "Merge reviewed head", head]);
  const mergeCommit = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["branch", "mirror-tip", mergeCommit]);
  const wrongRef = prepareDone(repo, [
    "--event-id", "done-wrong-ref", "--base-sha", base,
    "--merge-commit", mergeCommit, "--default-ref", "refs/heads/main", ...metadata,
  ]);
  assert.equal(wrongRef.status, 1);
  assert.match(wrongRef.output.error, /bound default branch/);
  git(repo, ["checkout", "-b", "integrations/mirror"]);
  git(repo, ["reset", "--hard", mergeCommit]);
  const wrongCheckout = prepareDone(repo, [
    "--event-id", "done-wrong-checkout", "--base-sha", base,
    "--merge-commit", mergeCommit, "--default-ref", "refs/heads/mirror-tip", ...metadata,
  ]);
  assert.equal(wrongCheckout.status, 1);
  assert.match(wrongCheckout.output.error, /bound default branch checkout/);
});

test("done preparation requires a refs/heads default ref", () => {
  const repo = newRepo("done-ref");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "approved integration\n");
  commitAll(repo, "final spec head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "main"]);
  git(repo, ["merge", "--no-ff", "-m", "Merge approved integration", head]);
  const mergeCommit = git(repo, ["rev-parse", "HEAD"]);
  const arguments_ = [
    "--projection", "done", "--source", source, "--review-id", "review-1",
    "--base-sha", base, "--head-sha", head, "--merge-commit", mergeCommit,
    "--approval", "orca-owner-msg-123",
  ];
  const missing = prepareDone(repo, ["--event-id", "done-missing-ref", ...arguments_]);
  assert.equal(missing.status, 1);
  assert.match(missing.output.error, /--default-ref/);
  const relative = prepareDone(repo, ["--event-id", "done-relative-ref", ...arguments_, "--default-ref", "main"]);
  assert.equal(relative.status, 1);
  assert.match(relative.output.error, /refs\/heads branch/);
});

test("a newer same-source projection supersedes the older projection", () => {
  const repo = newRepo("supersede");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "approved integration\n");
  commitAll(repo, "final spec head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  const provider = makeProvider("supersede-provider");
  const older = prepareAwaiting(repo, "final-spec-event-older", base, head);
  assert.equal(older.status, 0, JSON.stringify(older.output));
  git(repo, ["checkout", "main"]);
  git(repo, ["merge", "--no-ff", "-m", "Merge approved integration", head]);
  const mergeCommit = git(repo, ["rev-parse", "HEAD"]);
  const newer = prepareDone(repo, [
    "--event-id", "owner-approved-event-newer", "--projection", "done", "--source", source,
    "--review-id", "review-1", "--base-sha", base, "--head-sha", head,
    "--merge-commit", mergeCommit, "--approval", "orca-owner-msg-123",
    "--default-ref", "refs/heads/main",
  ]);
  assert.equal(newer.status, 0, JSON.stringify(newer.output));
  const rejected = sync(repo, provider, "final-spec-event-older");
  assert.equal(rejected.status, 1);
  assert.match(rejected.output.error, /superseded/);
  const synced = sync(repo, provider, "owner-approved-event-newer");
  assert.equal(synced.status, 0, JSON.stringify(synced.output));
  assert.equal(synced.output.record.status, "synced");
});

test("a new review supersedes a pending review of the same commit pair", () => {
  const repo = newRepo("same-pair-review");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "approved integration\n");
  commitAll(repo, "final spec head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  const provider = makeProvider("same-pair-review-provider");
  const first = prepareAwaiting(repo, "event-from-review-1", base, head);
  assert.equal(first.status, 0, JSON.stringify(first.output));
  assert.equal(sync(repo, provider, "event-from-review-1", { STATUS_MIRROR_PROVIDER_FAIL: "1" }).status, 1);
  const duplicate = prepareAwaiting(repo, "different-event-for-review-1", base, head);
  assert.equal(duplicate.status, 1);
  assert.match(duplicate.output.error, /already bound/);

  const second = prepareAwaiting(repo, "event-from-review-2", base, head, "review-2");
  assert.equal(second.status, 0, JSON.stringify(second.output));
  const superseded = sync(repo, provider, "event-from-review-1");
  assert.equal(superseded.status, 1);
  assert.match(superseded.output.error, /superseded/);
  const synced = sync(repo, provider, "event-from-review-2");
  assert.equal(synced.status, 0, JSON.stringify(synced.output));
  assert.equal(synced.output.record.reviewId, "review-2");
  assert.match(synced.output.record.providerEvidence, /:event-from-review-2:.*:review-2$/);
});

test("done is terminal and rejects a delayed owner-review projection", () => {
  const repo = newRepo("terminal-done");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "approved integration\n");
  commitAll(repo, "final spec head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "main"]);
  git(repo, ["merge", "--no-ff", "-m", "Merge approved integration", head]);
  const mergeCommit = git(repo, ["rev-parse", "HEAD"]);
  const preparedDone = prepareDone(repo, [
    "--event-id", "owner-approved-event-terminal", "--projection", "done", "--source", source,
    "--review-id", "review-1", "--base-sha", base, "--head-sha", head,
    "--merge-commit", mergeCommit, "--approval", "orca-owner-msg-123",
    "--default-ref", "refs/heads/main",
  ]);
  assert.equal(preparedDone.status, 0, JSON.stringify(preparedDone.output));
  git(repo, ["checkout", "integrations/example"]);
  const rejected = prepareDone(repo, [
    "--event-id", "final-spec-event-delayed", "--projection", "awaiting-owner-review",
    "--source", source, "--review-id", "review-2", "--base-sha", base,
    "--head-sha", head,
  ]);
  assert.equal(rejected.status, 1);
  assert.match(rejected.output.error, /done projection is terminal/);
});

test("provider commands cannot use relative slash paths or parent traversal", () => {
  const repo = newRepo("provider-path");
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-b", "integrations/example"]);
  writeFileSync(join(repo, "feature.txt"), "approved integration\n");
  commitAll(repo, "final spec head");
  const head = git(repo, ["rev-parse", "HEAD"]);
  assert.equal(prepareAwaiting(repo, "final-spec-event-path", base, head).status, 0);
  for (const provider of ["./provider.mjs", "scripts/provider.mjs", "../provider.mjs"]) {
    const rejected = sync(repo, provider, "final-spec-event-path");
    assert.equal(rejected.status, 1);
    assert.match(rejected.output.error, /PATH command or an absolute executable path/);
  }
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
