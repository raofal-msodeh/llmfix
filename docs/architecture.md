# llmfix — architecture

## Overview

llmfix is a dependency-free CLI that validates recorded LLM interactions
(JSONL cassettes) against a fail-closed invariant policy. It is designed to
run offline in CI with deterministic exit codes, so a policy gate can sit
between a recording harness and your deployment pipeline.

The core validation engine lives in `shared/llmfix/index.ts`. It is pure
data validation over plain objects: it never executes, `eval`s, or
`require()`s anything derived from the cassette. The CLI (`tools/llmfix.ts`)
is a thin wrapper that reads files, formats reports, and maps results to
CI-grade exit codes.

## Data model

Cassettes are newline-delimited JSONL. One interaction per line:

```json
{
  "request": { "model": "gpt-4.1-mini", "messages": [...], "args": { "temperature": 0.2 } },
  "response": { "chunks": ["Hello", " world", "!"] },
  "recorded_at": 1700000000
}
```

Policies are versioned JSON (`llmfix/v1`) declaring rules over the
`request.args` surface of recorded calls:

```json
{
  "schemaVersion": "llmfix/v1",
  "name": "assistant-worker",
  "rules": [
    { "id": "vocab", "type": "modelVocabulary", "params": { "models": ["gpt-4.1-mini"] }, "severity": "violation" }
  ]
}
```

## Rule vocabulary

| Rule | Checks |
|---|---|
| `argSchema` | JSON-schema subset over any request path (types, items, properties, required) |
| `requiredParams` | Required keys inside `request.args` |
| `forbiddenParams` | Banned keys inside `request.args` |
| `modelVocabulary` | `request.model` membership in an allowlist |
| `maxTokens` | `request.max_tokens` cap |
| `streamChunks` | `response.chunks` length vs. the expected count |

Rules carry a severity: `violation`, `warning`, or `info`. Violations flip
the run to FAIL (exit 1); warnings and infos are reported but pass.

## Determinism

Everything is deterministic: the same bytes of policy and cassette always
produce byte-identical reports. Interactions get stable keys via
canonicalization (sorted keys, `undefined` dropped) plus a fixed hash, so
record/replay membership checks are stable across runs.

## Reports

Two output formats, both on stdout:

- **TAP version 14** (default): line-indexed findings, violation/warning/info
  counters, and a final `# result: PASS|FAIL` line.
- **JSON** (`--report json`): a versioned report object mirroring the TAP
  content, machine-consumable.

Exit codes: `0 = PASS`, `1 = FAIL`, `2 = invalid input/environment`.

## Record mode

`--record` is for pipelines that record interactions for the first time:
lines carrying `"recorded_new": true` keep flowing through the validator
(the flag itself is stripped before policy checks), so a recorded-new line
that violates the policy still fails the run. Stray marker-only lines are
dropped. An entirely-recorded cassette reports PASS (no data means the
policy had nothing to hold against, and that is surfaced as a warning
finding in plain replay).

## Failure matrix

| Failure mode | Behavior |
|---|---|
| Invalid cassette JSON | reported at the line index; run FAILs (exit 1) |
| Line without a `request` object | same as above |
| Cassette line >64 KiB | abort + error (resource wedge cap) |
| Invalid policy JSON | exit 2 |
| Unknown policy fields / rule types | exit 2 at load (fail-closed) |
| Empty cassette (replay) | warning finding: "no data means no proof" (exit 1) |
| Violation finding | exit 1 |
| Warning/info only | exit 0 |

## Threat model

The cassette is untrusted input. The parser never executes code; validation
is pure structural checks. The 64 KiB line cap bounds memory wedges.
Policy loading is fail-closed: anything the policy language does not know
is an error, never a permissive default.

## Quality gate

```bash
pnpm verify   # typecheck + 45 tests (unit, black-box CLI, performance) + bundle
```

The suite covers policy parsing edge cases, every rule type, streaming
shape, key stability, determinism as a property invariant, black-box CLI
exit-code contracts, and a 10k-interaction performance smoke test that
must finish under 5 seconds (it finishes in ~20 ms).
