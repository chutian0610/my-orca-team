import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isMap, parseDocument } from "yaml";

const skillsRoot = fileURLToPath(new URL("../skills/", import.meta.url));
const allowedFields = new Set([
  "name",
  "description",
  "license",
  "compatibility",
  "disable-model-invocation",
  "allowed-tools",
  "metadata",
]);

export function skillFolders() {
  return readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(skillsRoot, entry.name))
    .sort();
}

function isText(value, maxLength = Infinity) {
  return typeof value === "string" && value.trim().length > 0 && [...value].length <= maxLength;
}

export function parseSkill(source, directoryName) {
  const frontmatter = source.match(/^---\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m);
  if (!frontmatter || frontmatter.index !== 0 || !source.slice(frontmatter[0].length).trim()) {
    throw new Error("SKILL.md must start with a YAML frontmatter block followed by Markdown instructions");
  }

  const document = parseDocument(frontmatter[1]);
  const yamlIssues = [...document.errors, ...document.warnings];
  if (yamlIssues.length > 0) throw new Error(yamlIssues.map((issue) => issue.message).join("\n"));
  if (!isMap(document.contents)) throw new Error("frontmatter must be a YAML mapping");

  const fields = document.toJS({ mapAsMap: true });
  const errors = [];
  for (const key of fields.keys()) {
    if (!allowedFields.has(key)) errors.push(`unexpected frontmatter field: ${String(key)}`);
  }

  const name = fields.get("name");
  if (!isText(name, 64) || !/^orca-team-(?:[a-z0-9]+-)*[a-z0-9]+$/.test(name) || name !== directoryName) {
    errors.push("name must be an orca-team- kebab-case name of at most 64 characters and match the directory");
  }
  for (const [key, limit] of [["description", 1024], ["compatibility", 500], ["license", Infinity], ["allowed-tools", Infinity]]) {
    if ((key === "description" || fields.has(key)) && !isText(fields.get(key), limit)) {
      errors.push(`${key} must be a non-empty string${Number.isFinite(limit) ? ` of at most ${limit} characters` : ""}`);
    }
  }
  if (typeof fields.get("allowed-tools") === "string" && /[^\S ]/.test(fields.get("allowed-tools"))) {
    errors.push("allowed-tools must use spaces between tools");
  }

  const metadata = fields.get("metadata");
  const claudeInvocation = fields.get("disable-model-invocation");
  const invocation = metadata instanceof Map ? metadata.get("opencode/autoinvoke") : undefined;
  if (fields.has("metadata") && (!(metadata instanceof Map)
    || [...metadata].some(([key, value]) => typeof key !== "string" || typeof value !== "string"))) {
    errors.push("metadata must map strings to strings");
  }
  if (invocation !== undefined && invocation !== "false") {
    errors.push('metadata.opencode/autoinvoke must be "false" when provided');
  }
  if (claudeInvocation !== undefined && claudeInvocation !== true) {
    errors.push("disable-model-invocation must be true when provided");
  }

  if (errors.length > 0) throw new Error(errors.join("\n"));
  return { name, manual: claudeInvocation === true && invocation === "false" };
}

export function readSkill(folder) {
  const source = readFileSync(join(folder, "SKILL.md"), "utf8");
  return { folder, source, ...parseSkill(source, basename(folder)) };
}
