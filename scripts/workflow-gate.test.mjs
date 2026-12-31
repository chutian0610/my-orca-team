import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const root = mkdtempSync(join(tmpdir(), "orca-workflow-gate-"));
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
const runner = new URL("../skills/orca-team-workflow-gate/scripts/gate.mjs", import.meta.url).pathname;
const setupGate = {
  status: "complete",
  handoffProtocolVersion: 5,
  workflowConfig: ".orca/docs/orca-workflow.json",
  issueTracker: "local",
  issueTrackerConfig: {},
  requiredSkills: ["orca-team-workflow-event", "orca-team-workflow-dispatch", "orca-team-workflow-gate"],
};

function git(repo, args) {
  return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
}

function commitAll(repo, message) {
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", message]);
}

function newRepo(key) {
  const repo = join(root, key);
  mkdirSync(join(repo, ".orca/docs"), { recursive: true });
  git(repo, ["init", "--initial-branch", "main"]);
  git(repo, ["config", "user.name", "Gate Test"]);
  git(repo, ["config", "user.email", "gate@example.test"]);
  for (const path of [
    "AGENTS.md",
    ".orca/docs/issue-tracker.md",
    ".orca/docs/triage-labels.md",
    ".orca/docs/domain.md",
    ".orca/docs/orca-team.md",
    ".orca/docs/orca-workflow.json",
  ]) {
    writeFileSync(join(repo, path), `${key}: ${path}\n`);
  }
  writeFileSync(join(repo, ".orca/docs/orca-setup.json"), `${JSON.stringify(setupGate, null, 2)}\n`);
  return repo;
}

function gate(command, args) {
  const result = spawnSync(process.execPath, [runner, command, ...args], { encoding: "utf8" });
  if (result.stdout.trim()) return { status: result.status, output: JSON.parse(result.stdout) };
  const stderr = result.stderr.trim();
  let output;
  try {
    output = JSON.parse(stderr);
  } catch {
    output = { error: stderr };
  }
  return { status: result.status, output };
}

test("setup-contract accepts a complete committed contract and rejects drift", () => {
  const repo = newRepo("setup");
  commitAll(repo, "initial contract");
  const passed = gate("setup-contract", ["--repo", repo]);
  assert.equal(passed.status, 0);
  assert.equal(passed.output.ok, true);

  writeFileSync(join(repo, "AGENTS.md"), "# drifted\n");
  const failed = gate("setup-contract", ["--repo", repo]);
  assert.equal(failed.status, 1);
  assert.equal(failed.output.failures.some((failure) => failure.id === "path-clean"), true);
  assert.equal(failed.output.failures.some((failure) => failure.id === "owner-commit-required"), true);
  assert.ok(failed.output.failures.at(-1).evidence.commands.some((command) => command.includes("AGENTS.md")));
});

test("implementation-workbench requires local ticket artifacts at HEAD", () => {
  const repo = newRepo("workbench");
  mkdirSync(join(repo, ".orca/intake"), { recursive: true });
  mkdirSync(join(repo, ".orca/example/spec"), { recursive: true });
  mkdirSync(join(repo, ".orca/example/issues"), { recursive: true });
  writeFileSync(join(repo, ".orca/intake/example.md"), "intake\n");
  writeFileSync(join(repo, ".orca/example/spec/example.md"), "spec\n");
  writeFileSync(join(repo, ".orca/example/issues/01-example.md"), "ticket\n");
  commitAll(repo, "implementation workbench");

  mkdirSync(join(repo, ".orca/docs/adr"), { recursive: true });
  writeFileSync(join(repo, ".orca/docs/adr/0001-example.md"), "decision\n");
  commitAll(repo, "adr");
  const args = ["--repo", repo, "--intake", ".orca/intake/example.md", "--spec", ".orca/example/spec/example.md",
    "--slug", "example", "--tickets-dir", ".orca/example/issues"];
  const passed = gate("implementation-workbench", args);
  assert.equal(passed.status, 0);
  assert.equal(passed.output.gate, "implementation-workbench");

  writeFileSync(join(repo, ".orca/docs/adr/0001-example.md"), "drifted decision\n");
  const adrFailed = gate("implementation-workbench", args);
  assert.equal(adrFailed.status, 1);
  assert.ok(JSON.stringify(adrFailed.output).includes(".orca/docs/adr/0001-example.md"));
  writeFileSync(join(repo, ".orca/docs/adr/0001-example.md"), "decision\n");

  writeFileSync(join(repo, ".orca/example/issues/02-example.md"), "late ticket\n");
  const failed = gate("implementation-workbench", args);
  assert.equal(failed.status, 1);
  assert.ok(JSON.stringify(failed.output).includes("02-example.md"));
});

test("workflow gates reject legacy docs/adr until setup migrates it", () => {
  const repo = newRepo("legacy-adr");
  mkdirSync(join(repo, ".orca/docs/adr"), { recursive: true });
  mkdirSync(join(repo, "docs/adr"), { recursive: true });
  writeFileSync(join(repo, ".orca/docs/adr/0001-example.md"), "new authority\n");
  writeFileSync(join(repo, "docs/adr/0001-example.md"), "legacy authority\n");
  commitAll(repo, "adr layouts");

  const setupFailed = gate("setup-contract", ["--repo", repo]);
  assert.equal(setupFailed.status, 1);
  assert.equal(setupFailed.output.failures.some((failure) => failure.id === "adr-layout"), true);

  mkdirSync(join(repo, ".orca/intake"), { recursive: true });
  mkdirSync(join(repo, ".orca/example/spec"), { recursive: true });
  mkdirSync(join(repo, ".orca/example/issues"), { recursive: true });
  writeFileSync(join(repo, ".orca/intake/example.md"), "intake\n");
  writeFileSync(join(repo, ".orca/example/spec/example.md"), "spec\n");
  writeFileSync(join(repo, ".orca/example/issues/01-example.md"), "ticket\n");
  commitAll(repo, "workbench");
  const workbenchFailed = gate("implementation-workbench", [
    "--repo", repo, "--intake", ".orca/intake/example.md", "--spec", ".orca/example/spec/example.md", "--slug", "example",
    "--tickets-dir", ".orca/example/issues",
  ]);
  assert.equal(workbenchFailed.status, 1);
  assert.equal(workbenchFailed.output.failures.some((failure) => failure.id === "adr-layout"), true);
});

test("implementation-workbench binds the intake, spec and tickets paths to the envelope slug", () => {
  const repo = newRepo("workbench-binding");
  mkdirSync(join(repo, ".orca/intake"), { recursive: true });
  mkdirSync(join(repo, ".orca/other/spec"), { recursive: true });
  mkdirSync(join(repo, ".orca/other/issues"), { recursive: true });
  writeFileSync(join(repo, ".orca/intake/other.md"), "intake\n");
  writeFileSync(join(repo, ".orca/other/spec/other.md"), "spec\n");
  writeFileSync(join(repo, ".orca/other/issues/01-other.md"), "ticket\n");
  commitAll(repo, "other feature workbench");
  for (const [args, expected] of [
    [["--intake", ".orca/intake/example.md", "--spec", ".orca/other/spec/other.md", "--slug", "example", "--tickets-dir", ".orca/example/issues"], /--spec must be a file inside \.orca\/example\/spec\//],
    [["--intake", ".orca/intake/example.md", "--spec", ".orca/example/spec/../other/spec/other.md", "--slug", "example", "--tickets-dir", ".orca/example/issues"], /must be a repository-relative artifact path/],
    [["--intake", ".orca/intake/other.md", "--spec", ".orca/other/spec/other.md", "--slug", "other", "--tickets-dir", ".orca/intake"], /--tickets-dir must be \.orca\/other\/issues/],
    [["--intake", ".orca/intake/2026-12-31-another.md", "--spec", ".orca/other/spec/other.md", "--slug", "other", "--tickets-dir", ".orca/other/issues"], /--intake must name the .+ file for other/],
  ]) {
    const rejected = gate("implementation-workbench", ["--repo", repo, ...args]);
    assert.equal(rejected.status, 1, JSON.stringify(rejected.output));
    assert.match(rejected.output.error, expected);
  }

  writeFileSync(join(repo, ".orca/docs/orca-setup.json"), JSON.stringify({ ...setupGate, handoffProtocolVersion: 4 }));
  commitAll(repo, "legacy protocol gate");
  const legacy = gate("implementation-workbench", [
    "--repo", repo, "--intake", ".orca/intake/other.md", "--spec", ".orca/other/spec/other.md", "--slug", "other", "--tickets-dir", ".orca/other/issues",
  ]);
  assert.equal(legacy.status, 1);
  assert.match(legacy.output.error, /complete protocol-5 local setup gate/);
});

test("implementation-workbench requires the named intake and tolerates unrelated drafts", () => {
  const repo = newRepo("workbench-intake");
  const intake = ".orca/intake/2026-12-31-example.md";
  const spec = ".orca/example/spec/example.md";
  const ticketsDir = ".orca/example/issues";
  for (const [file, content] of [[spec, "spec"], [`${ticketsDir}/01-example.md`, "ticket"], [".orca/intake/2026-12-31-other.md", "other"]]) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), `${content}\n`);
  }
  commitAll(repo, "other intake and current workbench");
  const args = ["--repo", repo, "--slug", "example", "--spec", spec, "--tickets-dir", ticketsDir];
  assert.match(gate("implementation-workbench", args).output.error, /missing required option: --intake/);
  const boundArgs = [...args, "--intake", intake];
  const missing = gate("implementation-workbench", boundArgs);
  assert.equal(missing.status, 1);
  assert.equal(missing.output.failures[0].evidence.path, intake);

  writeFileSync(join(repo, intake), "current feature\n");
  assert.equal(gate("implementation-workbench", boundArgs).status, 1);
  commitAll(repo, "current intake");
  writeFileSync(join(repo, ".orca/intake/2026-12-31-draft.md"), "unrelated draft\n");
  const passed = gate("implementation-workbench", boundArgs);
  assert.equal(passed.status, 0, JSON.stringify(passed.output));
  assert.deepEqual(passed.output.paths, [intake, spec, ticketsDir].sort());
});

test("implementation-workbench requires the committed spec to be a regular file", () => {
  const repo = newRepo("workbench-spec-file");
  const intake = ".orca/intake/example.md";
  const spec = ".orca/example/spec/example.md";
  const ticketsDir = ".orca/example/issues";
  for (const [file, content] of [[intake, "intake"], [`${spec}/nested.md`, "nested"], [`${ticketsDir}/01-example.md`, "ticket"]]) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), `${content}\n`);
  }
  commitAll(repo, "spec path is a directory");
  const args = ["--repo", repo, "--intake", intake, "--spec", spec, "--slug", "example", "--tickets-dir", ticketsDir];
  const check = () => gate("implementation-workbench", args);
  const rejectsSpec = (result) => {
    assert.equal(result.status, 1, JSON.stringify(result.output));
    assert.ok(result.output.failures.some(({ id, evidence }) => id === "spec-file" && evidence.path === spec));
  };
  rejectsSpec(check());

  rmSync(join(repo, spec), { recursive: true });
  symlinkSync("real.md", join(repo, spec));
  writeFileSync(join(repo, ".orca/example/spec/real.md"), "actual spec\n");
  commitAll(repo, "spec path is a symlink");
  rejectsSpec(check());

  rmSync(join(repo, spec));
  writeFileSync(join(repo, spec), "actual spec\n");
  rejectsSpec(check());
  commitAll(repo, "spec path is a regular file");
  assert.equal(check().status, 0);
});

test("fixed-point verifies refs, HEAD, clean tree, ancestry and diff", () => {
  const repo = newRepo("fixed-point");
  writeFileSync(join(repo, "start.txt"), "start\n");
  commitAll(repo, "base");
  const base = git(repo, ["rev-parse", "HEAD"]).trim();
  writeFileSync(join(repo, "changed.txt"), "changed\n");
  commitAll(repo, "head");
  const head = git(repo, ["rev-parse", "HEAD"]).trim();
  git(repo, ["branch", "review-base", base]);
  git(repo, ["branch", "review-head", head]);

  const args = ["--repo", repo, "--base", base, "--head", head,
    "--base-ref", "refs/heads/review-base", "--head-ref", "refs/heads/review-head"];
  const passed = gate("fixed-point", args);
  assert.equal(passed.status, 0);
  assert.equal(passed.output.gate, "fixed-point");

  git(repo, ["update-ref", "refs/heads/review-head", base]);
  const failed = gate("fixed-point", args);
  assert.equal(failed.status, 1);
  assert.equal(failed.output.failures.some((failure) => failure.id === "ref-binding"), true);
});

test("final-spec reports survive a fixed-point recheck and approved merge from a linked worktree", () => {
  const repo = newRepo("final-report");
  commitAll(repo, "base");
  const base = git(repo, ["rev-parse", "HEAD"]).trim();
  const integration = join(root, "linked-integration");
  git(repo, ["worktree", "add", "-b", "integrations/example", integration]);
  writeFileSync(join(integration, "implementation.txt"), "implementation\n");
  commitAll(integration, "implemented feature");
  const head = git(integration, ["rev-parse", "HEAD"]).trim();
  const args = ["--repo", integration, "--base", base, "--head", head,
    "--base-ref", "refs/heads/main", "--head-ref", "refs/heads/integrations/example"];
  assert.equal(gate("fixed-point", args).status, 0);

  const reportArgs = ["--slug", "example", "--review-id", "review-1"];
  const report = gate("final-report-path", ["--repo", integration, ...reportArgs]);
  assert.equal(report.status, 0, report.output.error);
  assert.equal(report.output.path, gate("final-report-path", ["--repo", repo, ...reportArgs]).output.path);
  assert.notEqual(report.output.path, gate("final-report-path", ["--repo", integration, ...reportArgs.slice(0, -1), "review-2"]).output.path);
  mkdirSync(dirname(report.output.path), { recursive: true });
  writeFileSync(report.output.path, `Base SHA: ${base}\nHead SHA: ${head}\n`);
  assert.equal(gate("fixed-point", args).status, 0);

  const extraFile = join(integration, "draft.txt");
  writeFileSync(extraFile, "untracked work\n");
  const dirty = gate("fixed-point", args);
  assert.equal(dirty.status, 1);
  assert.ok(dirty.output.failures.some(({ id }) => id === "clean-worktree"));
  rmSync(extraFile);
  git(repo, ["merge", "--no-ff", "-m", "owner-approved merge", head]);
  assert.equal(git(repo, ["rev-parse", "HEAD^2"]).trim(), head);
  assert.equal(git(repo, ["status", "--porcelain", "--untracked-files=all"]), "");
});
