import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const root = mkdtempSync(join(tmpdir(), "orca-workflow-gate-"));
after(() => rmSync(root, { recursive: true, force: true }));
const runner = new URL("../skills/orca-team-workflow-gate/scripts/gate.mjs", import.meta.url).pathname;
const setupGate = {
  status: "complete",
  handoffProtocolVersion: 3,
  workflowConfig: "docs/agents/orca-workflow.json",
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
  mkdirSync(join(repo, "docs/agents"), { recursive: true });
  git(repo, ["init", "--initial-branch", "main"]);
  git(repo, ["config", "user.name", "Gate Test"]);
  git(repo, ["config", "user.email", "gate@example.test"]);
  for (const path of [
    "AGENTS.md",
    "docs/agents/issue-tracker.md",
    "docs/agents/triage-labels.md",
    "docs/agents/domain.md",
    "docs/agents/orca-team.md",
    "docs/agents/orca-workflow.json",
  ]) {
    writeFileSync(join(repo, path), `${key}: ${path}\n`);
  }
  writeFileSync(join(repo, "docs/agents/orca-setup.json"), `${JSON.stringify(setupGate, null, 2)}\n`);
  return repo;
}

function gate(command, args) {
  const result = spawnSync(process.execPath, [runner, command, ...args], { encoding: "utf8" });
  return { status: result.status, output: result.stdout.trim() ? JSON.parse(result.stdout) : JSON.parse(result.stderr) };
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

  const args = ["--repo", repo, "--spec", ".orca/example/spec/example.md", "--slug", "example",
    "--tickets-dir", ".orca/example/issues", "--path", ".orca/intake/example.md"];
  const passed = gate("implementation-workbench", args);
  assert.equal(passed.status, 0);
  assert.equal(passed.output.gate, "implementation-workbench");

  writeFileSync(join(repo, ".orca/example/issues/02-example.md"), "late ticket\n");
  const failed = gate("implementation-workbench", args);
  assert.equal(failed.status, 1);
  assert.ok(JSON.stringify(failed.output).includes("02-example.md"));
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
