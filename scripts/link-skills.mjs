import {
  lstatSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync,
  symlinkSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { readSkill, skillFolders } from "./skill-frontmatter.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const installHome = process.env.ORCA_TEAM_SKILL_INSTALL_HOME || homedir();
const clients = new Map([["--claude", ".claude"], ["--codex", ".agents"]]);

function replaceAtomically(path, create) {
  const staging = mkdtempSync(join(dirname(path), ".orca-team-stage-"));
  try {
    const target = join(staging, basename(path));
    create(target);
    renameSync(target, path);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function link(source, target) {
  const existing = lstatSync(target, { throwIfNoEntry: false });
  if (existing && !existing.isSymbolicLink()) throw new Error(`refusing to replace non-symlink ${target}`);
  if (existing && readlinkSync(target) === source) return;
  replaceAtomically(target, (staged) => symlinkSync(source, staged));
}

function write(path, content) {
  replaceAtomically(path, (staged) => writeFileSync(staged, content));
}

function installSkill(skill, destination, viewsRoot, client) {
  let source = skill.folder;
  if (skill.manual) {
    source = join(viewsRoot, skill.name);
    mkdirSync(source, { recursive: true });
    for (const entry of readdirSync(skill.folder)) {
      if (entry !== "SKILL.md") link(join(skill.folder, entry), join(source, entry));
    }

    if (client === ".claude") {
      const document = skill.source.replace(/^---(\r?\n)/, "---$1disable-model-invocation: true$1");
      write(join(source, "SKILL.md"), document);
    } else {
      const agents = join(source, "agents");
      mkdirSync(agents, { recursive: true });
      write(join(agents, "openai.yaml"), "policy:\n  allow_implicit_invocation: false\n");
      write(join(source, "SKILL.md"), skill.source);
    }
  }
  const target = join(destination, skill.name);
  link(source, target);
  console.log(`linked ${target} -> ${source}`);
}

try {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && !clients.has(args[0]))) {
    throw new Error("usage: link-skills.sh [--codex | --claude]");
  }
  const skills = skillFolders().map(readSkill);
  const destinations = args.length === 0 ? clients.values() : [clients.get(args[0])];
  for (const client of destinations) {
    const destination = join(installHome, client, "skills");
    mkdirSync(destination, { recursive: true });
    const rel = relative(root, realpathSync(destination));
    if (rel === "" || (!rel.startsWith("../") && rel !== "..")) {
      throw new Error(`skill destination points inside this repository: ${destination}`);
    }
    for (const skill of skills) {
      installSkill(skill, destination, join(installHome, client, ".orca-team-skill-views"), client);
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
