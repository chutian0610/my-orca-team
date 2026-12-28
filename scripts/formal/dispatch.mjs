// Interpret the decision tables the bot actually reads. The reference outcomes
// below are independent of row order and of the wording around the tables.
function readTable(soul, columns) {
  const lines = soul.split(/\r?\n/).map((line) => line.trim());
  const header = "| " + columns.join(" | ") + " |";
  const index = lines.indexOf(header);
  if (index < 0 || lines.lastIndexOf(header) !== index) throw new Error("Missing or ambiguous table: " + header);
  const rows = [];
  for (const line of lines.slice(index + 2)) {
    if (!line.startsWith("|")) break;
    const cells = line.slice(1, -1).split("|").map((cell) => cell.trim());
    if (!line.endsWith("|") || cells.length !== columns.length || cells.includes("")) throw new Error(line);
    rows.push(cells);
  }
  return rows;
}

function lookup(rows, inputs, fallback) {
  const matches = rows.filter((row) => inputs.every((value, i) => row[i] === "*" || row[i] === value));
  if (!matches.length && fallback !== undefined) return fallback;
  if (matches.length !== 1) throw new Error(inputs.join("/") + ": matched " + matches.length + " rows");
  return matches[0].slice(inputs.length).join("/");
}

function expect(actual, wanted, context) {
  if (actual !== wanted) throw new Error(context + ": expected " + wanted + ", got " + actual);
}

const yesNo = ["否", "是"];
const flag = (value) => value ? "是" : "否";

function verifyDispatch(soul) {
  const startup = readTable(soul, ["已取得仓库与 slug 的锁", "派发阶段", "启动动作"]);
  for (const [phase, action] of [
    ["实现", "核对工单和活动票"], ["等待", "保持原阶段"], ["已关闭", "结束"],
  ]) {
    expect(lookup(startup, ["否", phase]), "等待持锁者", "concurrent start");
    expect(lookup(startup, ["是", phase]), action, "resume " + phase);
  }
  const rows = readTable(soul, ["工单数", "活动票数", "当前票投递证据", "下一步"]);
  const next = (items, active, evidence) => lookup(rows, [String(items), String(active), evidence], "停止并核对");
  // Two ready tickets, one repo/slug. A restart drops all transient knowledge.
  // At the intent/send boundary, either the transport or only the intent may
  // have survived. The delivery ledger below is independent of the item record.
  const queue = [{ items: 0, claimed: 0, completed: 0, evidence: "无", deliveries: [0, 0] }];
  const seen = new Set();
  let finished = false;
  // Each successor is a durable snapshot. Starting the bot again from it
  // reads only the item, active tickets and evidence, never this model's
  // transport delivery counters. Both lost replies and failed sends branch.
  for (const snapshot of queue) {
    const key = JSON.stringify(snapshot);
    if (seen.has(key)) continue;
    seen.add(key);
    const { items, claimed, completed, evidence, deliveries } = snapshot;
    const active = claimed - completed;
    if (items > 1 || active > 1 || deliveries.some((count) => count > 1)) throw new Error("duplicate work: " + key);
    const action = next(items, active, evidence);
    const save = (changes) => queue.push({ ...snapshot, ...changes });
    switch (action) {
      case "创建工单":
        save({ items: items + 1 });
        break;
      case "计算 frontier":
        expect(items, 1, key);
        expect(active, 0, key);
        if (completed === 2) {
          expect(deliveries.join(","), "1,1", "both tickets were delivered exactly once");
          finished = true;
        } else {
          save({ claimed: claimed + 1 });
        }
        break;
      case "记录派发意图":
        expect(active, 1, key);
        expect(evidence, "无", key);
        save({ evidence: "确认未送达" });
        save({ evidence: "未知" }); // crash after intent, before sending
        break;
      case "派当前票": {
        expect(evidence, "确认未送达", "must not send on ambiguous evidence");
        const sent = [...deliveries];
        sent[completed]++;
        save({ evidence: "未知" }); // transport did not accept this send
        save({ evidence: "未知", deliveries: sent }); // accepted but reply was lost
        save({ evidence: "已送达待记账", deliveries: sent });
        break;
      }
      case "核实投递":
        expect(evidence, "未知", key);
        save({}); // no new evidence on repeated start
        save({ evidence: deliveries[completed] ? "已送达待记账" : "确认未送达" });
        break;
      case "保存回执":
        expect(evidence, "已送达待记账", key);
        expect(deliveries[completed], 1, key);
        save({ evidence: "已记账" });
        break;
      case "等待当前票完成":
        expect(evidence, "已记账", key);
        save({}); // duplicate start while waiting for QA
        save({ completed: completed + 1, evidence: "无" }); // authoritative completion
        break;
      default:
        throw new Error("unexpected reachable action: " + action + " at " + key);
    }
  }
  expect(finished, true, "two-ticket execution must reach final review");
  // Inconsistent snapshots, including two active tickets, must fail closed.
  for (const items of [0, 1, 2]) for (const active of [0, 1, 2]) {
    for (const evidence of ["无", "确认未送达", "未知", "已送达待记账", "已记账"]) {
      if (items === 1 && active === 1) continue;
      if (items <= 1 && active === 0 && evidence === "无") continue;
      expect(next(items, active, evidence), "停止并核对", [items, active, evidence].join("/"));
    }
  }
}

function verifyFrontierGates(soul) {
  const rows = readTable(soul, ["Setup contract at HEAD", "工作树合同干净", "外部接线归属完整", "Frontier 动作"]);
  function expected(committed, clean, wiring) {
    if (committed === "否") return "停止并请 owner 提交 setup 合同";
    if (clean === "否") return "停止并请 owner 提交合同漂移";
    if (wiring === "否") return "停止并请 owner 修复票图";
    return "进入 frontier";
  }
  for (const committed of yesNo) for (const clean of yesNo) {
    for (const wiring of yesNo) {
      const inputs = [committed, clean, wiring];
      expect(lookup(rows, inputs), expected(...inputs), inputs.join("/"));
    }
  }
}

function verifyApproval(soul) {
  const rows = readTable(soul, ["当前 refs 可读取", "与终审提交对相同", "批准绑定本轮提交对", "item 等待本轮审批", "动作"]);
  function expected(readable, reviewed, bound, awaiting) {
    if (awaiting === "否") return "保持原阶段";
    if (readable === "否") return "停止并核对 refs";
    if (reviewed === "否") return "重新终审";
    if (bound === "否") return "等待有效批准";
    return "READY_TO_MERGE";
  }
  for (const readable of yesNo) for (const reviewed of yesNo) {
    for (const bound of yesNo) for (const awaiting of yesNo) {
      const inputs = [readable, reviewed, bound, awaiting];
      expect(lookup(rows, inputs), expected(...inputs), inputs.join("/"));
    }
  }
  const effects = readTable(soul, ["批准选项", "消费后阶段", "唯一后续动作"]);
  const bindings = soul.match(/^ *批准关联字段：(.+)$/m)?.[1].split("、") ?? [];
  for (const [choice, expectedEffect] of [
    ["批准合并并复盘", "retro pending/向 retro 交接"],
    ["批准合并，跳过复盘", "closing/关闭 item"],
  ]) {
    const current = { item: "A", request: 2, base: "b2", head: "h2" };
    let phase = "awaiting";
    let effectCount = 0;
    function answer(reply, base = current.base, head = current.head) {
      const bound = bindings.every((key) => Object.hasOwn(current, key) && current[key] === reply[key]);
      const action = lookup(rows, ["是", flag(base === current.base && head === current.head), flag(bound), flag(phase === "awaiting")]);
      if (action === "重新终审") phase = "review";
      if (action === "READY_TO_MERGE") {
        const effect = lookup(effects, [choice]);
        expect(effect, expectedEffect, choice);
        phase = effect.split("/")[0];
        effectCount++;
      }
      return action;
    }
    const previous = { ...current };
    expect(answer(previous, "b3"), "重新终审", "default ref drift");
    expect(answer(previous), "保持原阶段", "reply during re-review");
    current.request++;
    current.base = "b3";
    phase = "awaiting"; // fresh final review completed; a new request was issued
    expect(answer(previous), "等待有效批准", "late reply to previous review");
    for (const key of Object.keys(current)) {
      expect(answer({ ...current, [key]: "stale" }), "等待有效批准", "mismatched " + key);
    }
    expect(answer(current), "READY_TO_MERGE", choice);
    expect(answer(current), "保持原阶段", "replay after consuming approval");
    expect(effectCount, 1, "number of close/retro actions");
  }
}

function verifyGithub(soul) {
  const rework = readTable(soul, ["issue state", "status 标签", "返修动作"]);
  const labelState = (labels) => labels.length === 1 && ["done", "in-progress"].includes(labels[0]) ? labels[0] : "异常";
  const decide = (state, labels) => lookup(rework, [state, labelState(labels)]);
  for (const state of ["未知", "CLOSED", "OPEN"]) {
    for (const labels of [[], ["done", "in-progress"], ["blocked"], ["ready-for-agent"]]) {
      expect(decide(state, labels), "暂停核对", "conflicting or missing rework label");
    }
    for (const label of ["done", "in-progress"]) {
      let wanted = "暂停核对";
      if (state === "CLOSED") wanted = "重开后回读";
      if (state === "OPEN") wanted = label === "done" ? "改标签后回读" : "交 QA";
      expect(decide(state, [label]), wanted, state + "/" + label);
    }
  }
  let state = "CLOSED";
  let labels = ["done"];
  expect(decide(state, labels), "重开后回读", "begin rework");
  state = "OPEN"; // reopen succeeded, label write failed on the server
  expect(decide(state, labels), "改标签后回读", "partial failure");
  expect(decide("未知", labels), "暂停核对", "readback failed during retry");
  expect(decide(state, labels), "改标签后回读", "retry resumes at labels");
  labels = ["in-progress"]; // label write persisted, even if its reply was lost
  expect(decide(state, labels), "交 QA", "confirmed state after retry");

  const blocks = readTable(soul, ["旧 intake 的 blockedBy 含新 intake", "新 spec 已完成", "owner 已解除", "当前 item 动作"]);
  for (const [oldBlockers, newBlockers] of [[[], []], [[], [1]], [[3], []], [[2], []]]) {
    const edge = oldBlockers.includes(2); // old=#1, new=#2
    for (const completed of yesNo) for (const released of yesNo) {
      const action = lookup(blocks, [flag(edge), completed, released]);
      const wanted = edge && completed === "是" && released === "是" ? "重新终审" : "保持 waiting";
      expect(action, wanted, JSON.stringify({ oldBlockers, newBlockers, completed, released }));
    }
  }
}

export function verifyDispatchContract(soul, check) {
  function verifyArtifactReferences(soul) {
    const rows = readTable(soul, ["路径存在", "声明值", "动作"]);
    const decide = (exists, declared) => lookup(rows, [flag(exists), declared]);
    expect(decide(true, "路径"), "保留", "existing path is kept");
    expect(decide(true, "无"), "改为路径", "existing artifact must be declared");
    expect(decide(false, "路径"), "改为 无（<类别>未发生）并记录 item", "missing path is rewritten");
    expect(decide(false, "无"), "保留", "absent category stays absent");
  }

  function verifyReplyMapping(soul) {
    const rows = readTable(soul, ["owner 答复", "映射", "动作"]);
    expect(lookup(rows, ["选项原文"]), "对应选项/执行该选项", "canonical reply");
    expect(lookup(rows, ["裸批准"]), "当前 recommended 选项/先复述映射再执行", "bare approval");
    expect(lookup(rows, ["其他自由文本"]), "无/保持原阶段并复述选项", "unmapped reply");
    expect(soul.includes("裸批准指「同意」「批准」「可以」「OK」"), true, "bare approval vocabulary");
  }

  function verifyDecisionGate(soul) {
    const rows = readTable(soul, ["答复类别", "owner 答复绑定本轮决策", "受影响票仍就绪", "动作"]);
    const cases = [
      ["含糊或无关", "否", "是", "保持 decision pending"],
      ["含糊或无关", "否", "否", "保持 decision pending"],
      ["含糊或无关", "是", "是", "保持 decision pending"],
      ["含糊或无关", "是", "否", "保持 decision pending"],
      ["确认按 QA 建议", "否", "是", "保持 decision pending"],
      ["确认按 QA 建议", "否", "否", "保持 decision pending"],
      ["票图变更", "否", "是", "保持 decision pending"],
      ["票图变更", "否", "否", "保持 decision pending"],
      ["新范围", "否", "是", "保持 decision pending"],
      ["新范围", "否", "否", "保持 decision pending"],
      ["确认按 QA 建议", "是", "是", "消费决策并重算 frontier"],
      ["确认按 QA 建议", "是", "否", "记录决策并重算 frontier"],
      ["票图变更", "是", "是", "置 waiting，交 guide/architect"],
      ["票图变更", "是", "否", "置 waiting，交 guide/architect"],
      ["新范围", "是", "是", "置 waiting，交 guide"],
      ["新范围", "是", "否", "置 waiting，交 guide"],
    ];
    for (const inputs of cases) expect(lookup(rows, inputs.slice(0, 3)), inputs[3], inputs.join("/"));
  }

  function verifyMergeTable(soul) {
    const rows = readTable(soul, ["refs 等于终审提交对", "工作树干净", "合并冲突", "动作"]);
    function expected(refsMatch, clean, conflict) {
      if (refsMatch === "否") return "重新终审";
      if (clean === "否") return "停止并核对工作树";
      if (conflict === "无") return "合并并记录 merge commit";
      if (conflict === "机械") return "机械解决后合并并记录";
      return "交 owner，保持 item open";
    }
    for (const refsMatch of yesNo) for (const clean of yesNo) {
      for (const conflict of ["无", "机械", "复杂"]) {
        const inputs = [refsMatch, clean, conflict];
        expect(lookup(rows, inputs), expected(...inputs), inputs.join("/"));
      }
    }
  }

  for (const [name, verify] of [
    ["dispatch-restart-model", verifyDispatch],
    ["owner-release-table", verifyApproval],
    ["decision-gate-table", verifyDecisionGate],
    ["frontier-gate-table", verifyFrontierGates],
    ["merge-decision-table", verifyMergeTable],
    ["github-recovery-model", verifyGithub],
    ["artifact-reference-table", verifyArtifactReferences],
    ["reply-mapping-table", verifyReplyMapping],
  ]) {
    try {
      verify(soul);
    } catch (error) {
      check(false, name, error.message);
    }
  }
}
