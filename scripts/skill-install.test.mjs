import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { parseSkill } from "./skill-frontmatter.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const manual = new Set(["design", "improve-architecture", "retro", "setup", "spec", "tickets", "triage"]
  .map((name) => `orca-team-${name}`));
const workflowEvent = "orca-team-workflow-event";
const workflowDispatch = "orca-team-workflow-dispatch";
const openCodePolicy = '  opencode/autoinvoke: "false"\n';

test("frontmatter rejects invalid YAML and fields outside the Agent Skills specification", () => {
  const name = "orca-team-example";
  const skill = (description, extra = "", slug = name) => `---\nname: ${slug}\ndescription: ${description}\n${extra}---\n\nInstructions.\n`;
  assert.throws(() => parseSkill(skill('"unterminated'), name), /quote|scalar/i);
  assert.throws(() => parseSkill(skill("Description", "disable-model-invocation: true\n"), name), /unexpected frontmatter field/);
  assert.throws(() => parseSkill(skill("Description", "", `${name}--`), `${name}--`), /kebab-case/);
  assert.throws(() => parseSkill(skill("x".repeat(1025)), name), /1024 characters/);
  assert.throws(() => parseSkill(skill("Description", "metadata:\n  version: 2\n"), name), /metadata must map strings to strings/);
  assert.deepEqual(parseSkill(skill("|\n  Description across\n  multiple lines"), name), { name, manual: false });
});

test("installation preserves exactly seven explicit-only skills in both clients", (t) => {
  const home = mkdtempSync(join(tmpdir(), "orca-skill-install-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const claude = join(home, ".claude", "skills");
  const codex = join(home, ".agents", "skills");
  mkdirSync(codex, { recursive: true });
  const setup = "orca-team-setup";
  const setupSource = realpathSync(join(root, "skills", setup));
  symlinkSync(setupSource, join(codex, setup));
  symlinkSync(join(root, "skills", workflowEvent), join(codex, workflowEvent));

  const run = (...args) => execFileSync("bash", [join(root, "scripts/link-skills.sh"), ...args], {
    env: { ...process.env, ORCA_TEAM_SKILL_INSTALL_HOME: home },
  });
  run("--codex");
  assert.ok(!existsSync(claude));
  const obsolete = join(codex, workflowEvent, "references", "obsolete.md");
  writeFileSync(obsolete, "Removed from the next release.");
  run();
  assert.ok(!existsSync(obsolete));

  assert.equal(readdirSync(codex).length, 15);
  assert.deepEqual(readdirSync(codex), readdirSync(claude));
  for (const name of readdirSync(codex)) {
    const claudeDoc = readFileSync(join(claude, name, "SKILL.md"), "utf8");
    const codexDoc = join(codex, name, "SKILL.md");
    const config = join(codex, name, "agents", "openai.yaml");
    const source = join(root, "skills", name, "SKILL.md");
    const codexContent = readFileSync(codexDoc, "utf8");
    assert.equal(codexContent.replace(openCodePolicy, ""), readFileSync(source, "utf8"));
    assert.equal(claudeDoc.includes("disable-model-invocation: true"), manual.has(name), name);
    assert.equal(existsSync(config), manual.has(name), name);
    if (manual.has(name)) {
      assert.equal(parseYaml(codexContent.split("\n---\n", 1)[0].slice(4)).metadata["opencode/autoinvoke"], "false");
      assert.equal(realpathSync(config), join(dirname(realpathSync(codexDoc)), "agents", "openai.yaml"));
      assert.equal(parseYaml(readFileSync(config, "utf8")).policy.allow_implicit_invocation, false);
    } else if ([workflowEvent, workflowDispatch].includes(name)) {
      for (const destination of [claude, codex]) {
        assert.ok(lstatSync(join(destination, name)).isDirectory());
        const assertCopied = (directory) => {
          for (const entry of readdirSync(directory, { withFileTypes: true })) {
            assert.ok(!entry.isSymbolicLink(), `${directory}/${entry.name}`);
            if (entry.isDirectory()) assertCopied(join(directory, entry.name));
          }
        };
        assertCopied(join(destination, name));
      }
    } else {
      assert.equal(realpathSync(codexDoc), realpathSync(source));
    }
  }
  for (const destination of [claude, codex]) {
    assert.equal(realpathSync(join(destination, setup, "setup-manifest.json")), join(setupSource, "setup-manifest.json"));
    const repo = join(home, "repo");
    mkdirSync(join(repo, "docs", "agents"), { recursive: true });
    writeFileSync(join(repo, "docs", "agents", "orca-workflow.json"),
      readFileSync(join(destination, workflowDispatch, "assets", "orca-workflow.json")));
    const inspected = execFileSync(process.execPath,
      [join(destination, workflowDispatch, "scripts", "handoff.mjs"), "inspect-workflow", repo], { encoding: "utf8" });
    assert.equal(JSON.parse(inspected).config.entry, "intake");
  }
});
