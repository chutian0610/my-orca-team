import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { loadWorkflow, resolveWorkflow, workflowPath } from "./workflow.mjs";

const protocolPath = new URL("../../orca-team-workflow-event/scripts/protocol.mjs", import.meta.url);
const protocol = existsSync(protocolPath) ? await import(protocolPath) : null;
const missingProtocol = "Install orca-team-workflow-event beside orca-team-workflow-dispatch (the full Orca Team bundle includes both).";

function need(condition, message) {
  if (!condition) throw new Error(message);
}

function verifyTarget(message, protocolVersion) {
  const path = join(message.repo, ".orca/docs/orca-setup.json");
  const gate = JSON.parse(readFileSync(path, "utf8"));
  need(gate.status === "complete" && gate.handoffProtocolVersion === protocolVersion,
    "target setup gate is incomplete or requires the structured handoff upgrade");
  need(gate.workflowConfig === workflowPath, "target setup gate must bind the workflow configuration");
  need(gate.issueTracker === message.tracker.mode, "message tracker mode differs from target setup");
  if (message.tracker.mode === "github") {
    need(message.tracker.repository === gate.issueTrackerConfig?.repository, "message GitHub repository differs from target setup");
  }
}

function routeMessage(sender, room, message, stage, expectedRevision) {
  need(protocol, missingProtocol);
  const catalog = protocol.loadCatalog();
  protocol.validateMessage(message, catalog);
  need(message.originRoom === room, "origin room does not match the envelope");
  verifyTarget(message, protocol.protocolVersion);
  const { config, revision } = loadWorkflow(message.repo, catalog);
  need(revision === expectedRevision, "workflow configuration drifted from the recorded revision");
  const transition = resolveWorkflow(config, stage, sender, message);
  return {
    to: `bot:${transition.role}`,
    subject: `${message.type}:${message.eventId}`,
    body: { ...message, workflow: { stage, revision } },
    transition: { ...transition, revision },
  };
}

export function prepareMessage(sender, room, stage, revision, message) {
  return routeMessage(sender, room, message, stage, revision);
}

function routeBoundMessage(sender, room, message) {
  const { workflow, ...event } = message ?? {};
  need(workflow && typeof workflow.stage === "string" &&
    typeof workflow.revision === "string" && Object.keys(workflow).length === 2,
  "prepare a handoff bound to the workflow stage and revision before delivery");
  return routeMessage(sender, room, event, workflow.stage, workflow.revision);
}

export function acceptMessage(sender, receiver, subject, room, messageId, message) {
  const prepared = routeBoundMessage(sender, room, message);
  need(prepared.to === `bot:${receiver}`, "message is addressed to a different receiver");
  need(prepared.subject === subject, "Orca subject does not match the event type and ID");
  need(/^[A-Za-z0-9][\w:-]*$/.test(messageId ?? ""), "Orca message ID is required");
  return { messageId, message: prepared.body, transition: prepared.transition };
}

function send(sender, room, chat, message) {
  need(/^[A-Za-z0-9][\w:-]*$/.test(chat ?? "") && chat !== "new", "an existing recipient chat ID is required");
  const { to, subject, body } = routeBoundMessage(sender, room, message);
  const orca = process.env.ORCA_CLI_COMMAND || (process.platform === "linux" ? "orca-ide" : "orca");
  const tempDirectory = mkdtempSync(join(tmpdir(), "orca-handoff-"));
  const bodyPath = join(tempDirectory, "body.json");
  try {
    writeFileSync(bodyPath, JSON.stringify(body), { mode: 0o600 });
    const stdout = execFileSync(orca, [
      "orchestration", "send", "--to", to, "--type", "handoff", "--chat", chat,
      "--subject", subject, "--body-file", bodyPath, "--json",
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 30000 });
    const receipt = JSON.parse(stdout);
    need(receipt.ok === true, "Orca did not confirm the send; reconcile delivery before retrying");
    return receipt;
  } finally {
    rmSync(tempDirectory, { recursive: true, force: true });
  }
}

function main([command, ...args]) {
  if (command === "inspect-workflow" && args.length === 1) {
    return loadWorkflow(args[0], protocol.loadCatalog());
  }
  if (command === "prepare" && args.length === 5) {
    const [sender, room, stage, revision, file] = args;
    return prepareMessage(sender, room, stage, revision, JSON.parse(readFileSync(file, "utf8")));
  }
  if (command === "accept" && args.length === 6) {
    const [sender, receiver, subject, room, messageId, file] = args;
    return acceptMessage(sender, receiver, subject, room, messageId, JSON.parse(readFileSync(file, "utf8")));
  }
  if (command === "send" && args.length === 4) {
    const [sender, room, chat, file] = args;
    return send(sender, room, chat, JSON.parse(readFileSync(file, "utf8")));
  }
  throw new Error("usage: handoff.mjs inspect-workflow REPO | prepare SENDER ROOM STAGE REVISION EVENT_FILE | send SENDER ROOM CHAT PREPARED_FILE | accept SENDER RECEIVER SUBJECT ROOM MESSAGE_ID PREPARED_FILE");
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    need(protocol, missingProtocol);
    console.log(JSON.stringify(main(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
