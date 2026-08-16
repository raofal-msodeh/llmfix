# llmfix

**Make your recorded LLM calls answerable in CI: did the application call the model the way the policy says it should?**

llmfix is a dependency-free CLI that validates recorded LLM interactions (JSONL cassettes) against a fail-closed invariant policy, in CI, offline, with deterministic exit codes. It answers the question that record/replay tools never do: *is the recorded traffic still contract-compliant?*

The problem is well documented. Practitioners describe the LLM test pain triad as cost on every run, flakiness from non-deterministic responses, and CI failing from API rate limits ([dev.to, May 2026](https://dev.to)); developers [self-build record/replay simulators](https://github.com/stacklok/mockllm) because existing tooling is insufficient; and record/replay itself fragments across ecosystems — [BAML VCR](https://github.com/gr-b/baml_vcr) is locked to one client, [llm-fixture-replay](https://pypi.org/project/llm-fixture-replay/) is Python-only with no CLI gate, and [promptecho](https://github.com/shwetank/promptecho) confirms the same cost/flakiness/speed triad. Existing replay tools match cassettes on a full-SHA key and validate *nothing about what the recorded request contained* — silent argument drift goes undetected. llmfix fills that gap: a contract harness over recorded LLM interaction cassettes.

## Features

- Declarative policies (`llmfix/v1`) parsed fail-closed: unknown fields and unknown rule types are rejected, never ignored.
- Rules: `argSchema`, `requiredParams`, `forbiddenParams`, `modelVocabulary`, `maxTokens`, `streamChunks`.
- Cassettes validated line-by-line with 64 KiB line caps and stable interaction keys (canonicalization + fixed hash) for record/replay membership.
- TAP version 14 and JSON report formats; exit codes `0 = PASS`, `1 = FAIL`, `2 = invalid`.
- `--record` mode keeps recorded-new interactions in the validation path (flag stripped, behavior still checked) — CI-safe recording.
- An empty cassette is a failure: no data means no proof.

## Usage

```bash
# install
npm install -g llmfix

# validate recorded interactions in CI
llmfix --policy llmfix.policy.json --cassette interactions.jsonl
cat interactions.jsonl | llmfix --policy llmfix.policy.json
llmfix --policy llmfix.policy.json --cassette interactions.jsonl --report json

# record-new mode: gate the rest of the cassette while admitting new entries
llmfix --policy llmfix.policy.json --cassette interactions.jsonl --record
```

Example policy (`examples/llmfix.policy.json`):

```json
{
  "schemaVersion": "llmfix/v1",
  "name": "assistant-worker",
  "rules": [
    { "id": "vocab", "type": "modelVocabulary", "params": { "models": ["gpt-4.1-mini", "claude-sonnet-4-5"] }, "severity": "violation" },
    { "id": "required-args", "type": "requiredParams", "params": { "params": ["temperature"] }, "severity": "violation" },
    { "id": "banned-args", "type": "forbiddenParams", "params": { "params": ["unsafe_param"] }, "severity": "violation" },
    { "id": "args-schema", "type": "argSchema", "params": { "path": "args", "schema": { "type": "object", "properties": { "temperature": { "type": "number" } } } }, "severity": "violation" },
    { "id": "token-cap", "type": "maxTokens", "params": { "max": 4096 }, "severity": "violation" },
    { "id": "stream-shape", "type": "streamChunks", "params": { "count": 3 }, "severity": "warning" }
  ]
}
```

Example cassette line (one JSONL line per recorded interaction):

```json
{"request": {"model": "gpt-4.1-mini", "messages": [{"role": "user", "content": "hello"}], "args": {"temperature": 0.2}}, "response": {"chunks": ["Hello", " world", "!"]}, "recorded_at": 1700000000}
```

## Quality gate

```bash
pnpm verify   # typecheck + unit/black-box/performance tests + bundle
```

The test suite covers policy parsing (malformed, unknown-field, unknown-rule), every rule type including streaming shape, deterministic keying, CLI exit-code contracts as black-box subprocess tests, determinism as a property invariant, and a 10k-interaction performance smoke test that must finish under 5 seconds (it finishes in ~20 ms).

## Design decisions

| Decision | Rationale |
|---|---|
| Fail-closed parsing | An unverified policy cannot silently bless bad interactions ([ADR-1](docs/adr/0001-fail-closed-policy.md)) |
| Pure data validation | The cassette is untrusted input; the parser never executes code derived from it |
| No runtime dependencies | No supply-chain exposure in a CI tool; single-file distributable |
| Warning ≠ failure | Schema drift that is merely suspicious should alert, not block |
| Empty cassette = failure | Silence is not conformance |

See [`docs/architecture.md`](docs/architecture.md), [`docs/failure-matrix.md`](docs/failure-matrix.md), and [`docs/threat-model.md`](docs/threat-model.md).

## Limitations (proof release)

This is a v0.1.0 proof of the thesis: JSONL cassettes only; a fixed rule vocabulary; no policy composition; no per-model rule scoping; a CI workflow provided as a template in [`docs/ci-workflow.yml.example`](docs/ci-workflow.yml.example).

## License

MIT — see [`LICENSE`](LICENSE). Third-party acknowledgments in [`NOTICE`](NOTICE).
