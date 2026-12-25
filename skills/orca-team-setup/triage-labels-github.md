# Triage Labels

Orca uses GitHub labels to classify intake issues. All labels are used together with `orca/intake`.

## Category labels

Exactly one is required:

| Canonical category | GitHub label | Meaning |
| --- | --- | --- |
| `bug` | `orca/bug` | Existing behavior is broken |
| `enhancement` | `orca/enhancement` | New feature or improvement |

## State labels

Exactly one is required:

| Canonical state | GitHub label | Meaning |
| --- | --- | --- |
| `needs-triage` | `orca/triage/needs-triage` | Maintainer needs to evaluate this issue |
| `needs-info` | `orca/triage/needs-info` | Waiting on reporter for more information |
| `ready-for-agent` | `orca/triage/ready-for-agent` | Fully specified, ready for an AFK agent |
| `ready-for-human` | `orca/triage/ready-for-human` | Requires human implementation |
| `wontfix` | `orca/triage/wontfix` | Will not be actioned |

Only `guide` changes these labels and the corresponding issue comments. Setup creates the exact labels before the setup gate becomes complete. Do not substitute similarly named project labels unless setup explicitly records them in this file.
