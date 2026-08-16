/**
 * llmfix — contract harness for recorded LLM interactions.
 * Style: fail-closed, pure data validation, zero dependencies.
 */

export const LLMFIX_SCHEMA_VERSION = "llmfix/v1";

export interface LlmfixPolicy {
  schemaVersion: string;
  name: string;
  rules: PolicyRule[];
}

export interface PolicyRule {
  id: string;
  type: string;
  params: Record<string, unknown>;
  severity: "violation" | "warning" | "info";
}

export interface Interaction {
  request: Record<string, unknown>;
  response?: unknown;
  recorded_at?: number;
}

export interface Finding {
  index: number;
  ruleId: string;
  severity: "violation" | "warning" | "info";
  message: string;
}

export interface LlmfixResult {
  ok: boolean;
  policyName: string;
  interactions: number;
  violations: number;
  warnings: number;
  infos: number;
  findings: Finding[];
  errors: string[];
}

export class PolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyError";
  }
}

export class LlmfixError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmfixError";
  }
}

const MAX_LINE_BYTES = 64 * 1024;
const VALID_RULE_TYPES = [
  "argSchema",
  "requiredParams",
  "forbiddenParams",
  "modelVocabulary",
  "maxTokens",
  "streamChunks",
];

export function loadPolicy(text: string): LlmfixPolicy {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new PolicyError(`Policy is not valid JSON: ${message}`);
  }
  if (!parsed || typeof parsed !== "object") {
    throw new PolicyError("Policy must be a JSON object");
  }
  const obj = parsed as Record<string, unknown>;

  const known = new Set(["schemaVersion", "name", "rules"]);
  for (const key of Object.keys(obj)) {
    if (!known.has(key)) {
      throw new PolicyError(`Unknown policy field: "${key}"`);
    }
  }
  if (obj.schemaVersion !== LLMFIX_SCHEMA_VERSION) {
    throw new PolicyError(
      `Unsupported policy schemaVersion "${String(obj.schemaVersion)}" (expected ${LLMFIX_SCHEMA_VERSION})`
    );
  }
  if (typeof obj.name !== "string" || obj.name.length === 0) {
    throw new PolicyError('Policy "name" must be a non-empty string');
  }
  if (!Array.isArray(obj.rules)) {
    throw new PolicyError('Policy "rules" must be an array');
  }

  const rules: PolicyRule[] = [];
  for (const raw of obj.rules) {
    if (!raw || typeof raw !== "object") {
      throw new PolicyError("Every rule must be an object");
    }
    const r = raw as Record<string, unknown>;
    const ruleKnown = new Set(["id", "type", "params", "severity"]);
    for (const key of Object.keys(r)) {
      if (!ruleKnown.has(key)) {
        throw new PolicyError(`Unknown rule field: "${key}" (rule "${String(r.id)}")`);
      }
    }
    if (typeof r.id !== "string" || r.id.length === 0) {
      throw new PolicyError("Every rule needs a string id");
    }
    if (typeof r.type !== "string" || r.type.length === 0) {
      throw new PolicyError(`Rule "${r.id}" needs a string type`);
    }
    if (!VALID_RULE_TYPES.includes(r.type)) {
      throw new PolicyError(`Rule "${r.id}" has unknown type "${r.type}"`);
    }
    if (typeof r.params !== "object" || r.params === null) {
      throw new PolicyError(`Rule "${r.id}" needs a params object`);
    }
    const severity: PolicyRule["severity"] =
      r.severity === "warning" ? "warning" : r.severity === "info" ? "info" : "violation";
    rules.push({ id: r.id, type: r.type, params: r.params as Record<string, unknown>, severity });
  }
  return { schemaVersion: LLMFIX_SCHEMA_VERSION, name: obj.name, rules };
}

export function parseCassette(text: string): Interaction[] {
  const interactions: Interaction[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] as string | undefined;
    if (raw === undefined || raw.trim() === "") continue;
    if (Buffer.byteLength(raw, "utf8") > MAX_LINE_BYTES) {
      throw new LlmfixError(`Line ${i + 1} exceeds the ${MAX_LINE_BYTES} byte cap`);
    }
    let entry: unknown;
    try {
      entry = JSON.parse(raw);
    } catch {
      throw new LlmfixError(`Line ${i + 1} is not valid JSON`);
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new LlmfixError(`Line ${i + 1} is not a JSON object`);
    }
    const e = entry as Record<string, unknown>;
    if (!e.request || typeof e.request !== "object" || Array.isArray(e.request)) {
      throw new LlmfixError(`Line ${i + 1} is missing a request object`);
    }
    interactions.push({
      request: e.request as Record<string, unknown>,
      response: e.response,
      recorded_at: typeof e.recorded_at === "number" ? e.recorded_at : undefined,
    });
  }
  return interactions;
}
function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => [k, canonicalize(v)])
  );
}

export function interactionKey(request: Record<string, unknown>): string {
  const canonical = JSON.stringify(canonicalize(request));
  let hash = 0;
  for (let i = 0; i < canonical.length; i++) {
    hash = (hash * 31 + canonical.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue };

function asJsonValue(value: unknown): JsonValue {
  return value as JsonValue;
}

/**
 * Minimal JSON-schema subset used by argSchema rules:
 * { type: "string"|"number"|"integer"|"boolean"|"null"|"array"|"object",
 *   items?: schema, properties?: {name: schema}, required?: string[] }
 * Anything the schema does not constrain passes (schema is a lower bound).
 */
export function validateSchema(value: JsonValue, schema: JsonValue): string | null {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return null;
  }
  const s = schema as { type?: string; items?: JsonValue; properties?: Record<string, JsonValue>; required?: string[] };
  if (s.type) {
    const ok =
      s.type === "string" ? typeof value === "string" :
      s.type === "number" ? typeof value === "number" :
      s.type === "integer" ? typeof value === "number" && Number.isInteger(value) :
      s.type === "boolean" ? typeof value === "boolean" :
      s.type === "null" ? value === null :
      s.type === "array" ? Array.isArray(value) :
      s.type === "object" ? value !== null && typeof value === "object" && !Array.isArray(value) :
      false;
    if (!ok) return `expected type "${s.type}"`;
  }
  if (s.type === "array" && Array.isArray(value) && s.items) {
    for (let i = 0; i < value.length; i++) {
          const inner = validateSchema(value[i] as JsonValue, s.items);
      if (inner) return `item ${i}: ${inner}`;
    }
  }
  if ((s.type === "object" || !s.type) && value !== null && typeof value === "object" && !Array.isArray(value) && s.properties) {
    const obj = value as Record<string, JsonValue>;
    for (const [prop, sub] of Object.entries(s.properties)) {
      if (prop in obj) {
        const inner = validateSchema(obj[prop] as JsonValue, sub);
        if (inner) return `property "${prop}": ${inner}`;
      }
    }
  }
  if (s.type === "object" && value !== null && typeof value === "object" && !Array.isArray(value) && s.required) {
    const obj = value as Record<string, JsonValue>;
    for (const req of s.required) {
      if (!(req in obj)) return `missing required property "${req}"`;
    }
  }
  return null;
}

export function evaluate(policy: LlmfixPolicy, text: string): LlmfixResult {
  const result: LlmfixResult = {
    ok: true,
    policyName: policy.name,
    interactions: 0,
    violations: 0,
    warnings: 0,
    infos: 0,
    findings: [],
    errors: [],
  };

  let interactions: Interaction[];
  try {
    interactions = parseCassette(text);
  } catch (err) {
    result.errors.push(err instanceof Error ? err.message : String(err));
    result.ok = false;
    return result;
  }
  result.interactions = interactions.length;

  if (interactions.length === 0) {
    result.findings.push({
      index: 0,
      ruleId: "-",
      severity: "warning",
      message: "Cassette is empty: no interactions to validate (no data means no proof)",
    });
    result.warnings += 1;
    result.ok = false;
    return result;
  }

  for (let i = 0; i < interactions.length; i++) {
    const it = interactions[i] as Interaction;
      const args = (it.request.args ?? undefined) as Record<string, unknown> | undefined;
    const argsJson: JsonValue = asJsonValue(args ?? null);

    for (const rule of policy.rules) {
      let finding: Finding | null = null;
      switch (rule.type) {
        case "argSchema": {
          const schema = asJsonValue(rule.params.schema ?? null);
          const path = (rule.params.path as string | undefined) ?? "args";
          let target: JsonValue = asJsonValue(it.request ?? {});
          for (const part of path.split(".")) {
            if (part === "args" || !(target !== null && typeof target === "object")) {
              target = argsJson;
            } else if (target !== null && typeof target === "object" && !Array.isArray(target)) {
              target = (target as Record<string, JsonValue>)[part] ?? null;
            } else {
              target = null;
            }
          }
          const problem = validateSchema(target, schema);
          if (problem) {
            finding = { index: i + 1, ruleId: rule.id, severity: rule.severity, message: `Argument validation at "${path}" failed: ${problem}` };
          }
          break;
        }
        case "requiredParams": {
          const need = rule.params.params as string[] | undefined;
          if (Array.isArray(need)) {
            for (const p of need) {
              if (!args || !(p in args)) {
                finding = { index: i + 1, ruleId: rule.id, severity: rule.severity, message: `Required argument "${p}" is missing` };
                break;
              }
            }
          }
          break;
        }
        case "forbiddenParams": {
          const ban = rule.params.params as string[] | undefined;
          if (Array.isArray(ban)) {
            for (const p of ban) {
              if (args && p in args) {
                finding = { index: i + 1, ruleId: rule.id, severity: rule.severity, message: `Forbidden argument "${p}" is present` };
                break;
              }
            }
          }
          break;
        }
        case "modelVocabulary": {
          const allowed = rule.params.models as string[] | undefined;
          const model = typeof (it.request.model ?? undefined) === "string" ? String(it.request.model) : undefined;
          if (Array.isArray(allowed) && model && !allowed.includes(model)) {
            finding = { index: i + 1, ruleId: rule.id, severity: rule.severity, message: `Model "${model}" is not in the allowed vocabulary` };
          }
          break;
        }
        case "maxTokens": {
          const max = rule.params.max as number | undefined;
          const tokens = typeof (it.request.max_tokens ?? undefined) === "number" ? Number(it.request.max_tokens) : undefined;
          if (typeof max === "number" && typeof tokens === "number" && tokens > max) {
            finding = { index: i + 1, ruleId: rule.id, severity: rule.severity, message: `max_tokens ${tokens} exceeds cap ${max}` };
          }
          break;
        }
        case "streamChunks": {
          const expected = rule.params.count;
          const resp = (it.response ?? undefined) as { chunks?: unknown[] } | null | undefined;
          if (typeof expected === "number" && Number.isInteger(expected) && resp && Array.isArray(resp.chunks)) {
            if (resp.chunks.length !== expected) {
              finding = { index: i + 1, ruleId: rule.id, severity: rule.severity, message: `Stream emitted ${resp.chunks.length} chunks, expected ${expected}` };
            }
          }
          break;
        }
      }
      if (finding) {
        result.findings.push(finding);
        if (finding.severity === "violation") result.violations += 1;
        else if (finding.severity === "warning") result.warnings += 1;
        else result.infos += 1;
        if (finding.severity === "violation") result.ok = false;
      }
    }
  }

  return result;
}

export function formatTap(result: LlmfixResult): string {
  const lines: string[] = [];
  lines.push("TAP version 14");
  lines.push(`1..${Math.max(result.interactions, 1)}`);
  lines.push(`# policy: ${result.policyName}`);
  lines.push(`# interactions evaluated: ${result.interactions}`);
  if (result.errors.length > 0) {
    for (const err of result.errors) {
      lines.push(`not ok 1 - [error] cassette: ${err}`);
    }
  } else if (result.interactions === 0) {
    lines.push(`not ok 1 - [warning] -: ${result.findings[0]?.message ?? "empty cassette"}`);
  } else if (result.violations === 0 && result.warnings === 0 && result.infos === 0) {
    lines.push(`ok 1 - all interactions conform to policy`);
  } else {
    for (const f of result.findings) {
      lines.push(`not ok ${f.index} - [${f.severity}] ${f.ruleId}: ${f.message}`);
    }
  }
  lines.push(`# violations: ${result.violations} | warnings: ${result.warnings} | infos: ${result.infos}`);
  lines.push(`# result: ${result.ok ? "PASS" : "FAIL"}`);
  return lines.join("\n") + "\n";
}

export interface JsonReport {
  schemaVersion: string;
  result: "PASS" | "FAIL";
  policy: string;
  interactions: number;
  violations: number;
  warnings: number;
  infos: number;
  findings: Finding[];
  errors: string[];
}

export function formatJsonReport(result: LlmfixResult): string {
  const report: JsonReport = {
    schemaVersion: LLMFIX_SCHEMA_VERSION,
    result: result.ok ? "PASS" : "FAIL",
    policy: result.policyName,
    interactions: result.interactions,
    violations: result.violations,
    warnings: result.warnings,
    infos: result.infos,
    findings: result.findings,
    errors: result.errors,
  };
  return JSON.stringify(report, null, 2) + "\n";
}
