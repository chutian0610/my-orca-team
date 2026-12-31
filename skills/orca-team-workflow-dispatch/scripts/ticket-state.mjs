#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const protocolVersion = 5;
const shaPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const tokenPattern = /^\d{2}-(?:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
const allowedTransitions = new Map([
  ["ready-for-agent", ["in-progress"]],
  ["in-progress", ["done", "blocked"]],
  ["done", ["in-progress"]],
  ["blocked", ["in-progress"]],
]);

function parseArguments(args, definitions) {
  const values = {};
  for (const definition of definitions) values[definition.name] = definition.default;
  for (let index = 0; index < args.length;) {
    const name = args[index];
    const definition = definitions.find((entry) => entry.name === name);
    if (!definition) throw new Error(`unknown option: ${name}`);
    if (index + 1 >= args.length) throw new Error(`missing value for ${name}`);
    values[name] = args[index + 1];
    index += 2;
  }
  for (const definition of definitions) {
    if (definition.required && values[definition.name] === undefined) {
      throw new Error(`missing required option: ${definition.name}`);
    }
  }
  return values;
}

function git(repo, args, { allowedCodes = [0] } = {}) {
  try {
    return {
      ok: true,
      code: 0,
      stdout: execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
    };
  } catch (error) {
    const code = error.status ?? 1;
    return {
      ok: allowedCodes.includes(code),
      code,
      stdout: error.stdout ?? "",
      stderr: error.stderr?.trim() ?? error.message,
    };
  }
}

function readLocalSetup(repo) {
  const path = ".orca/docs/orca-setup.json";
  const committed = git(repo, ["show", `HEAD:${path}`]);
  if (!committed.ok) throw new Error(`${path} is missing or unreadable at HEAD: ${committed.stderr}`);
  let value;
  try {
    value = JSON.parse(committed.stdout);
  } catch (error) {
    throw new Error(`${path} is malformed at HEAD: ${error.message}`, { cause: error });
  }
  if (value?.status !== "complete" || value?.handoffProtocolVersion !== protocolVersion) {
    throw new Error(`${path} is incomplete or requires handoff protocol ${protocolVersion}`);
  }
  if (value?.issueTracker !== "local") {
    throw new Error(`ticket-state currently requires the local tracker; configured mode is ${value?.issueTracker}`);
  }
  return value;
}

function readTicket(content, label) {
  const lineEnding = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(lineEnding);
  const statusIndexes = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.startsWith("Status:"));
  if (statusIndexes.length !== 1) throw new Error(`${label} must contain exactly one Status line`);
  const status = statusIndexes[0].line.trim();
  if (!/^Status: (ready-for-agent|in-progress|done|blocked)$/.test(status)) {
    throw new Error(`${label} has an invalid ticket status: ${status}`);
  }
  return { lineEnding, lines, statusIndex: statusIndexes[0].index, status };
}

function withStatus(content, status) {
  const ticket = readTicket(content, "HEAD");
  const lines = [...ticket.lines];
  lines[ticket.statusIndex] = `Status: ${status}`;
  return lines.join(ticket.lineEnding);
}

function previousCommitChangesOnlyTicketStatus(repo, path, from, to) {
  const files = git(repo, ["diff", "--name-only", "HEAD^..HEAD", "--", path]);
  if (!files.ok) throw new Error(`unable to inspect the previous status commit: ${files.stderr}`);
  if (files.stdout.trim().split(/\r?\n/).filter(Boolean).join("/") !== path) return false;

  const counts = git(repo, ["diff", "--numstat", "HEAD^..HEAD", "--", path]);
  if (!counts.ok) throw new Error(`unable to inspect the previous status commit: ${counts.stderr}`);
  const [added, deleted] = counts.stdout.trim().split(/\t/);
  if (added !== "1" || deleted !== "1") return false;

  const previous = git(repo, ["show", `HEAD^:${path}`]);
  const current = git(repo, ["show", `HEAD:${path}`]);
  if (!previous.ok || !current.ok) {
    throw new Error(`unable to read the previous status commit: ${previous.stderr || current.stderr}`);
  }
  return readTicket(previous.stdout, "HEAD^").status === `Status: ${from}` &&
    readTicket(current.stdout, "HEAD").status === `Status: ${to}`;
}

function validateIntegrationHead(repo, slug, reviewedHead) {
  const branch = git(repo, ["branch", "--show-current"]);
  if (!branch.ok) throw new Error(`unable to identify the current branch: ${branch.stderr}`);
  const expectedBranch = `integrations/${slug}`;
  if (branch.stdout.trim() !== expectedBranch) {
    throw new Error(`ticket bookkeeping requires ${expectedBranch}; current branch is ${branch.stdout.trim() || "detached HEAD"}`);
  }

  if (reviewedHead === undefined) return;
  if (!shaPattern.test(reviewedHead)) throw new Error("--reviewed-head must be a full commit SHA");
  const head = git(repo, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).stdout.trim();
  const headParents = git(repo, ["rev-list", "--parents", "-n", "1", "HEAD"]).stdout.trim().split(/\s+/);
  const parent = git(repo, ["rev-parse", "--verify", "--quiet", "HEAD^^{commit}"]).stdout.trim();
  const parentParents = git(repo, ["rev-list", "--parents", "-n", "1", "HEAD^"]).stdout.trim().split(/\s+/);
  const headIsMerge = head !== "" && headParents.length === 3 && headParents[2] === reviewedHead;
  const parentIsMerge = parent !== "" && parentParents.length === 3 && parentParents[2] === reviewedHead;
  if (!headIsMerge && !parentIsMerge) {
    throw new Error("done bookkeeping must run immediately after the reviewed merge or be retried after its status commit");
  }
}

function commitStatus(args) {
  const options = parseArguments(args, [
    { name: "--repo", required: true },
    { name: "--slug", required: true },
    { name: "--ticket", required: true },
    { name: "--from", required: true },
    { name: "--to", required: true },
    { name: "--reviewed-head" },
    { name: "--owner-approval" },
  ]);
  const repo = resolve(options["--repo"]);
  const slug = options["--slug"];
  const ticket = options["--ticket"];
  const from = options["--from"];
  const to = options["--to"];
  const reviewedHead = options["--reviewed-head"];
  const ownerApproval = options["--owner-approval"]?.trim();
  if (!slugPattern.test(slug) || !tokenPattern.test(ticket)) {
    throw new Error("--slug must be a kebab-case token and --ticket must be an NN-ticket-token");
  }
  if (!allowedTransitions.get(from)?.includes(to)) {
    throw new Error(`unsupported ticket status transition: ${from} -> ${to}`);
  }
  if ((from === "in-progress" && to === "done") !== (reviewedHead !== undefined)) {
    throw new Error("--reviewed-head is required only for in-progress -> done");
  }
  if ((from === "blocked" && to === "in-progress") !== (ownerApproval !== undefined)) {
    throw new Error("--owner-approval is required only for blocked -> in-progress");
  }
  if (ownerApproval !== undefined && (ownerApproval === "" || ownerApproval.length > 200 || /[\x00-\x1f\x7f]/.test(ownerApproval))) {
    throw new Error("--owner-approval must be a one-line owner approval reference of at most 200 characters");
  }

  readLocalSetup(repo);
  const path = `.orca/${slug}/issues/${ticket}.md`;
  if (isAbsolute(path) || path.includes("..")) throw new Error("ticket path escaped the repository");
  validateIntegrationHead(repo, slug, reviewedHead);
  if (!git(repo, ["cat-file", "-e", `HEAD:${path}`]).ok) {
    throw new Error(`${path} is not tracked at HEAD`);
  }

  const head = git(repo, ["rev-parse", "HEAD"]).stdout.trim();
  const headRead = git(repo, ["show", `HEAD:${path}`]);
  if (!headRead.ok) throw new Error(`unable to read ${path} at HEAD: ${headRead.stderr}`);
  const headContent = headRead.stdout;
  const headStatus = readTicket(headContent, "HEAD").status;
  if (headStatus !== `Status: ${from}` && headStatus !== `Status: ${to}`) {
    throw new Error(`HEAD ticket status is ${headStatus.slice("Status: ".length)}, expected ${from}`);
  }

  const absolutePath = resolve(repo, path);
  if (!existsSync(absolutePath) || !statSync(absolutePath).isFile()) {
    throw new Error(`${path} is missing from the working tree`);
  }
  const unstaged = git(repo, ["reset", "-q", "--", path]);
  if (!unstaged.ok) throw new Error(`unable to inspect ${path} outside the index: ${unstaged.stderr}`);
  const worktreeStatus = git(repo, ["status", "--porcelain=v1", "--untracked-files=all", "--", path]);
  if (!worktreeStatus.ok) throw new Error(`unable to inspect ${path}: ${worktreeStatus.stderr}`);
  const observedStatus = worktreeStatus.stdout.trimEnd();
  if (observedStatus !== "" && observedStatus !== ` M ${path}`) {
    throw new Error(`${path} has unexpected index or worktree state`);
  }

  const workingContent = readFileSync(absolutePath, "utf8");
  const workingStatus = readTicket(workingContent, "working tree").status;
  if (workingStatus !== `Status: ${from}` && workingStatus !== `Status: ${to}`) {
    throw new Error(`working-tree ticket status is ${workingStatus.slice("Status: ".length)}; expected ${from} before the transition or ${to} on retry`);
  }

  const desiredContent = withStatus(headContent, to);
  if (headStatus === `Status: ${to}`) {
    if (workingContent !== desiredContent) throw new Error(`${path} has drift unrelated to this ticket transition`);
    const recovered = previousCommitChangesOnlyTicketStatus(repo, path, from, to);
    if (!recovered) throw new Error(`HEAD already has ${to} but is not a recognizable ticket bookkeeping commit`);
    return {
      ok: true,
      action: "already-committed",
      branch: `integrations/${slug}`,
      ticket: path,
      from,
      to,
      commit: head,
      ...(reviewedHead === undefined ? {} : { reviewedHead }),
      ...(ownerApproval === undefined ? {} : { ownerApproval }),
    };
  }

  if (workingContent !== headContent && workingContent !== desiredContent) {
    throw new Error(`${path} has drift unrelated to this ticket transition`);
  }
  writeFileSync(absolutePath, desiredContent, { mode: 0o644 });
  const added = git(repo, ["add", "--", path]);
  if (!added.ok) throw new Error(`unable to stage ${path}: ${added.stderr}`);
  const whitespace = git(repo, ["diff", "--check", "--cached", "--", path], { allowedCodes: [0, 2] });
  if (!whitespace.ok) throw new Error(`ticket bookkeeping has whitespace errors: ${whitespace.stdout || whitespace.stderr}`);
  const message = `chore(orca): ticket ${ticket} ${to}` +
    (reviewedHead === undefined ? "" : ` (merged ${reviewedHead.slice(0, 12)})`) +
    (ownerApproval === undefined ? "" : ` (owner-approved ${ownerApproval})`);
  const commit = git(repo, ["commit", "-m", message, "--", path]);
  if (!commit.ok) throw new Error(`unable to commit ${path}: ${commit.stderr}`);

  const newHead = git(repo, ["rev-parse", "HEAD"]).stdout.trim();
  const clean = git(repo, ["diff", "--quiet", "--", path], { allowedCodes: [0, 1] });
  if (newHead === head || clean.code !== 0) {
    throw new Error(`ticket bookkeeping did not produce a clean commit for ${path}`);
  }
  return {
    ok: true,
    action: "committed",
    branch: `integrations/${slug}`,
    ticket: path,
    from,
    to,
    commit: newHead,
    parent: head,
    ...(reviewedHead === undefined ? {} : { reviewedHead }),
    ...(ownerApproval === undefined ? {} : { ownerApproval }),
  };
}

function main(args) {
  const [command, ...rest] = args;
  if (command === "commit-status") return commitStatus(rest);
  throw new Error("usage: ticket-state.mjs commit-status --repo REPO --slug SLUG --ticket TICKET --from STATUS --to STATUS [--reviewed-head SHA] [--owner-approval REF]");
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exitCode = 1;
  }
}
