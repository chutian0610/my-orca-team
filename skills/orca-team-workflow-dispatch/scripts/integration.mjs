#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, realpathSync, rmdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { localTicketBranches, ticketBranches, tokenPattern } from "./ticket-branch.mjs";
import { commitChangesOnlyTicketStatus } from "./ticket-state.mjs";

const shaPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const defaultRefPattern = /^refs\/heads\/[A-Za-z0-9][A-Za-z0-9/._-]*$/;

function git(repo, args, { allowedCodes = [0], captureError = false } = {}) {
  try {
    return {
      ok: true,
      code: 0,
      stdout: execFileSync("git", ["-C", repo, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trimEnd(),
    };
  } catch (error) {
    const code = error.status ?? 1;
    if (allowedCodes.includes(code)) {
      return { ok: true, code, stdout: error.stdout?.trimEnd() ?? "", stderr: error.stderr?.trim() ?? error.message };
    }
    throw new Error(captureError && error.stderr ? error.stderr.trim() : `git ${args.join(" ")} failed: ${error.message}`);
  }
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

function requireLock(repo, slug) {
  const common = git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout;
  const lock = join(common, `orca-dispatch-${slug}.lock`);
  if (!statSync(lock, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("hold the repository and slug dispatch lock before inspecting or merging");
  }
}

function verifySetup(repo, ref = "HEAD") {
  try {
    const gate = JSON.parse(git(repo, ["show", `${ref}:.orca/docs/orca-setup.json`]).stdout);
    if (gate?.status !== "complete" || gate?.handoffProtocolVersion !== 5 || gate?.issueTracker !== "local") {
      throw new Error("setup gate is not a complete local tracker gate");
    }
  } catch (error) {
    throw new Error(`unable to validate setup gate at ${ref}: ${error.message}`, { cause: error });
  }
}

function commitAt(repo, ref) {
  return git(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).stdout;
}

function checkedOutRef(repo) {
  return git(repo, ["symbolic-ref", "--quiet", "HEAD"], { allowedCodes: [0, 1] }).stdout;
}

function parentsOf(repo, commit) {
  const parents = git(repo, ["show", "-s", "--format=%P", commit]).stdout;
  return parents ? parents.split(/\s+/) : [];
}

function matchesMerge(repo, commit, base, head) {
  const parents = parentsOf(repo, commit);
  if (parents.length !== 2 || parents[0] !== base || parents[1] !== head) return false;
  const [mergedTree, reviewedTree] = git(repo, ["rev-parse", `${commit}^{tree}`, `${head}^{tree}`]).stdout.split("\n");
  return mergedTree === reviewedTree;
}

function verifyReviewedPair(repo, base, head) {
  git(repo, ["merge-base", "--is-ancestor", base, head]);
  const diff = git(repo, ["diff", "--quiet", `${base}...${head}`], { allowedCodes: [0, 1] });
  if (diff.code === 0) throw new Error("the reviewed commit pair has an empty diff");
}

function verifyMergePaths(repo, base, head) {
  // A non-fast-forward merge can overwrite ignored files even with --no-overwrite-ignore.
  const changes = git(repo, ["diff", "--no-renames", "--name-status", "--diff-filter=AD", "-z", base, head, "--"]).stdout.split("\0");
  const deleted = new Set();
  const deletedByCase = new Set();
  const added = [];
  for (let index = 0; index + 1 < changes.length; index += 2) {
    const path = changes[index + 1];
    if (changes[index] === "D") {
      deleted.add(path);
      deletedByCase.add(path.toLowerCase());
    } else {
      added.push(path);
    }
  }
  for (const path of added) {
    const components = path.split("/");
    for (let length = 1; length <= components.length; length += 1) {
      const prefix = components.slice(0, length).join("/");
      const entry = lstatSync(join(repo, prefix), { throwIfNoEntry: false });
      if (!entry) break;
      const directory = entry.isDirectory();
      if (directory && length < components.length) continue;
      if (!directory && deleted.has(prefix)) break;
      if (directory || deletedByCase.has(prefix.toLowerCase())) {
        const pathspec = directory ? `:(literal)${prefix}` : `:(icase,literal)${prefix}`;
        const untracked = git(repo, ["ls-files", "--others", "--directory", "-z", "--", pathspec]).stdout;
        if (untracked === "") break;
      }
      throw new Error(`local data would be overwritten by merge at ${prefix}`);
    }
  }
}

function mergeReviewedHead(repo, base, head, message) {
  verifyMergePaths(repo, base, head);
  git(repo, ["merge", "--no-ff", "--no-overwrite-ignore", "-m", message, head], { captureError: true });
  const mergeCommit = commitAt(repo, "HEAD");
  if (!matchesMerge(repo, mergeCommit, base, head)) {
    throw new Error("merge commit does not match the reviewed parents and tree");
  }
  return mergeCommit;
}

function ticketMerge(args, inspect) {
  const options = parseArguments(args, [
    { name: "--repo", required: true },
    { name: "--slug", required: true },
    { name: "--ticket", required: true },
    { name: "--base", required: true },
    { name: "--head", required: true },
  ]);
  const { "--repo": repository, "--slug": slug, "--ticket": ticket } = options;
  const base = options["--base"].toLowerCase();
  const head = options["--head"].toLowerCase();
  if (!slugPattern.test(slug)) throw new Error("--slug must be a kebab-case slug");
  if (!tokenPattern.test(ticket)) throw new Error("--ticket must be an NN-ticket-token");
  if (!shaPattern.test(base) || !shaPattern.test(head)) throw new Error("--base and --head must be full commit SHAs");
  const repo = realpathSync(resolve(repository));
  requireLock(repo, slug);
  verifySetup(repo);
  const integrationRef = `refs/heads/integrations/${slug}`;
  if (checkedOutRef(repo) !== integrationRef) {
    throw new Error("ticket merge requires the integration branch checkout");
  }
  const tip = commitAt(repo, integrationRef);
  const ticketPath = `.orca/${slug}/issues/${ticket}.md`;
  const ticketContent = git(repo, ["show", `${base}:${ticketPath}`]).stdout;
  const status = ticketContent.split(/\r?\n/).filter((line) => line.startsWith("Status:"));
  if (status.length !== 1 || status[0] !== "Status: in-progress") {
    throw new Error(`ticket ${ticket} is not in-progress at the integration base`);
  }
  verifyReviewedPair(repo, base, head);
  const branches = localTicketBranches(repo, ticketBranches(slug, ticket));
  if (branches.length > 1) throw new Error("canonical and legacy ticket branches both exist");
  const [ticketRef] = branches;
  const checks = [
    { label: "integration-checkout", ref: integrationRef },
    { label: "reviewed-diff", base, head, ok: true },
    { label: "ticket-status", ticket: ticketPath, status: "in-progress" },
  ];
  const result = { ok: true, branch: integrationRef, slug, ticket, ticketRef, base, head, checks };
  if (tip !== base) {
    if (ticketRef && commitAt(repo, `refs/heads/${ticketRef}`) !== head) {
      throw new Error(`ticket branch ${ticketRef} does not point at the reviewed head`);
    }
    if (matchesMerge(repo, tip, base, head)) return { ...result, action: "already-merged", mergeCommit: tip };
    const parents = parentsOf(repo, tip);
    if (parents.length === 1 && matchesMerge(repo, parents[0], base, head) &&
        commitChangesOnlyTicketStatus(repo, tip, ticketPath, "in-progress", "done") &&
        git(repo, ["show", "-s", "--format=%s", tip]).stdout === `chore(orca): ticket ${ticket} done (merged ${head.slice(0, 12)})`) {
      return { ...result, action: "already-done", mergeCommit: parents[0], statusCommit: tip };
    }
    throw new Error(`integration does not point at ${base} or a recognized result of this reviewed merge`);
  }
  if (!ticketRef || commitAt(repo, `refs/heads/${ticketRef}`) !== head) {
    throw new Error("ticket branch does not point at the reviewed head");
  }
  if (git(repo, ["status", "--porcelain=v1", "--untracked-files=all"]).stdout !== "") {
    throw new Error("integration worktree is not clean");
  }
  checks.push(
    { label: "integration", ref: integrationRef, commit: base },
    { label: "ticket", ref: ticketRef, commit: head },
    { label: "HEAD", ref: "HEAD", commit: base },
    { label: "clean-worktree", ok: true },
  );
  if (inspect) return { ...result, action: "ready" };
  const message = `Merge ticket ${ticket} into integrations/${slug}`;
  const mergeCommit = mergeReviewedHead(repo, base, head, message);
  checks.push({ label: "no-ff-merge", mergeCommit, secondParent: head });
  return { ...result, action: "merged", mergeCommit };
}

export function firstCommitAfterBase(repo, base, tip) {
  return git(repo, ["rev-list", "--first-parent", "--ancestry-path", "--reverse", `${base}..${tip}`]).stdout.split("\n")[0];
}

function defaultMergeState(repo, slug, defaultRef, base, head) {
  const defaultTip = commitAt(repo, defaultRef);
  const result = { ok: true, branch: defaultRef, base, head, defaultTip };
  if (defaultTip !== base) {
    const candidate = firstCommitAfterBase(repo, base, defaultTip);
    if (candidate && matchesMerge(repo, candidate, base, head)) {
      return { ...result, action: "already-merged", mergeCommit: candidate };
    }
    return { ...result, action: "drifted", reason: "local default branch does not point at the approved base" };
  }
  const integrationRef = `refs/heads/integrations/${slug}`;
  const integration = git(repo, ["rev-parse", "--verify", "--quiet", `${integrationRef}^{commit}`], { allowedCodes: [0, 1] });
  if (integration.stdout !== head) {
    return { ...result, action: "drifted", reason: "integration branch does not point at the approved head" };
  }
  return { ...result, action: "ready" };
}

function mergeDefault(args, inspect) {
  const options = parseArguments(args, [
    { name: "--repo", required: true },
    { name: "--slug", required: true },
    { name: "--default-ref", required: true },
    { name: "--base", required: true },
    { name: "--head", required: true },
  ]);
  const { "--repo": repository, "--slug": slug, "--default-ref": defaultRef, "--base": base, "--head": head } = options;
  if (!slugPattern.test(slug)) throw new Error("--slug must be a kebab-case slug");
  if (!shaPattern.test(base) || !shaPattern.test(head)) throw new Error("--base and --head must be full commit SHAs");
  if (!defaultRefPattern.test(defaultRef) || /^refs\/heads\/(?:integrations|ticket)(?:\/|$)/.test(defaultRef)) {
    throw new Error("--default-ref must name the local default branch");
  }
  const repo = realpathSync(resolve(repository));
  requireLock(repo, slug);
  verifySetup(repo, head);
  verifyReviewedPair(repo, base, head);
  const state = defaultMergeState(repo, slug, defaultRef, base, head);
  if (inspect || state.action === "already-merged") return state;
  if (state.action === "drifted") throw new Error(state.reason);
  const common = git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout;
  const lock = join(common, "orca-dispatch-default-merge.lock");
  mkdirSync(lock, { mode: 0o700 });
  try {
    const latest = defaultMergeState(repo, slug, defaultRef, base, head);
    if (latest.action === "already-merged") return latest;
    if (latest.action === "drifted") throw new Error(latest.reason);
    if (git(repo, ["status", "--porcelain=v1", "--untracked-files=all"]).stdout !== "") {
      throw new Error("default worktree is not clean");
    }
    if (checkedOutRef(repo) !== defaultRef || commitAt(repo, "HEAD") !== base) {
      throw new Error("default merge requires the approved branch checkout at the approved base");
    }
    const branch = defaultRef.slice("refs/heads/".length);
    const mergeCommit = mergeReviewedHead(repo, base, head, `Merge integrations/${slug} into ${branch}`);
    if (defaultMergeState(repo, slug, defaultRef, base, head).mergeCommit !== mergeCommit) {
      throw new Error("the approved default branch does not contain the merge on its first-parent history");
    }
    return { ok: true, action: "merged", branch: defaultRef, base, head, mergeCommit };
  } finally {
    rmdirSync(lock);
  }
}

function main([command, ...args]) {
  if (command === "inspect-ticket-merge") return ticketMerge(args, true);
  if (command === "merge-ticket") return ticketMerge(args, false);
  if (command === "inspect-default-merge") return mergeDefault(args, true);
  if (command === "merge-default") return mergeDefault(args);
  throw new Error("usage: integration.mjs inspect-ticket-merge|merge-ticket --repo REPO --slug SLUG --ticket TICKET --base SHA --head SHA | inspect-default-merge|merge-default --repo REPO --slug SLUG --default-ref REF --base SHA --head SHA");
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exitCode = 1;
  }
}
