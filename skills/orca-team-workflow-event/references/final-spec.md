# Spec 终审

dispatch 按现有终审流程验证票图全部完成，把 item ID、审查轮次 ID、两枚完整提交 SHA 及集成分支和默认分支的完整 ref 写入 item，然后发 [final-spec.requested](./events/final-spec.requested.json)。重复启动从 item 恢复同一轮次和投递证据。

qa 核对提交对及工作树，分开完成 Standards 与 Spec 两轴，运行项目测试，保存 `.orca/<slug>/reports/YYYY-MM-DD-final-spec.md`。报告记录 item、审查轮次、完整提交对、双轴计数、待裁决题目与影响票、跨票检查、验收和测试证据。

通过、待裁决与失败统一发 [final-spec.completed](./events/final-spec.completed.json)。dispatch 先复核 item、轮次、当前提交对及报告；任一轴有 blocking 时保留工单交 owner 裁决，无 blocking 但 `decisions` 非空时进入现有 QA 决策门，否则进入现有 Owner Review。
