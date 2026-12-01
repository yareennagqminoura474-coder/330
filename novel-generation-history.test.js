const { test } = require("node:test");
const assert = require("node:assert/strict");
const history = require("./novel-generation-history.js");

const request = { endpoint: "https://user:password@example.org/v1?key=private-value", secret: "private-value",
  model: "writing", mode: "new_chapter", api: "primary", startedAt: 1 };
test("empty output, reported usage, interrupted reception and user pauses are independent", () => {
  const generation = { stats: { httpEOF: true, responseModel: "returned-model" }, usage: { outputTokens: 245 }, raw: "", finishReason: "stop" };
  const entry = history.record({ ...request, generation, bodyCharacters: 0 });
  assert.equal(entry.outcome, "empty");
  assert.equal(entry.outputTokens, 245);
  assert.equal(entry.returnedModel, "returned-model");
  assert.equal(entry.provider, "example.org");
  const failure = history.record({ ...request, generation: { providerError: { code: 500, message: "secret prose" }, raw: "secret prose" }, bodyCharacters: 12 });
  assert.equal(failure.outcome, "interrupted");
  assert.equal(failure.outputTokens, null);
  assert.equal(failure.bodyCharacters, 12);
  assert.equal(history.record({ ...request, generation, stopped: true }).outcome, "paused");
  assert.doesNotMatch(JSON.stringify([entry, failure]), /password|private-value|secret prose/);
});
