// One contract per event. A change to either tracker variant must be checked
// independently even if another event still exercises the same directed edge.
const ledger = ["Return ledger", "Return attempts"];
const tree = ["Orca Worktree ID", "Worktree路径", "分支名"];
const implementation = [...tree, "Integration分支", "Spec", "Rework attempts"];
const commits = ["Base SHA", "Head SHA"];
const review = ["Standards结论", "Spec结论", "测试摘要"];
const finalResult = [...commits, ...review, "Owner决策需求", "Item ID", "Spec", "QA报告", "跨票检查"];

const events = [
  ["guide", "architect", "出方案", "intake", ledger, ["需求原文"]],
  ["guide", "research", "调研", "intake", ledger, ["问题原文"]],
  ["research", "guide", "调研结论", "intake", [...ledger, "报告", "原型", "结论摘要", "需 owner 裁决"]],
  ["architect", "guide", "退回调研", "intake", [...ledger, "待决问题"]],
  ["architect", "dispatch", "开始实现", "graph", ["Spec"]],
  ["dispatch", "dev", "实现票", "ticket", implementation],
  ["dev", "qa", "提测", "ticket", [...implementation, ...commits, "Review模式", "自测摘要"]],
  ["qa", "dev", "QA打回", "ticket", [...implementation, "缺陷清单"]],
  ["qa", "dispatch", "票通过", "ticket", [...tree, ...commits, ...review, "Owner决策需求", "Rework attempts"]],
  ["qa", "dispatch", "票熔断", "ticket", ["来源", "分支名", "BLOCKED_MAX_RETRIES", "问题清单"]],
  ["dispatch", "qa", "Spec终审", "graph", [...commits, "Review模式", "Spec", "Integration分支", "Default分支", "Item ID"]],
  ["qa", "dispatch", "Spec终审通过", "graph", finalResult],
  ["qa", "dispatch", "Spec终审不通过", "graph", [...finalResult, "缺陷清单"]],
  ["dispatch", "qa", "Owner返修", "ticket", [...implementation, "Owner批准证据", "缺陷清单"]],
  ["dispatch", "retro", "流程复盘", "intake", ["Tracker记录", "Integration分支", "Spec", "Final-spec结论", "QA报告", "Owner批准证据", "Rework/circuit/return记录", "Item ID"]],
];

const localReference = { ticket: "Ticket文件", intake: "Intake", graph: "Tickets目录" };

export function verifyHandoffs(templates, check) {
  const byKey = new Map();
  for (const { sender, receiver, event, body, location } of templates) {
    const fields = new Map();
    for (const segment of body.trim().split(/\s+\|\s+/)) {
      const field = /^([^：\n]+)：([^。\n]*)/.exec(segment);
      if (!field) continue;
      const [, name, raw] = field;
      check(!fields.has(name), "handoff-field", location + ": duplicate " + name);
      fields.set(name, raw.trim());
    }
    const key = [sender, receiver, event, fields.get("Tracker模式")].join("/");
    check(!byKey.has(key), "handoff-matrix", "duplicate " + key);
    byKey.set(key, fields);
  }

  for (const [sender, receiver, event, kind, common, localOnly = []] of events) {
    for (const mode of ["local", "github"]) {
      const key = [sender, receiver, event, mode].join("/");
      const fields = byKey.get(key);
      if (!check(Boolean(fields), "handoff-matrix", "missing " + key)) continue;
      byKey.delete(key);
      const modeFields = mode === "local" ? [localReference[kind], ...localOnly] :
        ["Tracker仓库", kind === "ticket" ? "Ticket Issue" : "Intake Issue"];
      for (const field of ["来源房间", "仓库路径", ...common, ...modeFields]) {
        check(Boolean(fields.get(field)), "handoff-field", key + " requires " + field);
      }
      const foreignFields = mode === "local" ? ["Tracker仓库", "Ticket Issue", "Intake Issue"] : Object.values(localReference);
      for (const field of foreignFields) {
        check(!fields.has(field), "handoff-field", key + " mixes tracker fields: " + field);
      }
      if (event === "提测") check(fields.get("Review模式") === "ticket", "handoff-field", key + " requires ticket");
      if (event === "Spec终审") check(fields.get("Review模式") === "final-spec", "handoff-field", key + " requires final-spec");
    }
  }
  for (const key of byKey.keys()) check(false, "handoff-matrix", "unexpected " + key);
  return events.length * 2;
}
