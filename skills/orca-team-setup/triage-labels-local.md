# Triage Labels

Orca uses these labels as the values of `Category:` and `State:` in local intake issues under `.orca/intake/`.

## Category labels

Exactly one is required:

| Canonical category | Local label | Meaning |
| --- | --- | --- |
| `bug` | `bug` | Existing behavior is broken |
| `enhancement` | `enhancement` | New feature or improvement |

## State labels

Exactly one is required:

| Canonical state | Local label | Meaning |
| --- | --- | --- |
| `needs-triage` | `needs-triage` | Maintainer needs to evaluate this issue |
| `needs-info` | `needs-info` | Waiting on reporter for more information |
| `ready-for-agent` | `ready-for-agent` | Fully specified, ready for an AFK agent |
| `ready-for-human` | `ready-for-human` | Requires human implementation |
| `wontfix` | `wontfix` | Will not be actioned |

Edit the "Local label" column to match local vocabulary. Triage must use these configured strings in the issue's `Category:` and `State:` fields.
