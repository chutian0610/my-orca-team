#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const tokenPattern = /^\d{2}-(?:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
const protocolVersion = 5;

function git(repo, args) {
  return execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();
}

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

function readSetup(repo) {
  try {
    const gate = JSON.parse(git(repo, ["show", "HEAD:.orca/docs/orca-setup.json"]));
    if (gate?.status !== "complete" || gate?.handoffProtocolVersion !== protocolVersion) {
      throw new Error("setup gate is incomplete or requires the current handoff protocol");
    }
    return gate;
  } catch (error) {
    throw new Error(`unable to read the setup gate at HEAD: ${error.message}`, { cause: error });
  }
}

function orca(args) {
  const command = process.env.ORCA_CLI_COMMAND || (process.platform === "linux" ? "orca-ide" : "orca");
  return JSON.parse(execFileSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }));
}

function listWorktrees(repo) {
  const result = orca(["worktree", "list", "--repo", `path:${repo}`, "--json"]);
  const worktrees = Array.isArray(result) ? result : result.worktrees;
  if (!Array.isArray(worktrees)) throw new Error("orca worktree list did not return worktrees");
  return worktrees;
}

function normalizeBranch(value) {
  return typeof value === "string" ? value.replace(/^refs\/heads\//, "") : "";
}

function reconcile(args, { cleanup = false } = {}) {
  const options = parseArguments(args, [
    { name: "--repo", required: true },
    { name: "--slug", required: true },
    { name: "--ticket", required: true },
    { name: "--worktree-id", required: true },
    { name: "--worktree-path", required: true },
  ]);
  const { "--repo": repository, "--slug": slug, "--ticket": ticket } = options;
  if (!slugPattern.test(slug)) throw new Error("--slug must be a kebab-case slug");
  if (!tokenPattern.test(ticket)) throw new Error("--ticket must be an NN-ticket-token");
  const common = git(resolve(repository), ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const lock = join(common, `orca-dispatch-${slug}.lock`);
  if (!statSync(lock, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("hold the repository and slug dispatch lock before accessing worktree state");
  }
  const setup = readSetup(resolve(repository));
  if (setup?.issueTracker !== "local") {
    throw new Error("worktree.mjs currently requires the local tracker");
  }
  const repo = realpathSync(resolve(repository));
  const expectedBranch = `ticket/${ticket}-${slug}`;
  const all = listWorktrees(repo);
  const matches = all.filter((worktree) => normalizeBranch(worktree.branch) === expectedBranch);
  if (matches.length !== 1) {
    throw new Error(`expected exactly one Orca worktree for ${expectedBranch}, found ${matches.length}`);
  }
  const worktree = matches[0];
  if (worktree.hostId !== "local") throw new Error(`Orca worktree host must be local, got ${worktree.hostId}`);
  if (worktree.baseRef !== `refs/heads/integrations/${slug}`) {
    throw new Error(`Orca worktree base is ${worktree.baseRef}, expected integrations/${slug}`);
  }
  if (worktree.id !== options["--worktree-id"]) {
    throw new Error("Orca worktree ID differs from the handoff record");
  }
  if (resolve(worktree.path) !== resolve(options["--worktree-path"])) {
    throw new Error("Orca worktree path differs from the handoff record");
  }
  if (!cleanup) {
    return {
      ok: true,
      action: "reconciled",
      slug,
      ticket,
      branch: `refs/heads/${expectedBranch}`,
      worktree,
    };
  }

  const result = orca(["worktree", "rm", "--worktree", `id:${worktree.id}`, "--delete-branch", "--json"]);
  if (result.removed !== true) {
    throw new Error(`Orca did not confirm worktree removal: ${JSON.stringify(result)}`);
  }
  const remaining = listWorktrees(repo).filter((entry) => normalizeBranch(entry.branch) === expectedBranch);
  if (remaining.length !== 0) throw new Error("Orca still lists the removed worktree");
  let branchStillExists = "";
  try {
    branchStillExists = execFileSync("git", ["-C", repo, "rev-parse", "--verify", "--quiet", expectedBranch], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    branchStillExists = "";
  }
  const branchDeleteOutcome = result.branchDeleteOutcome ?? "deleted";
  if (branchStillExists !== "" && branchDeleteOutcome !== "preserved") {
    throw new Error(`Orca left ticket branch ${expectedBranch} without a preserved outcome`);
  }
  return {
    ok: true,
    action: "removed",
    slug,
    ticket,
    branch: `refs/heads/${expectedBranch}`,
    removedWorktree: worktree,
    branchDeleteOutcome,
    branchStillExists: branchStillExists !== "",
  };
}

function main([command, ...args]) {
  if (command === "reconcile") return reconcile(args);
  if (command === "remove") return reconcile(args, { cleanup: true });
  throw new Error("usage: worktree.mjs reconcile|remove --repo REPO --slug SLUG --ticket TICKET --worktree-id ID --worktree-path PATH");
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exitCode = 1;
  }
}
