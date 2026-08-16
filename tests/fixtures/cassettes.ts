export const CONFORMING_CASSETTE = JSON.stringify({
  request: {
  model: "gpt-4.1-mini",
  messages: [{ role: "user", content: "hello" }],
  max_tokens: 512,
  args: { temperature: 0.2, tools: [{ type: "function" }] },
},
}) +
"\n" +
JSON.stringify({
  request: {
  model: "claude-sonnet-4-5",
  messages: [{ role: "user", content: "hi" }],
  args: { temperature: 0.0 },
},
});

export const BAD_MODEL_CASSETTE = JSON.stringify({
  request: {
  model: "gpt-99",
  messages: [],
  args: {},
},
});

export const FORBIDDEN_PARAM_CASSETTE = JSON.stringify({
  request: {
  model: "gpt-4.1-mini",
  messages: [],
  args: { temperature: 0.5, unsafe_param: true },
},
});

export const MISSING_REQUIRED_CASSETTE = JSON.stringify({
  request: {
  model: "gpt-4.1-mini",
  messages: [],
  args: {},
},
});

export const BAD_SCHEMA_CASSETTE = JSON.stringify({
  request: {
  model: "gpt-4.1-mini",
  messages: [],
  args: { temperature: "too hot", tools: "nope" },
},
});

export const TOKEN_CAP_CASSETTE = JSON.stringify({
  request: {
  model: "gpt-4.1-mini",
  messages: [],
  max_tokens: 9000,
  args: {},
},
});

export const CHUNK_CASSETTE = JSON.stringify({
  request: {
  model: "gpt-4.1-mini",
  messages: [],
  args: { temperature: 0.1 },
},
  response: { chunks: ["a", "b", "c"] },
});

export const CHUNK_CASSETTE_WRONG = JSON.stringify({
  request: {
  model: "gpt-4.1-mini",
  messages: [],
  args: { temperature: 0.1 },
},
  response: { chunks: ["a"] },
});

export const INVALID_JSON_CASSETTE = '{"model":"x"\n';

export const MISSING_REQUEST_CASSETTE = JSON.stringify({ response: {} });

export const POLICY = JSON.stringify({
  schemaVersion: "llmfix/v1",
  name: "assistant-worker",
  rules: [
    { id: "r1", type: "modelVocabulary", params: { models: ["gpt-4.1-mini", "claude-sonnet-4-5"] }, severity: "violation" },
    { id: "r2", type: "requiredParams", params: { params: ["temperature"] }, severity: "violation" },
    { id: "r3", type: "forbiddenParams", params: { params: ["unsafe_param"] }, severity: "violation" },
    { id: "r4", type: "argSchema", params: { path: "args", schema: { type: "object", properties: { temperature: { type: "number" }, tools: { type: "array" } } } }, severity: "violation" },
    { id: "r5", type: "maxTokens", params: { max: 4096 }, severity: "violation" },
    { id: "r6", type: "streamChunks", params: { count: 3 }, severity: "warning" },
  ],
});

export const INVALID_POLICY_JSON = "not-json{";

export const UNKNOWN_RULE_POLICY = JSON.stringify({
  schemaVersion: "llmfix/v1",
  name: "x",
  rules: [{ id: "r1", type: "timeTravel", params: {} }],
});

export const RECORD_NOISE_CASSETTE =
  JSON.stringify({ request: { model: "gpt-4.1-mini", messages: [], args: { temperature: 0.2 } } }) + "\n" +
  JSON.stringify({ request: { model: "gpt-99", messages: [], args: {} }, recorded_new: true }) + "\n";
