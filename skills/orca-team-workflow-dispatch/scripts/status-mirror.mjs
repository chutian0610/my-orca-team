#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const protocolVersion = 5;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const tokenPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const shaPattern = /^[a-f0-9]{40}$/;
const refPattern = /^refs\/heads\/[A-Za-z0-9][A-Za-z0-9/._-]*$/;
const statuses = ["prepared", "pending", "synced"];
const projections = ["awaiting-owner-review", "done"];
const projectionRanks = { "awaiting-owner-review": 0, done: 1 };
const providerFields = ["source", "projection", "externalState", "evidence"];
const githubSourcePattern = /^github:([A-Za-z0-9][A-Za-z0-9_.-]*)\/([A-Za-z0-9][A-Za-z0-9_.-]*)#([1-9][0-9]*)$/;

function need(condition, message) {
  if (!condition) throw new Error(message);
}

function git(repo, args) {
  return execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();
}

function gitStatus(repo, args, allowedCodes = [0]) {
  try {
    return { ok: true, code: 0, stdout: execFileSync("git", ["-C", repo, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trimEnd() };
  } catch (error) {
    const code = error.status ?? 1;
    return { ok: allowedCodes.includes(code), code, stdout: error.stdout ?? "", stderr: error.stderr?.trim() ?? error.message };
  }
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

function identifier(value, label) {
  const normalized = oneLine(value, label, 200);
  need(tokenPattern.test(normalized), `${label} must use an identifier token`);
  return normalized;
}

function commitSha(value, label, repo) {
  const expected = oneLine(value, label, 40).toLowerCase();
  need(shaPattern.test(expected), `${label} must be a full commit SHA`);
  const actual = git(repo, ["rev-parse", "--verify", "--quiet", `${expected}^{commit}`]);
  need(actual === expected, `${label} does not resolve to the supplied commit`);
  return expected;
}

function parseSource(value) {
  const source = oneLine(value, "--source", 120);
  const match = source.match(githubSourcePattern);
  need(match, "--source must use github:<owner>/<repo>#<number>");
  const [, owner, repository, issue] = match;
  return {
    source,
    owner,
    repository,
    issue: Number(issue),
    url: `https://github.com/${owner}/${repository}/issues/${issue}`,
  };
}

function requireLock(repo, slug) {
  const common = git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const lock = join(common, `orca-dispatch-${slug}.lock`);
  need(statSync(lock, { throwIfNoEntry: false })?.isDirectory(), "hold the repository and slug dispatch lock before accessing status mirror state");
  return join(common, "orca-status-mirrors", `${slug}.json`);
}

function requireLocalContract(repo) {
  const path = ".orca/docs/orca-setup.json";
  let value;
  try {
    value = JSON.parse(git(repo, ["show", `HEAD:${path}`]));
  } catch (error) {
    throw new Error(`${path} is missing or malformed at HEAD: ${error.message}`, { cause: error });
  }
  need(value?.status === "complete" && value?.handoffProtocolVersion === protocolVersion,
    `${path} is incomplete or requires handoff protocol ${protocolVersion}`);
  need(value?.issueTracker === "local", "status mirror requires the local ticket authority");
  return value;
}

function requireClean(repo) {
  const status = git(repo, ["status", "--porcelain=v1", "--untracked-files=all"]);
  need(status === "", "status mirror preparation requires a clean worktree");
}

function intakeAtReviewedHead(repo, commit, slug) {
  const filename = new RegExp(`^\\.orca/intake/\\d{4}-\\d{2}-\\d{2}-${slug}\\.md$`);
  const paths = git(repo, ["ls-tree", "-r", "--name-only", commit, "--", ".orca/intake"])
    .split(/\r?\n/).filter((path) => filename.test(path));
  need(paths.length === 1, `expected exactly one local intake for ${slug} at ${commit}`);
  return paths[0];
}

function verifyBinding(repo, slug, record, source, phase = "prepare") {
  const intake = intakeAtReviewedHead(repo, record.headSha, slug);
  need(record.intake === undefined || record.intake === intake, "mirror intake differs from the prepared binding");
  for (const commit of new Set([record.headSha, record.localCommit])) {
    const content = gitStatus(repo, ["show", `${commit}:${intake}`]);
    need(content.ok, `${intake} is missing or unreadable at ${commit}`);
    const metadata = content.stdout.split(/^## /m, 1)[0];
    const pointers = metadata.split(/\r?\n/).filter((line) => line.startsWith("External Source:"));
    need(pointers.length === 1 && pointers[0].trimEnd() === `External Source: ${source.source}`,
      `${intake} at ${commit} does not contain the bound External Source: ${source.source}`);
  }
  if (phase === "prepare" || record.projection === "awaiting-owner-review" || record.intake === undefined) {
    const integrationRef = `refs/heads/integrations/${slug}`;
    const tip = gitStatus(repo, ["rev-parse", "--verify", "--quiet", `${integrationRef}^{commit}`]);
    need(tip.ok && tip.stdout === record.headSha, `${integrationRef} does not point to the reviewed head`);
  }
  const ancestor = gitStatus(repo, ["merge-base", "--is-ancestor", record.baseSha, record.headSha], [0, 1]);
  need(ancestor.ok && ancestor.code === 0, "base commit must be an ancestor of the reviewed head");
  const diff = gitStatus(repo, ["diff", "--quiet", `${record.baseSha}..${record.headSha}`], [0, 1]);
  need(diff.ok && diff.code === 1, "the reviewed commit pair must have a non-empty diff");
  if (record.projection !== "done") return intake;
  const parents = git(repo, ["show", "-s", "--format=%P", record.localCommit]).split(/\s+/);
  need(parents.length === 2 && parents[0] === record.baseSha && parents[1] === record.headSha,
    "done projection requires a default-branch merge commit with the reviewed base as first parent and head as second parent");
  const tip = gitStatus(repo, ["rev-parse", "--verify", "--quiet", `${record.defaultRef}^{commit}`]);
  need(tip.ok && tip.stdout !== "", "done projection default branch ref no longer resolves");
  if (phase === "prepare") {
    need(tip.stdout === record.localCommit, "done projection merge commit is not the tip of the bound default branch");
    need(git(repo, ["symbolic-ref", "--quiet", "HEAD"]) === record.defaultRef,
      "done projection requires the bound default branch checkout");
    return intake;
  }
  const contained = gitStatus(repo, ["merge-base", "--is-ancestor", record.localCommit, record.defaultRef], [0, 1]);
  need(contained.ok && contained.code === 0,
    "done projection merge commit is no longer contained in the bound default branch");
  return intake;
}

function validateRecord(record) {
  return record && typeof record.source === "string" && projections.includes(record.projection) &&
    (record.intake === undefined || typeof record.intake === "string") &&
    statuses.includes(record.status) && tokenPattern.test(record.eventId) &&
    tokenPattern.test(record.reviewId) && shaPattern.test(record.baseSha) &&
    shaPattern.test(record.headSha) && shaPattern.test(record.localCommit) &&
    (record.defaultRef === null || (typeof record.defaultRef === "string" &&
      /^refs\/heads\/[A-Za-z0-9][A-Za-z0-9/._-]*$/.test(record.defaultRef))) &&
    (record.mergeCommit === null || shaPattern.test(record.mergeCommit)) &&
    (record.projection === "awaiting-owner-review" ? record.mergeCommit === null : record.localCommit === record.mergeCommit) &&
    (record.decisionRef === null || typeof record.decisionRef === "string") &&
    (record.providerEvidence === null || typeof record.providerEvidence === "string") &&
    (record.lastError === null || typeof record.lastError === "string") &&
    Number.isSafeInteger(record.attempts) && record.attempts >= 0 &&
    typeof record.createdAt === "string" && (record.lastAttemptAt === null || typeof record.lastAttemptAt === "string");
}

function ledgerFile(repo, slug) {
  const file = requireLock(repo, slug);
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
  return file;
}

function readLedger(file) {
  try {
    const records = JSON.parse(readFileSync(file, "utf8"));
    need(Array.isArray(records) && records.every(validateRecord), "invalid status mirror ledger");
    return records;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return [];
  }
}

function publish(file, records) {
  const directory = join(file, "..");
  const scratch = mkdtempSync(join(directory, ".mirror-"));
  try {
    const prepared = join(scratch, "state.json");
    writeFileSync(prepared, JSON.stringify(records, null, 2), { mode: 0o600 });
    renameSync(prepared, file);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function immutableBinding(record, bindingValues) {
  return record.source === bindingValues.source && record.projection === bindingValues.projection &&
    (record.intake === undefined || record.intake === bindingValues.intake) &&
    record.reviewId === bindingValues.reviewId && record.baseSha === bindingValues.baseSha &&
    record.headSha === bindingValues.headSha && record.localCommit === bindingValues.localCommit &&
    record.mergeCommit === bindingValues.mergeCommit && record.decisionRef === bindingValues.decisionRef &&
    record.defaultRef === bindingValues.defaultRef;
}

function createRecord(options, source, projection, localCommit, mergeCommit, decisionRef, defaultRef) {
  return {
    source: source.source,
    projection,
    status: "prepared",
    eventId: identifier(options["--event-id"], "--event-id"),
    reviewId: identifier(options["--review-id"], "--review-id"),
    baseSha: commitSha(options["--base-sha"], "--base-sha", resolve(options["--repo"])),
    headSha: commitSha(options["--head-sha"], "--head-sha", resolve(options["--repo"])),
    localCommit,
    mergeCommit,
    decisionRef,
    defaultRef,
    attempts: 0,
    providerEvidence: null,
    lastError: null,
    createdAt: new Date().toISOString(),
    lastAttemptAt: null,
  };
}

function prepareMirror(repository, slug, args) {
  const options = parseArguments(args, [
    { name: "--event-id", required: true },
    { name: "--projection", required: true },
    { name: "--source", required: true },
    { name: "--review-id", required: true },
    { name: "--base-sha", required: true },
    { name: "--head-sha", required: true },
    { name: "--merge-commit" },
    { name: "--approval" },
    { name: "--default-ref" },
  ]);
  const repo = realpathSync(resolve(repository));
  need(slugPattern.test(slug), "slug must be kebab-case");
  const contract = requireLocalContract(repo);
  need(contract.issueTracker === "local", "status mirror requires the local ticket authority");
  need(projections.includes(options["--projection"]), "--projection must be awaiting-owner-review or done");
  const projection = options["--projection"];
  const source = parseSource(options["--source"]);
  requireClean(repo);
  const baseSha = commitSha(options["--base-sha"], "--base-sha", repo);
  const headSha = commitSha(options["--head-sha"], "--head-sha", repo);
  let localCommit;
  let mergeCommit = null;
  let decisionRef;
  let defaultRef = null;
  if (projection === "awaiting-owner-review") {
    need(options["--merge-commit"] === undefined && options["--approval"] === undefined,
      "awaiting-owner-review must not carry a merge commit or owner approval");
    localCommit = headSha;
    decisionRef = identifier(options["--review-id"], "--review-id");
    defaultRef = null;
    need(options["--default-ref"] === undefined,
      "awaiting-owner-review must not carry a default branch ref");
  } else {
    const approval = identifier(options["--approval"], "--approval");
    const merge = commitSha(options["--merge-commit"], "--merge-commit", repo);
    defaultRef = oneLine(options["--default-ref"], "--default-ref", 200);
    need(refPattern.test(defaultRef) && !defaultRef.includes(".."), "--default-ref must be a refs/heads branch");
    localCommit = merge;
    mergeCommit = merge;
    decisionRef = approval;
  }
  const head = git(repo, ["rev-parse", "HEAD"]);
  need(head === localCommit, "status mirror must prepare from the bound local commit checkout");
  const record = createRecord({ ...options, "--repo": repository }, source, projection, localCommit, mergeCommit, decisionRef, defaultRef);
  record.baseSha = baseSha;
  record.headSha = headSha;
  record.intake = verifyBinding(repo, slug, record, source);

  const file = ledgerFile(repo, slug);
  const records = readLedger(file);
  const current = records.find((entry) => entry.eventId === record.eventId);
  if (current) {
    need(immutableBinding(current, {
      source: source.source, projection, reviewId: record.reviewId,
      baseSha, headSha, localCommit, mergeCommit, decisionRef,
      defaultRef, intake: record.intake,
    }), "mirror event is already bound to a different local projection");
    return { ok: true, command: "prepare", action: "existing", record: current };
  }
  need(!records.some((entry) => entry.source === source.source && entry.projection === projection &&
    entry.localCommit === localCommit), "local projection is already bound to another mirror event");
  need(!records.some((entry) => entry.source === source.source && entry.projection === "done"),
    "done projection is terminal for the local source");
  need(projectionRanks[projection] >= Math.max(0, ...records
    .filter((entry) => entry.source === source.source)
    .map((entry) => projectionRanks[entry.projection])),
  "projection is older than an already prepared local projection");
  publish(file, [...records, record]);
  return { ok: true, command: "prepare", action: "prepared", mode: contract.issueTracker, record };
}

function providerResult(output, record, source) {
  let value;
  try {
    value = JSON.parse(output);
  } catch (error) {
    throw new Error("status mirror provider must emit one JSON object", { cause: error });
  }
  const keys = Object.keys(value ?? {}).sort();
  need(JSON.stringify(keys) === JSON.stringify([...providerFields].sort()),
    "provider output must contain exactly source, projection, externalState and evidence");
  need(value.source === source.source && value.projection === record.projection,
    "provider output does not match the mirror projection");
  const expectedState = record.projection === "done" ? "closed" : "open";
  need(value.externalState === expectedState, `provider externalState must be ${expectedState}`);
  return { ...value, evidence: oneLine(value.evidence, "provider evidence", 500) };
}

function callProvider(repo, record, source, provider) {
  return execFileSync(provider, [
    "github", "issue", "project", source.owner, source.repository, String(source.issue),
    record.projection, record.eventId, record.localCommit, record.decisionRef,
  ], {
    encoding: "utf8",
    shell: false,
    timeout: 30000,
    maxBuffer: 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function syncMirror(repository, slug, args) {
  const options = parseArguments(args, [
    { name: "--event-id", required: true },
    { name: "--provider-command", required: true },
  ]);
  const repo = realpathSync(resolve(repository));
  need(slugPattern.test(slug), "slug must be kebab-case");
  const provider = oneLine(options["--provider-command"], "--provider-command", 500);
  need((provider.startsWith("/") || !/[/\\]/.test(provider)) && !provider.includes(".."),
    "--provider-command must be a PATH command or an absolute executable path");
  const contract = requireLocalContract(repo);
  const file = ledgerFile(repo, slug);
  const records = readLedger(file);
  const record = records.find((entry) => entry.eventId === options["--event-id"]);
  need(record, "status mirror intent has not been prepared");
  if (record.status === "synced") return { ok: true, command: "sync", action: "existing", mode: contract.issueTracker, record };

  const source = parseSource(record.source);
  const recordIndex = records.indexOf(record);
  const superseded = records.slice(recordIndex + 1).some((entry) => entry.source === record.source);
  need(!superseded, "mirror projection is superseded by a newer local projection");
  record.attempts += 1;
  record.lastAttemptAt = new Date().toISOString();
  let result;
  try {
    record.intake = verifyBinding(repo, slug, record, source, "sync");
    result = providerResult(callProvider(repo, record, source, provider), record, source);
    record.status = "synced";
    record.providerEvidence = result.evidence;
    record.lastError = null;
  } catch (error) {
    record.status = "pending";
    record.lastError = error.message.replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 1000);
    publish(file, records);
    throw error;
  }
  publish(file, records);
  return { ok: true, command: "sync", action: "synced", mode: contract.issueTracker, record };
}

async function main([command, repository, slug, ...args]) {
  need(repository && slug && slugPattern.test(slug), "usage: status-mirror.mjs prepare|sync|inspect REPO SLUG [...]");
  const repo = realpathSync(resolve(repository));
  if (command === "inspect") {
    const options = parseArguments(args, [{ name: "--event-id" }]);
    const file = ledgerFile(repo, slug);
    const records = readLedger(file);
    const filtered = options["--event-id"] === undefined
      ? records
      : records.filter((record) => record.eventId === options["--event-id"]);
    return { ok: true, command, mode: "local", records: filtered };
  }
  if (command === "prepare") return prepareMirror(repository, slug, args);
  if (command === "sync") return syncMirror(repository, slug, args);
  throw new Error("usage: status-mirror.mjs prepare|sync|inspect REPO SLUG [...]");
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exitCode = 1;
  }
}
