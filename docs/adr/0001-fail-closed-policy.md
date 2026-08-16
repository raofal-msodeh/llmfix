# ADR 0001 — Fail-closed policy loading (llmfix)

## Status

Accepted — 2026-08-16.

## Context

llmfix gates recorded LLM interactions in CI. The policy is the trust
boundary: if the policy parser is permissive, an attacker (or a careless
author) can add unknown fields or rule types that the engine ignores, and
a violating cassette would quietly pass.

## Decision

Policy loading is fail-closed:

- Only the fields `schemaVersion`, `name`, and `rules` are accepted at the
  top level. Anything else is a hard error.
- Rules accept only `id`, `type`, `params`, and `severity`. Unknown
  severity values degrade to `violation` (never to a lower severity), but
  unknown rule types are hard errors — an unknown rule can never pass.
- `schemaVersion` must equal `llmfix/v1` exactly.

Unknown rule types are rejected at load time, not at evaluate time, so the
CLI exits with code 2 before any cassette is read.

## Consequences

- Policy files are strict schemas; additions require explicit engine
  support.
- Policy authors get immediate, actionable errors instead of silent
  misconfiguration.
- The invariant "a policy can never silently bless bad data" is enforced
  structurally, not by convention.
