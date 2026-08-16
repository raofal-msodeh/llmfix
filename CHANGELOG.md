# Changelog

## 0.1.0 — 2026-08-16

Initial proof release.

Added: declarative `llmfix/v1` policies with fail-closed parsing; JSONL
cassette format with one recorded LLM interaction per line;
`argSchema`, `requiredParams`, `forbiddenParams`, `modelVocabulary`,
`maxTokens`, and `streamChunks` rule types; deterministic interaction
keying via canonicalization; TAP version 14 and JSON report formats; CLI
exit-code contract (0 pass, 1 fail, 2 invalid); 64 KiB line cap; a
`--record` mode that keeps recorded-new interactions in the validation
path; unit, CLI black-box, property (determinism), and 10k-interaction
performance tests (45 tests, ~20 ms for 10k lines).

Known limitations: JSONL cassettes only; a fixed rule vocabulary; no
policy composition; no per-model rule scoping.
