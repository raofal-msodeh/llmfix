import { describe, it, expect } from "vitest";
import { evaluate, loadPolicy } from "../shared/llmfix/index";

const policy = loadPolicy(
  JSON.stringify({
    schemaVersion: "llmfix/v1",
    name: "perf-gate",
    rules: [
      { id: "r1", type: "modelVocabulary", params: { models: ["gpt-4.1-mini"] }, severity: "violation" },
      { id: "r2", type: "maxTokens", params: { max: 4096 }, severity: "violation" },
    ],
  }),
);

function buildCassette(n: number, badModel: boolean): string {
  const lines: string[] = [];
  for (let i = 0; i < n; i++) {
    lines.push(
      JSON.stringify({
        request: {
          model: badModel && i === n - 1 ? "gpt-99" : "gpt-4.1-mini",
          messages: [{ role: "user", content: `message ${i}` }],
          max_tokens: badModel && i === n - 1 ? 99999 : 512,
          args: { temperature: 0.2 },
        },
        recorded_at: 1_700_000_000 + i,
      }),
    );
  }
  return lines.join("\n");
}

describe("performance — scale", () => {
  it("evaluates 10k interactions under 5s with all conforming", () => {
    const cassette = buildCassette(10_000, false);
    const t0 = performance.now();
    const r = evaluate(policy, cassette);
    const elapsed = performance.now() - t0;
    expect(r.interactions).toBe(10_000);
    expect(r.violations).toBe(0);
    expect(r.ok).toBe(true);
    expect(elapsed).toBeLessThan(5_000);
    console.log(`10k conforming: ${elapsed.toFixed(0)}ms`);
  });

  it("evaluates 10k interactions under 5s with a violation on the last line", () => {
    const cassette = buildCassette(10_000, true);
    const t0 = performance.now();
    const r = evaluate(policy, cassette);
    const elapsed = performance.now() - t0;
    expect(r.interactions).toBe(10_000);
    expect(r.ok).toBe(false);
    expect(r.findings[0]!.index).toBe(10_000);
    expect(elapsed).toBeLessThan(5_000);
    console.log(`10k with last-line violation: ${elapsed.toFixed(0)}ms`);
  });

  it("fails fast on malformed input without scanning the whole cassette", () => {
    const cassette = "not-json\n" + buildCassette(10_000, false);
    const t0 = performance.now();
    const r = evaluate(policy, cassette);
    const elapsed = performance.now() - t0;
    expect(r.ok).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.interactions).toBe(0);
    expect(elapsed).toBeLessThan(5_000);
  });

  it("determinism holds at scale", () => {
    const cassette = buildCassette(1_000, false);
    const a = JSON.stringify(evaluate(policy, cassette));
    const b = JSON.stringify(evaluate(policy, cassette));
    expect(a).toBe(b);
  });
});
