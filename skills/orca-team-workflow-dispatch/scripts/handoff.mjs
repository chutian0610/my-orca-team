import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const protocolPath = new URL("../../orca-team-workflow-event/scripts/protocol.mjs", import.meta.url);
const protocol = existsSync(protocolPath) ? await import(protocolPath) : null;
const missingProtocol = "Install orca-team-workflow-event beside orca-team-workflow-dispatch (use scripts/link-skills.sh for the full bundle).";

function need(condition, message) {
  if (!condition) throw new Error(message);
}

function verifyTarget(message, protocolVersion) {
  const path = join(message.repo, "docs/agents/orca-setup.json");
  const gate = JSON.parse(readFileSync(path, "utf8"));
  need(gate.status === "complete" && gate.handoffProtocolVersion === protocolVersion,
    "target setup gate is incomplete or requires the structured handoff upgrade");
  need(gate.issueTracker === message.tracker.mode, "message tracker mode differs from target setup");
  if (message.tracker.mode === "github") {
    need(message.tracker.repository === gate.issueTrackerConfig?.repository, "message GitHub repository differs from target setup");
  }
}

export function prepareMessage(sender, room, message) {
  need(protocol, missingProtocol);
  const def = protocol.validateMessage(message);
  need(sender === def.from, `${def.type} requires sender ${def.from}`);
  need(message.originRoom === room, "origin room does not match the envelope");
  verifyTarget(message, protocol.protocolVersion);
  return { to: `bot:${def.to}`, subject: `${def.type}:${message.eventId}`, body: message };
}

export function acceptMessage(sender, receiver, subject, room, messageId, message) {
  const prepared = prepareMessage(sender, room, message);
  need(prepared.to === `bot:${receiver}`, "message is addressed to a different receiver");
  need(prepared.subject === subject, "Orca subject does not match the event type and ID");
  need(/^[A-Za-z0-9][\w:-]*$/.test(messageId ?? ""), "Orca message ID is required");
  return { messageId, message };
}

function send(sender, room, chat, message) {
  need(/^[A-Za-z0-9][\w:-]*$/.test(chat ?? "") && chat !== "new", "an existing recipient chat ID is required");
  const { to, subject, body } = prepareMessage(sender, room, message);
  const orca = process.env.ORCA_CLI_COMMAND || (process.platform === "linux" ? "orca-ide" : "orca");
  const stdout = execFileSync(orca, [
    "orchestration", "send", "--to", to, "--type", "handoff", "--chat", chat, "--subject", subject, "--body-file", "-", "--json",
  ], { input: JSON.stringify(body), encoding: "utf8", stdio: ["pipe", "pipe", "inherit"], timeout: 30000 });
  const receipt = JSON.parse(stdout);
  need(receipt.ok === true, "Orca did not confirm the send; reconcile delivery before retrying");
  return receipt;
}

function main([command, ...args]) {
  if (command === "prepare" && args.length === 3) {
    const [sender, room, file] = args;
    return prepareMessage(sender, room, JSON.parse(readFileSync(file, "utf8")));
  }
  if (command === "accept" && args.length === 6) {
    const [sender, receiver, subject, room, messageId, file] = args;
    return acceptMessage(sender, receiver, subject, room, messageId, JSON.parse(readFileSync(file, "utf8")));
  }
  if (command === "send" && args.length === 4) {
    const [sender, room, chat, file] = args;
    return send(sender, room, chat, JSON.parse(readFileSync(file, "utf8")));
  }
  throw new Error("usage: handoff.mjs prepare SENDER ROOM FILE | send SENDER ROOM CHAT FILE | accept SENDER RECEIVER SUBJECT ROOM MESSAGE_ID FILE");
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
