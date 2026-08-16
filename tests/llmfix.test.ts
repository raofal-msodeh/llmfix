import { describe, it, expect } from "vitest";
import {
  evaluate,
  loadPolicy,
  interactionKey,
  validateSchema,
  PolicyError,
} from "../shared/llmfix/index";
import {
  CONFORMING_CASSETTE,
  BAD_MODEL_CASSETTE,
  FORBIDDEN_PARAM_CASSETTE,
  MISSING_REQUIRED_CASSETTE,
  BAD_SCHEMA_CASSETTE,
  TOKEN_CAP_CASSETTE,
  CHUNK_CASSETTE,
  CHUNK_CASSETTE_WRONG,
  INVALID_JSON_CASSETTE,
  MISSING_REQUEST_CASSETTE,
  POLICY,
  INVALID_POLICY_JSON,
  UNKNOWN_RULE_POLICY,
} from "./fixtures/cassettes";

describe("policy loading — fail-closed parsing", () => {
  it("loads a valid policy", () => {
    const p = loadPolicy(POLICY);
    expect(p.rules).toHaveLength(6);
  });

  it("rejects malformed JSON", () => {
    expect(() => loadPolicy(INVALID_POLICY_JSON)).toThrow(PolicyError);
  });

  it("rejects unknown rule types", () => {
    expect(() => loadPolicy(UNKNOWN_RULE_POLICY)).toThrow(PolicyError);
  });

  it("rejects unknown top-level fields", () => {
    expect(() => loadPolicy(JSON.stringify({ schemaVersion: "llmfix/v1", name: "x", rules: [], mystery: 1 }))).toThrow(PolicyError);
  });

  it("rejects wrong schemaVersion", () => {
    expect(() => loadPolicy(JSON.stringify({ schemaVersion: "llmfix/v2", name: "x", rules: [] }))).toThrow(PolicyError);
  });
});

describe("schema validation", () => {
  it("passes well-typed values", () => {
    expect(validateSchema({ temperature: 0.2 }, { type: "object", properties: { temperature: { type: "number" } } })).toBeNull();
  });

  it("catches type mismatches", () => {
    expect(validateSchema({ temperature: "hot" }, { type: "object", properties: { temperature: { type: "number" } } })).toContain("temperature");
  });

  it("catches missing required properties", () => {
    expect(validateSchema({}, { type: "object", required: ["tools"] })).toContain("tools");
  });

  it("validates array items", () => {
    expect(validateSchema([1, "x"], { type: "array", items: { type: "number" } })).toContain("item 1");
  });

  it("checks integer type", () => {
    expect(validateSchema(3.5, { type: "integer" })).not.toBeNull();
  });
});

describe("keying", () => {
  it("is deterministic and order-insensitive on keys", () => {
    const a = interactionKey({ b: 1, a: 2 });
    const b = interactionKey({ a: 2, b: 1 });
    expect(a).toBe(b);
    expect(interactionKey({ b: 1, a: 2 })).toBe(interactionKey({ b: 1, a: 2 }));
  });

  it("differs on different values", () => {
    expect(interactionKey({ a: 1 })).not.toBe(interactionKey({ a: 2 }));
  });
});

describe("evaluation", () => {
  const policy = loadPolicy(POLICY);

  it("passes a fully conforming cassette", () => {
    const r = evaluate(policy, CONFORMING_CASSETTE);
    expect(r.ok).toBe(true);
    expect(r.violations).toBe(0);
    expect(r.interactions).toBe(2);
  });

  it("fails on disallowed model", () => {
    const r = evaluate(policy, BAD_MODEL_CASSETTE);
    expect(r.ok).toBe(false);
    expect(r.findings.some((f) => f.ruleId === "r1")).toBe(true);
  });

  it("fails on forbidden parameters", () => {
    const r = evaluate(policy, FORBIDDEN_PARAM_CASSETTE);
    expect(r.ok).toBe(false);
    expect(r.findings.some((f) => f.ruleId === "r3")).toBe(true);
  });

  it("fails on missing required parameters", () => {
    const r = evaluate(policy, MISSING_REQUIRED_CASSETTE);
    expect(r.ok).toBe(false);
    expect(r.findings.some((f) => f.ruleId === "r2")).toBe(true);
  });

  it("fails on schema type violations", () => {
    const r = evaluate(policy, BAD_SCHEMA_CASSETTE);
    expect(r.ok).toBe(false);
    expect(r.findings.some((f) => f.ruleId === "r4")).toBe(true);
  });

  it("fails on token cap overflow", () => {
    const r = evaluate(policy, TOKEN_CAP_CASSETTE);
    expect(r.ok).toBe(false);
    expect(r.findings.some((f) => f.ruleId === "r5")).toBe(true);
  });

  it("warns on wrong chunk count (warning does not fail)", () => {
    const r1 = evaluate(policy, CHUNK_CASSETTE);
    expect(r1.warnings).toBe(0);
    const r2 = evaluate(policy, CHUNK_CASSETTE_WRONG);
    expect(r2.warnings).toBeGreaterThan(0);
    expect(r2.violations).toBe(0);
    expect(r2.ok).toBe(true);
  });

  it("fails closed on malformed cassette JSON", () => {
    const r = evaluate(policy, INVALID_JSON_CASSETTE);
    expect(r.ok).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
  });

  it("fails closed when a line misses its request object", () => {
    const r = evaluate(policy, MISSING_REQUEST_CASSETTE);
    expect(r.ok).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
  });

  it("aborts on a too-long line", () => {
    const long = JSON.stringify({ model: "x", messages: [], args: {}, noise: "a".repeat(70_000) });
    const r = evaluate(policy, long);
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toContain("byte cap");
  });

  it("fails closed on an empty cassette", () => {
    const r = evaluate(policy, "");
    expect(r.ok).toBe(false);
    expect(r.warnings).toBe(1);
    expect(r.findings[0]!.message).toContain("no proof");
  });

  it("reports line-indexed findings", () => {
    const two = CONFORMING_CASSETTE + "\n" + BAD_MODEL_CASSETTE;
    const r = evaluate(policy, two);
    expect(r.findings[0]!.index).toBe(3);
  });

  it("determinism: identical input yields identical output", () => {
    const a = JSON.stringify(evaluate(policy, CONFORMING_CASSETTE));
    const b = JSON.stringify(evaluate(policy, CONFORMING_CASSETTE));
    expect(a).toBe(b);
  });
});
