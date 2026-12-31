#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const protocolVersion = 5;
const shaPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const refPattern = /^refs\/(?:heads|remotes)\/[A-Za-z0-9][A-Za-z0-9/._-]*$/;

class GateFailure extends Error {
  constructor(result) {
    super(result.failures[0]?.message ?? "workflow gate failed");
    this.result = result;
  }
}

function relativeArtifact(value, label) {
  if (typeof value !== "string" || value.trim() === "" || isAbsolute(value) || value.includes("\\") || value.includes(":")) {
    throw new Error(`${label} must be a repository-relative artifact path`);
  }
  const parts = value.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part.endsWith(".lock"))) {
    throw new Error(`${label} must be a repository-relative artifact path`);
  }
  return value;
}

function parseArguments(args, definitions) {
  const values = {};
  for (const definition of definitions) {
    values[definition.name] = definition.default ?? (definition.repeat ? [] : undefined);
  }
  for (let index = 0; index < args.length;) {
    const name = args[index];
    const definition = definitions.find((entry) => entry.name === name);
    if (!definition) throw new Error(`unknown option: ${name}`);
    if (definition.repeat) {
      values[name] ??= [];
      while (args[index + 1] && !definitions.some((entry) => entry.name === args[index + 1])) {
        values[name].push(args[index + 1]);
        index += 1;
      }
      if (values[name].length === 0) throw new Error(`missing value for ${name}`);
    } else {
      if (index + 1 >= args.length) throw new Error(`missing value for ${name}`);
      values[name] = args[index + 1];
      index += 1;
    }
    index += 1;
  }
  for (const definition of definitions) {
    if (definition.required && (values[definition.name] === undefined || values[definition.name].length === 0)) {
      throw new Error(`missing required option: ${definition.name}`);
    }
  }
  return values;
}

function commandDefinition(command, definitions) {
  if (!definitions) {
    throw new Error("usage: gate.mjs setup-contract --repo REPO | implementation-workbench --repo REPO --intake PATH --spec PATH --slug SLUG --tickets-dir PATH [--path PATH]... | fixed-point --repo REPO --base SHA --head SHA [--base-ref REF] [--head-ref REF] | final-report-path --repo REPO --slug SLUG --review-id ID");
  }
  return parseArguments(command, definitions);
}

function shellQuote(value) {
  return /^[A-Za-z0-9@%+=:,./_-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
}

function git(repo, args, { allowedCodes = [0] } = {}) {
  try {
    const stdout = execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
    return { ok: true, code: 0, stdout };
  } catch (error) {
    const code = error.status ?? 1;
    return { ok: allowedCodes.includes(code), code, stdout: error.stdout ?? "", stderr: error.stderr?.trim() ?? error.message };
  }
}

function commandText(args) {
  return `git ${args.map(shellQuote).join(" ")}`;
}

function repositoryPath(repo, value) {
  const resolved = resolve(repo, value);
  return resolved.startsWith(resolve(repo) + sep) ? resolved : null;
}

function walkFiles(root) {
  if (!statSync(root).isDirectory()) return [root];
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === ".git") return [];
    const path = join(root, entry.name);
    return entry.isDirectory() ? walkFiles(path) : [path];
  });
}

function result(gate, checks, failures, paths) {
  const output = {
    gate,
    ok: failures.length === 0,
    protocolVersion,
    checks,
    paths,
    failures,
  };
  if (!output.ok) throw new GateFailure(output);
  return output;
}

function checkFailure(id, message, evidence) {
  return { id, message, evidence };
}

function readSetupGate(repo) {
  const path = ".orca/docs/orca-setup.json";
  const absolutePath = repositoryPath(repo, path);
  if (!absolutePath || !existsSync(absolutePath)) return { path, exists: false };
  try {
    return { path, exists: true, value: JSON.parse(statSync(absolutePath).isFile() ? execGitRead(repo, path) : "not-a-file") };
  } catch (error) {
    return { path, exists: true, error: error.message };
  }
}

function execGitRead(repo, path) {
  return execFileSync("git", ["-C", repo, "show", `HEAD:${path}`], { encoding: "utf8" });
}

function committedPaths(repo, path) {
  const listed = git(repo, ["ls-tree", "-r", "--name-only", "--full-tree", "HEAD", "--", path]);
  return listed.ok ? listed.stdout.split(/\r?\n/).filter(Boolean) : [];
}

function checkPathAtHead(repo, path) {
  const absolutePath = repositoryPath(repo, path);
  if (!absolutePath || !existsSync(absolutePath)) {
    return {
      failures: [checkFailure("path-at-head", `${path} is missing from the working tree`, { path })],
      paths: [path],
    };
  }

  const worktreeFiles = walkFiles(absolutePath)
    .map((file) => relative(repo, file).replaceAll(sep, "/"))
    .sort();
  const headFiles = committedPaths(repo, path).sort();
  const missing = worktreeFiles.filter((file) => !headFiles.includes(file));
  const deleted = headFiles.filter((file) => !worktreeFiles.includes(file));
  const failures = [];
  if (missing.length > 0) failures.push(checkFailure("path-at-head", `${path} has files not tracked at HEAD`, { path, files: missing }));
  if (deleted.length > 0) failures.push(checkFailure("path-at-head", `${path} has HEAD files missing from the working tree`, { path, files: deleted }));
  if (worktreeFiles.length === 0 && headFiles.length === 0) {
    failures.push(checkFailure("path-at-head", `${path} has no files`, { path }));
  }

  const diff = git(repo, ["diff", "--quiet", "--", path], { allowedCodes: [0, 1] });
  if (diff.code === 1) failures.push(checkFailure("path-clean", `${path} has uncommitted tracked changes`, { path }));
  if (!diff.ok && diff.code !== 1) failures.push(checkFailure("path-clean", `unable to diff ${path}: ${diff.stderr}`, { path }));

  const status = git(repo, ["status", "--porcelain=v1", "--untracked-files=all", "--", path]);
  if (!status.ok) {
    failures.push(checkFailure("path-clean", `unable to inspect ${path}: ${status.stderr}`, { path }));
  } else if (status.stdout.trim() !== "") {
    failures.push(checkFailure("path-clean", `${path} has working-tree drift`, { path, status: status.stdout.trim().split(/\r?\n/) }));
  }
  return { failures, paths: worktreeFiles.length > 0 ? worktreeFiles : [path] };
}

function suggestedCommands(paths) {
  const commands = paths.map((path) => commandText(["cat-file", "-e", `HEAD:${path}`]));
  commands.push(commandText(["diff", "--quiet", "--", ...paths]));
  commands.push(commandText(["status", "--porcelain=v1", "--untracked-files=all", "--", ...paths]));
  return commands;
}

function verifyCommittedPaths(gate, repo, paths, preliminaryFailures = []) {
  const checks = [];
  const failures = [];
  const failedPaths = [];
  for (const path of paths) {
    const checked = checkPathAtHead(repo, path);
    if (checked.failures?.length > 0) {
      failures.push(...checked.failures);
      failedPaths.push(...checked.paths);
    } else {
      checks.push({ id: "committed-clean", path, ok: true });
    }
  }
  failures.unshift(...preliminaryFailures);
  if (failures.length > 0) {
    failures.push(checkFailure("owner-commit-required", "ask the owner to commit the listed paths and rerun this gate", {
      commands: suggestedCommands([...new Set(failedPaths)].sort()),
    }));
  }
  return result(gate, checks, failures, paths);
}

function setupContract(args) {
  const options = commandDefinition(args, [
    { name: "--repo", required: true },
    { name: "--path", repeat: true },
  ]);
  const repo = resolve(options["--repo"]);
  const gate = readSetupGate(repo);
  const checks = [];
  const failures = [];
  const paths = [
    "AGENTS.md",
    ".orca/docs/issue-tracker.md",
    ".orca/docs/triage-labels.md",
    ".orca/docs/domain.md",
    ".orca/docs/orca-team.md",
    ".orca/docs/orca-workflow.json",
    ".orca/docs/orca-setup.json",
  ];

  if (!gate.exists) {
    failures.push(checkFailure("setup-gate", ".orca/docs/orca-setup.json is missing", { path: gate.path }));
  } else if (gate.error) {
    failures.push(checkFailure("setup-gate", `setup gate is malformed: ${gate.error}`, { path: gate.path }));
  } else {
    const value = gate.value;
    if (value?.status !== "complete") failures.push(checkFailure("setup-gate", "setup gate is not complete", { path: gate.path, status: value?.status }));
    if (value?.handoffProtocolVersion !== protocolVersion) {
      failures.push(checkFailure("setup-gate", `setup gate must use handoffProtocolVersion ${protocolVersion}`, {
        path: gate.path,
        actual: value?.handoffProtocolVersion,
      }));
    }
    if (value?.workflowConfig !== ".orca/docs/orca-workflow.json") {
      failures.push(checkFailure("setup-gate", "setup gate does not bind the canonical workflow configuration", {
        path: gate.path,
        actual: value?.workflowConfig,
      }));
    }
    if (value?.issueTracker !== "local") {
      failures.push(checkFailure("setup-gate", "setup gate does not declare local tracker mode", {
        path: gate.path,
        actual: value?.issueTracker,
      }));
    } else {
      checks.push({ id: "tracker-mode", path: gate.path, mode: "local", ok: true });
    }
    for (const skill of ["orca-team-workflow-event", "orca-team-workflow-dispatch", "orca-team-workflow-gate"]) {
      if (!value?.requiredSkills?.includes(skill)) {
        failures.push(checkFailure("setup-gate", `setup gate does not require ${skill}`, { path: gate.path }));
      }
    }
  }

  if (existsSync(join(repo, "CLAUDE.md"))) paths.push("CLAUDE.md");
  if (existsSync(join(repo, ".orca/docs/adr"))) paths.push(".orca/docs/adr");
  if (existsSync(join(repo, "docs/adr"))) {
    failures.push(checkFailure("adr-layout", "legacy docs/adr must be migrated to .orca/docs/adr by setup", { path: "docs/adr" }));
  }
  paths.push(...options["--path"].map((path) => relativeArtifact(path, "--path")));
  const committed = verifyCommittedPaths("setup-contract", repo, paths.sort(), failures);
  return result(gate, [...checks, ...committed.checks], committed.failures, committed.paths);
}

function implementationWorkbench(args) {
  const options = commandDefinition(args, [
    { name: "--repo", required: true },
    { name: "--intake", required: true },
    { name: "--spec", required: true },
    { name: "--slug", required: true },
    { name: "--tickets-dir" },
    { name: "--path", repeat: true },
  ]);
  const repo = resolve(options["--repo"]);
  const spec = relativeArtifact(options["--spec"], "--spec");
  const slug = options["--slug"];
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error("--slug must be a kebab-case slug");
  const intake = relativeArtifact(options["--intake"], "--intake");
  const intakePath = new RegExp(`^\\.orca/intake/(?:\\d{4}-\\d{2}-\\d{2}-)?${slug}\\.md$`);
  if (!intakePath.test(intake)) throw new Error(`--intake must name the .orca/intake Markdown file for ${slug}; got ${intake}`);
  const specDirectory = `.orca/${slug}/spec`;
  if (!spec.startsWith(`${specDirectory}/`)) {
    throw new Error(`--spec must be a file inside ${specDirectory}/; got ${spec}`);
  }
  const ticketsDirectory = options["--tickets-dir"] === undefined ? undefined : relativeArtifact(options["--tickets-dir"], "--tickets-dir");
  const paths = [intake, spec];

  const gate = readSetupGate(repo);
  if (!gate.exists || gate.error || gate.value?.status !== "complete" ||
      gate.value?.handoffProtocolVersion !== protocolVersion ||
      gate.value?.workflowConfig !== ".orca/docs/orca-workflow.json" ||
      gate.value?.issueTracker !== "local") {
    throw new Error("run setup-contract first; implementation-workbench requires a complete protocol-5 local setup gate bound to the canonical workflow configuration");
  }
  if (!ticketsDirectory) throw new Error("local mode requires --tickets-dir");
  const issuesDirectory = `.orca/${slug}/issues`;
  if (ticketsDirectory !== issuesDirectory) {
    throw new Error(`--tickets-dir must be ${issuesDirectory}; got ${ticketsDirectory}`);
  }
  paths.push(ticketsDirectory);

  const failures = [];
  for (const [id, path] of [["intake-file", intake], ["spec-file", spec]]) {
    const entry = lstatSync(join(repo, path), { throwIfNoEntry: false });
    const committed = git(repo, ["ls-tree", "--full-tree", "HEAD", "--", `:(literal)${path}`]);
    if ((entry && !entry.isFile()) || (committed.stdout && !/^100(?:644|755) blob /.test(committed.stdout))) {
      failures.push(checkFailure(id, `${path} must be a regular file in the worktree and at HEAD`, { path }));
    }
  }
  if (existsSync(join(repo, "docs/adr"))) {
    failures.push(checkFailure("adr-layout", "legacy docs/adr must be migrated to .orca/docs/adr by setup", { path: "docs/adr" }));
  }
  for (const path of [`.orca/${slug}/returns.md`, "GLOSSARY.md", ".orca/docs/adr"]) {
    const absolutePath = repositoryPath(repo, path);
    if (absolutePath && existsSync(absolutePath)) paths.push(path);
  }
  paths.push(...options["--path"].map((path) => relativeArtifact(path, "--path")));
  return verifyCommittedPaths("implementation-workbench", repo, [...new Set(paths)].sort(), failures);
}

function fixedPoint(args) {
  const options = commandDefinition(args, [
    { name: "--repo", required: true },
    { name: "--base", required: true },
    { name: "--head", required: true },
    { name: "--base-ref" },
    { name: "--head-ref" },
  ]);
  const repo = resolve(options["--repo"]);
  const base = options["--base"].toLowerCase();
  const head = options["--head"].toLowerCase();
  const baseRef = options["--base-ref"];
  const headRef = options["--head-ref"];
  if (!shaPattern.test(base)) throw new Error("--base must be a full commit SHA");
  if (!shaPattern.test(head)) throw new Error("--head must be a full commit SHA");
  for (const [label, ref] of [["--base-ref", baseRef], ["--head-ref", headRef]]) {
    if (ref !== undefined && !refPattern.test(ref)) throw new Error(`${label} must be a fully qualified refs/heads or refs/remotes ref`);
  }

  const checks = [];
  const failures = [];
  const resolveCommit = (label, value) => {
    const resolved = git(repo, ["rev-parse", "--verify", "--quiet", `${value}^{commit}`]);
    const actual = resolved.stdout.trim();
    if (!resolved.ok || actual !== value) {
      failures.push(checkFailure("commit-resolves", `${label} does not resolve to the supplied commit`, { expected: value, actual, stderr: resolved.stderr }));
    } else {
      checks.push({ id: "commit-resolves", label, commit: actual, ok: true });
    }
    return actual;
  };
  resolveCommit("base", base);
  resolveCommit("head", head);

  const resolveRef = (label, ref, expected) => {
    if (ref === undefined) return;
    const actual = git(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).stdout.trim();
    if (actual !== expected) {
      failures.push(checkFailure("ref-binding", `${label} no longer points at the supplied commit`, { ref, expected, actual }));
    } else {
      checks.push({ id: "ref-binding", label, ref, commit: actual, ok: true });
    }
  };
  resolveRef("base-ref", baseRef, base);
  resolveRef("head-ref", headRef, head);

  const headActual = git(repo, ["rev-parse", "--verify", "--quiet", "HEAD"]).stdout.trim();
  if (headActual !== head) {
    failures.push(checkFailure("head-checkout", "HEAD is not at the reviewed commit", { expected: head, actual: headActual }));
  } else {
    checks.push({ id: "head-checkout", commit: headActual, ok: true });
  }

  const status = git(repo, ["status", "--porcelain=v1", "--untracked-files=all"]);
  if (!status.ok) {
    failures.push(checkFailure("clean-worktree", `unable to inspect the worktree: ${status.stderr}`));
  } else if (status.stdout.trim() !== "") {
    failures.push(checkFailure("clean-worktree", "the worktree is not clean", { status: status.stdout.trim().split(/\r?\n/) }));
  } else {
    checks.push({ id: "clean-worktree", ok: true });
  }

  const ancestor = git(repo, ["merge-base", "--is-ancestor", base, head], { allowedCodes: [0, 1] });
  if (ancestor.code !== 0) {
    failures.push(checkFailure("ancestor", "base is not an ancestor of head", { base, head, stderr: ancestor.stderr }));
  } else {
    checks.push({ id: "ancestor", base, head, ok: true });
  }

  const diff = git(repo, ["diff", "--quiet", `${base}...${head}`], { allowedCodes: [0, 1] });
  if (!diff.ok && diff.code !== 1) {
    failures.push(checkFailure("non-empty-diff", `unable to inspect the reviewed diff: ${diff.stderr}`, { base, head }));
  } else if (diff.code === 0) {
    failures.push(checkFailure("non-empty-diff", "the reviewed commit pair has an empty diff", { base, head }));
  } else {
    checks.push({ id: "non-empty-diff", base, head, ok: true });
  }

  return result("fixed-point", checks, failures, []);
}

function main(args) {
  const [command, ...rest] = args;
  if (command === "setup-contract") return setupContract(rest);
  if (command === "implementation-workbench") return implementationWorkbench(rest);
  if (command === "fixed-point") return fixedPoint(rest);
  if (command === "final-report-path") return finalReportPath(rest);
  return commandDefinition(command, undefined);
}

function finalReportPath(args) {
  const { "--repo": repo, "--slug": slug, "--review-id": reviewId } = parseArguments(args, [
    { name: "--repo", required: true },
    { name: "--slug", required: true },
    { name: "--review-id", required: true },
  ]);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error("--slug must be a kebab-case slug");
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(reviewId)) throw new Error("--review-id must be an identifier token");
  const common = git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!common.ok) throw new Error("unable to resolve the shared Git directory");
  const directory = realpathSync(common.stdout.trimEnd());
  const path = join(directory, "orca-final-reports", slug, `${encodeURIComponent(reviewId)}.md`);
  for (const candidate of [join(directory, "orca-final-reports"), join(path, "..")]) {
    const entry = lstatSync(candidate, { throwIfNoEntry: false });
    if (entry && !entry.isDirectory()) throw new Error(`invalid final-spec report directory: ${candidate}`);
  }
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) throw new Error(`invalid final-spec report file: ${path}`);
  return { ok: true, path };
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2)), null, 2));
  } catch (error) {
    if (error instanceof GateFailure) {
      console.error(JSON.stringify(error.result, null, 2));
    } else {
      console.error(error.message);
    }
    process.exitCode = 1;
  }
}
