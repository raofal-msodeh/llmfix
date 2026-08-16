# Contributing to llmfix

llmfix's core promise is fail-closed correctness: anything that risks silently accepting bad logs is rejected. Contributions that preserve that promise are welcome.

Before opening a pull request, run the full quality gate with `pnpm verify`. New rules need a unit test, at least one CLI black-box test covering their exit code, and a property test where applicable. Rule additions must be backward-compatible with the `llmfix/v1` policy schema or introduce a new `schemaVersion`.

Security-sensitive changes (parsing boundaries, resource caps) should reference [`docs/threat-model.md`](docs/threat-model.md) and be reported via [`SECURITY.md`](SECURITY.md) first.
