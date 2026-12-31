#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const protocolVersion = 5;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const githubSourcePattern = /^github:([A-Za-z0-9][A-Za-z0-9_.-]*)\/([A-Za-z0-9][A-Za-z0-9_.-]*)#([1-9][0-9]*)$/;
const isoPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const providerFields = ["source", "url", "title", "author", "state", "updatedAt", "body"];
const githubSourceTemplate = "github:<owner>/<repo>#<number>";

function need(condition, message) {
  if (!condition) throw new Error(message);
}

function git(repo, args) {
  return execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();
}

function parseArguments(args, definitions) {
  const values = {};
  for (const definition of definitions) values[definition.name] = definition.flag ? false : definition.repeat ? [] : undefined;
  for (let index = 0; index < args.length;) {
    const name = args[index];
    const definition = definitions.find((entry) => entry.name === name);
    need(definition, `unknown option: ${name}`);
    if (definition.flag) {
      values[name] = true;
      index += 1;
      continue;
    }
    need(index + 1 < args.length, `missing value for ${name}`);
    if (definition.repeat) values[name].push(args[index + 1]);
    else values[name] = args[index + 1];
    index += 2;
  }
  for (const definition of definitions) {
    need(!definition.required || values[definition.name] !== undefined, `missing required option: ${definition.name}`);
    need(!(definition.required && definition.repeat) || values[definition.name].length > 0, `missing required option: ${definition.name}`);
  }
  return values;
}

function oneLine(value, label, maximum = 300) {
  need(typeof value === "string" && value.trim() !== "", `${label} must be non-empty`);
  const normalized = value.trim();
  need(normalized.length <= maximum, `${label} exceeds ${maximum} characters`);
  need(!/[\x00-\x1f\x7f]/.test(normalized), `${label} must be one line`);
  return normalized;
}

function normalizedText(value, label, minimum, maximum, maximumLines = 60) {
  need(typeof value === "string" && value.trim() !== "", `${label} must be non-empty`);
  const normalized = value.trim().replaceAll(/\r\n?/g, "\n");
  need(normalized.length >= minimum && normalized.length <= maximum, `${label} must contain ${minimum}..${maximum} characters`);
  const lines = normalized.split("\n");
  need(lines.length <= maximumLines, `${label} exceeds ${maximumLines} lines`);
  need(lines.every((line) => line.length <= 500 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(line)), `${label} has invalid control characters or an overlong line`);
  need(lines.every((line) => !/^#{1,6}(?:\s|$)/.test(line) && !/^<!--/.test(line)),
    `${label} must not contain Markdown headings or HTML comments`);
  return normalized;
}

function listValues(values, label, maximum = 20) {
  need(values.length <= maximum, `${label} accepts at most ${maximum} values`);
  return values.map((value) => normalizedText(value, label, 1, 500, 1));
}

function isoTimestamp(value, label) {
  const normalized = oneLine(value, label, 40);
  need(isoPattern.test(normalized) && Number.isFinite(Date.parse(normalized)), `${label} must be a UTC ISO-8601 timestamp`);
  return normalized;
}

function parseSource(value) {
  const source = oneLine(value, "--source", 120);
  const match = source.match(githubSourcePattern);
  need(match, `--source must use ${githubSourceTemplate}`);
  const [, owner, repository, issue] = match;
  return {
    source,
    system: "github",
    owner,
    repository,
    issue: Number(issue),
    url: `https://github.com/${owner}/${repository}/issues/${issue}`,
  };
}

function requireCommitted(repo, path) {
  let committed = false;
  try {
    git(repo, ["cat-file", "-e", `HEAD:${path}`]);
    committed = true;
  } catch {
    committed = false;
  }
  need(committed, `${path} is not tracked at HEAD; pass the setup-contract gate first`);
  const status = git(repo, ["status", "--porcelain=v1", "--untracked-files=all", "--", path]);
  need(status === "", `${path} has working-tree drift; pass the setup-contract gate first`);
}

function readLocalContract(repo) {
  const setupPath = ".orca/docs/orca-setup.json";
  const labelsPath = ".orca/docs/triage-labels.md";
  for (const path of [
    "AGENTS.md",
    ".orca/docs/issue-tracker.md",
    labelsPath,
    ".orca/docs/domain.md",
    ".orca/docs/orca-team.md",
    ".orca/docs/orca-workflow.json",
    setupPath,
  ]) requireCommitted(repo, path);

  let setup;
  try {
    setup = JSON.parse(git(repo, ["show", `HEAD:${setupPath}`]));
  } catch (error) {
    throw new Error(`${setupPath} is malformed at HEAD: ${error.message}`, { cause: error });
  }
  need(setup?.status === "complete" && setup?.handoffProtocolVersion === protocolVersion,
    `${setupPath} is incomplete or requires handoff protocol ${protocolVersion}`);
  need(setup?.issueTracker === "local", "external intake requires the local ticket authority");
  return { setup, labelsPath, labels: readLabels(repo, labelsPath) };
}

function configuredLabels(content, heading) {
  const section = content.split(/^## /m).find((part) => part.startsWith(heading));
  need(section, `triage labels are missing ${heading}`);
  const labels = [...section.matchAll(/^\| `[^`]+` \| `([^`]+)`/gm)].map((match) => match[1]);
  need(labels.length > 0 && new Set(labels).size === labels.length, `triage labels for ${heading} must be non-empty and unique`);
  return labels;
}

function readLabels(repo, path) {
  const content = git(repo, ["show", `HEAD:${path}`]);
  return {
    category: configuredLabels(content, "Category labels"),
    state: configuredLabels(content, "State labels"),
  };
}

function providerIdentity(identity, source) {
  const record = identity && typeof identity === "object" && !Array.isArray(identity) ? identity : {};
  const keys = Object.keys(record).sort();
  need(JSON.stringify(keys) === JSON.stringify([...providerFields].sort()), "provider output must contain exactly source, url, title, author, state, updatedAt and body");
  need(record.source === source.source && record.url === source.url, "provider output does not match the canonical pointer");
  const state = oneLine(record.state, "provider state", 40);
  need(state === "open" || state === "closed", "provider state must be open or closed");
  need(typeof record.body === "string" && record.body.length <= 100000 && !record.body.includes("\0"),
    "provider body must be text of at most 100000 characters without NUL bytes");
  return {
    source: source.source,
    url: source.url,
    title: oneLine(record.title, "provider title", 300),
    author: oneLine(record.author, "provider author", 200),
    state,
    updatedAt: isoTimestamp(record.updatedAt, "provider updatedAt"),
    body: record.body,
  };
}

function inspectSource(repository, options) {
  const repo = realpathSync(resolve(repository));
  const contract = readLocalContract(repo);
  const source = parseSource(options["--source"]);
  const provider = oneLine(options["--provider-command"], "--provider-command", 500);
  need((isAbsolute(provider) || !/[/\\]/.test(provider)) && !provider.includes(".."),
    "--provider-command must be a PATH command or an absolute executable path");
  let stdout;
  try {
    stdout = execFileSync(provider, ["github", "issue", source.owner, source.repository, String(source.issue)], {
      encoding: "utf8",
      shell: false,
      timeout: 15000,
      maxBuffer: 2 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    throw new Error(`external provider failed: ${error.message}`, { cause: error });
  }
  let identity;
  try {
    identity = JSON.parse(stdout);
  } catch (error) {
    throw new Error("external provider must emit one JSON object", { cause: error });
  }
  const result = providerIdentity(identity, source);
  return {
    ok: true,
    command: "inspect",
    mode: "local",
    issueTracker: contract.setup.issueTracker,
    identity: {
      source: result.source,
      url: result.url,
      title: result.title,
      author: result.author,
      state: result.state,
      updatedAt: result.updatedAt,
    },
    body: result.body,
    persistence: "session-only; do not copy this body or comments into local intake",
  };
}

function assertUniqueSource(repo, source) {
  const directory = join(repo, ".orca/intake");
  if (!existsSync(directory)) return;
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => join(directory, entry.name));
  const duplicates = files.filter((path) => readFileSync(path, "utf8").split(/\r?\n/).some((line) => line.trim() === `External Source: ${source.source}`));
  need(duplicates.length === 0, `external source is already adopted: ${source.source}`);
}

function bulletSection(heading, values, transform = (value) => `- ${value}`) {
  return values.length === 0 ? [] : ["", heading, "", ...values.map(transform)];
}

function intakeMarkdown(options, source, contract, importedAt) {
  const category = oneLine(options["--category"], "--category", 100);
  need(contract.labels.category.includes(category), `--category must be configured in ${contract.labelsPath}`);
  const state = "needs-triage";
  need(contract.labels.state.includes(state), `${contract.labelsPath} must configure the ${state} state`);
  const request = normalizedText(options["--request"], "--request", 20, 4000);
  const outcome = normalizedText(options["--outcome"], "--outcome", 5, 2000);
  const constraints = listValues(options["--constraint"], "--constraint");
  const criteria = listValues(options["--criterion"], "--criterion", 30);
  const decisions = listValues(options["--decision"], "--decision", 20);
  const filename = `${importedAt.slice(0, 10)}-${options["--slug"]}.md`;

  return {
    path: `.orca/intake/${filename}`,
    content: [
      `# ${importedAt.slice(0, 10)}-${options["--slug"]}`,
      "",
      "Source: external:github",
      `External Source: ${source.source}`,
      `External URL: ${source.url}`,
      `External Title: ${oneLine(options["--external-title"], "--external-title", 300)}`,
      `External Author: ${oneLine(options["--external-author"], "--external-author", 200)}`,
      `External State At Import: ${oneLine(options["--external-state"], "--external-state", 40)}`,
      `External Updated At: ${isoTimestamp(options["--external-updated-at"], "--external-updated-at")}`,
      `Imported At: ${importedAt}`,
      `Created At: ${importedAt}`,
      `Origin Room: ${oneLine(options["--origin-room"], "--origin-room", 200)}`,
      `Origin At: ${isoTimestamp(options["--origin-at"], "--origin-at")}`,
      `Owner Approval: ${oneLine(options["--approval"], "--approval", 200)}`,
      `Category: ${category}`,
      `State: ${state}`,
      "",
      "## Request",
      "",
      request,
      "",
      "## Outcome",
      "",
      outcome,
      ...bulletSection("## Constraints", constraints),
      ...bulletSection("## Acceptance criteria", criteria, (criterion) => `- [ ] ${criterion}`),
      ...bulletSection("## Owner decisions", decisions, (decision) => `- ${decision} [${importedAt}]`),
      "",
      "## Comments",
      "",
    ].join("\n") + "\n",
  };
}

function adoptSource(repository, options) {
  need(options["--normalized-only"], "--normalized-only is required after guide normalizes the external request");
  need(options["--owner-approved"], "--owner-approved is required before adoption");
  const repo = realpathSync(resolve(repository));
  const slug = oneLine(options["--slug"], "--slug", 100);
  need(slugPattern.test(slug), "--slug must be a kebab-case slug");
  const source = parseSource(options["--source"]);
  const externalState = oneLine(options["--external-state"], "--external-state", 40);
  need(externalState === "open" || externalState === "closed", "--external-state must be open or closed");
  const contract = readLocalContract(repo);
  const importedAt = isoTimestamp(options["--imported-at"] ?? new Date().toISOString(), "--imported-at");
  assertUniqueSource(repo, source);
  const intake = intakeMarkdown(options, source, contract, importedAt);
  const absolutePath = resolve(repo, intake.path);
  need(absolutePath.startsWith(resolve(repo, ".orca/intake") + sep), "intake path escapes .orca/intake");
  need(!existsSync(absolutePath), `intake already exists: ${intake.path}`);
  mkdirSync(resolve(repo, ".orca/intake"), { recursive: true });
  const temporaryPath = `${absolutePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(temporaryPath, intake.content, { encoding: "utf8", mode: 0o600 });
    chmodSync(temporaryPath, 0o644);
    renameSync(temporaryPath, absolutePath);
  } finally {
    rmSync(temporaryPath, { force: true });
  }
  return {
    ok: true,
    command: "adopt",
    mode: "local",
    issueTracker: contract.setup.issueTracker,
    source: source.source,
    url: source.url,
    path: intake.path,
    state: "needs-triage",
    nextAction: "ask the owner to commit the intake, then rerun the setup-contract gate before routing",
  };
}

function main([command, ...args]) {
  if (command === "resolve") {
    const options = parseArguments(args, [{ name: "--source", required: true }]);
    const source = parseSource(options["--source"]);
    return { ok: true, command, system: source.system, source: source.source, url: source.url, owner: source.owner, repository: source.repository, issue: source.issue };
  }
  if (command === "inspect") {
    const options = parseArguments(args, [
      { name: "--repo", required: true },
      { name: "--source", required: true },
      { name: "--provider-command", required: true },
    ]);
    return inspectSource(options["--repo"], options);
  }
  if (command === "adopt") {
    const options = parseArguments(args, [
      { name: "--repo", required: true },
      { name: "--slug", required: true },
      { name: "--source", required: true },
      { name: "--external-title", required: true },
      { name: "--external-author", required: true },
      { name: "--external-state", required: true },
      { name: "--external-updated-at", required: true },
      { name: "--request", required: true },
      { name: "--outcome", required: true },
      { name: "--category", required: true },
      { name: "--constraint", repeat: true },
      { name: "--criterion", repeat: true },
      { name: "--decision", repeat: true },
      { name: "--origin-room", required: true },
      { name: "--origin-at", required: true },
      { name: "--approval", required: true },
      { name: "--imported-at" },
      { name: "--owner-approved", flag: true },
      { name: "--normalized-only", flag: true },
    ]);
    return adoptSource(options["--repo"], options);
  }
  throw new Error("usage: external-intake.mjs resolve --source SOURCE | inspect --repo REPO --source SOURCE --provider-command COMMAND | adopt --repo REPO --slug SLUG ...");
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exitCode = 1;
  }
}
