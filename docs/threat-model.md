# llmfix — threat model

llmfix processes untrusted cassettes in CI pipelines. An attacker who can
inject content into a cassette (for example, a compromised recording
harness or a shared artifact store) should not be able to:

1. execute code on the CI runner;
2. make a violating cassette pass the gate;
3. wedge resources (CPU, memory) to stall or crash the pipeline.

## T1 — Code execution via cassette content

The cassette is parsed strictly as JSON values. The validator never calls
`eval`, `Function`, `new Function`, `require()`/dynamic `import()` on
cassette-derived content, and performs no template expansion. Findings are
rendered as plain text interpolations of validated, length-capped values.
Risk: negligible.

## T2 — Policy bypass

Policy loading is fail-closed: unknown top-level fields, unknown rule
types, malformed schema versions, and non-array rules are all hard errors
(exit 2). A rule that the engine does not recognize can never silently
pass. Within evaluation, rules are a closed switch over the six known
rule types; a malformed rule params object falls through to "no finding"
only inside its own type handler and can never satisfy a rule it does not
describe.
Risk: mitigated by design; residual risk lives only in the semantics of
individual rules (e.g., a policy author allowing an unsafe model).

## T3 — CI spoofing via record mode

Record mode's flag-stripping happens before validation, and the stripped
line stays in the validation path. A malicious recorder cannot smuggle a
violation past the gate by tagging it `recorded_new: true`.
Risk: mitigated by the record-mode invariant (see failure matrix).

## T4 — Resource wedges

- **Line size**: lines over 64 KiB abort evaluation immediately.
- **Memory**: evaluation is single-pass and bounded by input size; the
  policy object is bounded by the same 64 KiB line cap on a single rule
  object line.
- **Runtime**: 10,000 interactions validate in ~20 ms; the performance
  suite gates this under 5 seconds.

## T5 — Determinism drift

Findings are produced in cassette order; keys are canonicalized before
hashing. Reports are byte-stable, so a policy gate diffing output across
runs cannot be flaked by reordering or platform differences.
Risk: mitigated; determinism is covered by a property test in the suite.

## Out of scope

Network behavior (there is none), secret leakage in cassette content (a
concern for the recording harness, not the validator — see SECURITY.md for
reporting), and correctness of policy authoring (the tool enforces what
the policy says, it cannot know what the policy should say).
