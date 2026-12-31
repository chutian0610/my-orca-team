import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { spawnSync } from "node:child_process";

const root = mkdtempSync(join(tmpdir(), "orca-external-intake-"));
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

const runner = new URL("../skills/orca-team-triage/scripts/external-intake.mjs", import.meta.url).pathname;
const source = "github:example/project#123";
const externalBody = "## Steps to reproduce\n\n1. Open the settings panel.\n\n<!-- issue template comment -->\n\n" + "x".repeat(600);

function git(repo, args) {
  return spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
}

function commitAll(repo, message) {
  git(repo, ["add", "."]);
  const result = git(repo, ["commit", "-m", message]);
  assert.equal(result.status, 0, result.stderr);
}

function newRepo(key) {
  const repo = join(root, key);
  mkdirSync(join(repo, ".orca/docs"), { recursive: true });
  mkdirSync(join(repo, ".orca/intake"), { recursive: true });
  git(repo, ["init", "--initial-branch", "main"]);
  git(repo, ["config", "user.name", "External Intake Test"]);
  git(repo, ["config", "user.email", "external-intake@example.test"]);
  const files = {
    "AGENTS.md": "# Test repository\n",
    ".orca/docs/issue-tracker.md": "Local Markdown is the only ticket authority.\n",
    ".orca/docs/triage-labels.md": [
      "# Triage Labels",
      "",
      "## Category labels",
      "",
      "| Canonical | Local label | Meaning |",
      "| --- | --- | --- |",
      "| `bug` | `bug` | Broken |",
      "| `enhancement` | `enhancement` | New feature |",
      "",
      "## State labels",
      "",
      "| Canonical | Local label | Meaning |",
      "| --- | --- | --- |",
      "| `needs-triage` | `needs-triage` | Evaluate |",
      "| `ready-for-agent` | `ready-for-agent` | Ready |",
      "",
    ].join("\n"),
    ".orca/docs/domain.md": "# Domain\n",
    ".orca/docs/orca-team.md": "# Orca Team\n",
    ".orca/docs/orca-workflow.json": JSON.stringify({ stages: {} }),
    ".orca/docs/orca-setup.json": JSON.stringify({
      status: "complete",
      handoffProtocolVersion: 5,
      issueTracker: "local",
    }),
  };
  for (const [path, content] of Object.entries(files)) writeFileSync(join(repo, path), content);
  commitAll(repo, "local contract");
  return repo;
}

function run(args) {
  const result = spawnSync(process.execPath, [runner, ...args], { encoding: "utf8" });
  const output = result.stdout.trim() || result.stderr.trim();
  let value;
  try {
    value = JSON.parse(output);
  } catch {
    value = { raw: output };
  }
  return { status: result.status, output: value };
}

function makeProvider(key) {
  const provider = join(root, `${key}.mjs`);
  writeFileSync(provider, [
    "#!/usr/bin/env node",
    "const [kind, objectType, owner, repository, issue] = process.argv.slice(2);",
    "if (kind !== 'github' || objectType !== 'issue') process.exit(1);",
    "process.stdout.write(JSON.stringify({",
    "  source: `github:${owner}/${repository}#${issue}`,",
    "  url: `https://github.com/${owner}/${repository}/issues/${issue}`,",
    `  title: 'Dark mode',`,
    `  author: 'owner',`,
    `  state: 'open',`,
    `  updatedAt: '2026-12-30T10:00:00.000Z',`,
    `  body: ${JSON.stringify(externalBody)},`,
    "}));",
    "",
  ].join("\n"));
  chmodSync(provider, 0o755);
  return provider;
}

function adoptArgs(repo, extra = []) {
  return [
    "adopt", "--repo", repo, "--slug", "dark-mode", "--source", source,
    "--external-title", "Dark mode", "--external-author", "owner",
    "--external-state", "open", "--external-updated-at", "2026-12-30T10:00:00.000Z",
    "--request", "Enable an accessible dark theme for the primary application shell.",
    "--outcome", "Users can select dark mode and the choice persists.",
    "--category", "enhancement",
    "--criterion", "Dark mode persists across reloads.",
    "--origin-room", "room-123", "--origin-at", "2026-12-31T09:00:00.000Z",
    "--approval", "orca-msg-123", "--owner-approved", "--normalized-only", ...extra,
  ];
}

test("resolve accepts only a canonical GitHub issue pointer", () => {
  const resolved = run(["resolve", "--source", source]);
  assert.equal(resolved.status, 0);
  assert.equal(resolved.output.url, "https://github.com/example/project/issues/123");
  assert.equal(run(["resolve", "--source", "https://github.com/example/project/issues/123"]).status, 1);
  assert.equal(run(["resolve", "--source", "github:example/project#nope"]).status, 1);
});

test("inspect reads the owner-configured provider once and never writes intake", () => {
  const repo = newRepo("inspect");
  const provider = makeProvider("provider");
  const inspected = run(["inspect", "--repo", repo, "--source", source, "--provider-command", provider]);
  assert.equal(inspected.status, 0, JSON.stringify(inspected.output));
  assert.equal(inspected.output.identity.source, source);
  assert.equal(inspected.output.body, externalBody);
  assert.equal(inspected.output.persistence, "session-only; do not copy this body or comments into local intake");
  assert.deepEqual(readdirSync(join(repo, ".orca/intake")), []);
  assert.equal(readFileSync(join(repo, ".orca/docs/orca-setup.json"), "utf8").includes(externalBody), false);
});

test("adopt requires owner approval and persists normalized metadata without external body", () => {
  const repo = newRepo("adopt");
  const denied = run(adoptArgs(repo).filter((argument) => argument !== "--owner-approved"));
  assert.equal(denied.status, 1);
  assert.match(denied.output.error, /--owner-approved/);

  const stateOverride = run(adoptArgs(repo, ["--state", "ready-for-agent"]));
  assert.equal(stateOverride.status, 1);
  assert.match(stateOverride.output.error, /unknown option: --state/);
  assert.deepEqual(readdirSync(join(repo, ".orca/intake")), []);

  const adopted = run(adoptArgs(repo));
  assert.equal(adopted.status, 0, JSON.stringify(adopted.output));
  assert.equal(adopted.output.path, ".orca/intake/2026-12-31-dark-mode.md");
  assert.equal(adopted.output.state, "needs-triage");
  const intake = readFileSync(join(repo, adopted.output.path), "utf8");
  assert.ok(intake.includes(`External Source: ${source}`));
  assert.ok(intake.includes("Source: external:github"));
  assert.ok(intake.includes("Owner Approval: orca-msg-123"));
  assert.ok(intake.includes("State: needs-triage"));
  assert.ok(!intake.includes(externalBody));

  const duplicate = run(adoptArgs(repo));
  assert.equal(duplicate.status, 1);
  assert.match(duplicate.output.error, /already adopted/);
});

test("adopt requires the repository contract to configure needs-triage", () => {
  const repo = newRepo("missing-state");
  writeFileSync(join(repo, ".orca/docs/triage-labels.md"), [
    "# Triage Labels",
    "",
    "## Category labels",
    "",
    "| Canonical | Local label | Meaning |",
    "| --- | --- | --- |",
    "| `bug` | `bug` | Broken |",
    "| `enhancement` | `enhancement` | New feature |",
    "",
    "## State labels",
    "",
    "| Canonical | Local label | Meaning |",
    "| --- | --- | --- |",
    "| `ready-for-agent` | `ready-for-agent` | Ready |",
    "",
  ].join("\n"));
  commitAll(repo, "drop needs-triage");
  const rejected = run(adoptArgs(repo));
  assert.equal(rejected.status, 1);
  assert.match(rejected.output.error, /must configure the needs-triage state/);
  assert.deepEqual(readdirSync(join(repo, ".orca/intake")), []);
});

test("adopt rejects Markdown structure injection in normalized fields", () => {
  const repo = newRepo("intake-structure");
  for (const [request, expected] of [
    ["Normalize this request.\n## Injected heading", /--request must not contain Markdown headings/],
    ["Normalize this request.\n<!-- Injected comment -->", /--request must not contain Markdown headings/],
  ]) {
    const rejected = run(adoptArgs(repo, ["--request", request]));
    assert.equal(rejected.status, 1);
    assert.match(rejected.output.error, expected);
    assert.equal(readdirSync(join(repo, ".orca/intake")).length, 0);
  }
});

test("inspect provider commands cannot use relative slash paths or parent traversal", () => {
  const repo = newRepo("intake-provider-path");
  for (const provider of ["./provider.mjs", "scripts/provider.mjs", "../provider.mjs"]) {
    const rejected = run(["inspect", "--repo", repo, "--source", source, "--provider-command", provider]);
    assert.equal(rejected.status, 1);
    assert.match(rejected.output.error, /PATH command or an absolute executable path/);
  }
  assert.equal(readdirSync(join(repo, ".orca/intake")).length, 0);
});

test("adopt validates the complete local contract before writing", () => {
  const repo = newRepo("drift");
  writeFileSync(join(repo, ".orca/docs/orca-setup.json"), "drift\n");
  const drifted = run(adoptArgs(repo));
  assert.equal(drifted.status, 1);
  assert.match(drifted.output.error, /working-tree drift/);
});
