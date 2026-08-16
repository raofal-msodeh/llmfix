# llmfix — failure matrix

Every input to llmfix is assumed adversarial. This matrix is the contract:
for each failure mode, the exact observable behavior.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | PASS — all interactions conform (warnings only, if any) |
| 1 | FAIL — at least one violation finding, or an unparseable cassette |
| 2 | Invalid — policy unreadable, malformed, or unsupported flags |

## Behavior per failure mode

| Input | Result | Report |
|---|---|---|
| Well-formed cassette, all rules pass | exit 0 | `# result: PASS` |
| Violation finding on interaction `i` | exit 1 | `not ok i - [violation] <rule>: <message>` |
| Warning finding only | exit 0 | `not ok i - [warning] ...` but final result PASS |
| Cassette line is not valid JSON | exit 1 | `[error] Line n is not valid JSON` |
| Line missing `request` object | exit 1 | `[error] Line n is missing a request object` |
| Line exceeds 64 KiB | exit 1 | `[error] Line n exceeds the 65536 byte cap` |
| Policy not valid JSON | exit 2 | stderr: `error: invalid policy: ...` |
| Policy has unknown top-level field | exit 2 | stderr: `error: invalid policy: Unknown policy field: "..."` |
| Policy rule has unknown type | exit 2 | stderr: `error: invalid policy: Rule "..." has unknown type "..."` |
| Wrong `schemaVersion` | exit 2 | stderr: `error: invalid policy: Unsupported policy schemaVersion ...` |
| `--policy` missing | exit 2 | stderr: `error: --policy <file> is required` |
| `--report` value other than `json\|tap` | exit 2 | stderr names the bad value |
| Unreadable policy or cassette path | exit 2 | stderr: `error: cannot read ...` |
| Empty cassette (no lines) | exit 1 | `[warning] -: Cassette is empty: no data means no proof` |
| All lines are recorded-new markers under `--record` | exit 0 | `# result: PASS` (nothing left to hold against) |

## Severity semantics

- `violation` → counted in `violations`; run FAILs; exit 1.
- `warning` → counted in `warnings`; run still PASSES; exit 0.
- `info` → counted in `infos`; run still PASSES; exit 0.

A rule's declared severity is the single source of truth. The engine never
upgrades a warning to a violation on its own.

## Record mode invariant

`--record` never produces exit 0 in the presence of a violation. Recorded-
new interactions remain in the validation path after the `recorded_new`
flag is stripped; if such a line violates policy, the run fails exactly as
it would in replay.

## Determinism invariant

For fixed policy bytes and cassette bytes, the output report is byte-
identical across runs, Node versions, and platforms. Interaction keys
(same-request membership) are also stable under key reordering in the
request object.
