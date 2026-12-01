const { test } = require("node:test");
const assert = require("node:assert/strict");
const { entries, resolve, bookSelection } = require("./writing-presets.js");

const disabled = { id: 1, content: [{ enabled: false, content: "关闭的条目" }] };
const legacy = { id: 2, content: "旧版预设" };
const activeEntry = { enabled: true, position: "bottom", content: "新版条目" };
const current = { id: 3, content: [null, { content: "  " }, ...disabled.content, activeEntry, "旧条目"] };
const library = [disabled, legacy, current];

test("old settings resolve just the first usable writing preset", () => {
  assert.equal(resolve(library, undefined), legacy);
  assert.equal(resolve([disabled], undefined), null);
});

test("explicit selections survive type conversion and never fall through to another preset", () => {
  assert.equal(resolve(library, "3"), current);
  assert.equal(resolve(library, 1), disabled);
  for (const id of [null, "", 4, "deleted"]) assert.equal(resolve(library, id), null);
});

test("only the chosen preset's enabled text is used, including legacy data and placement", () => {
  assert.deepEqual(entries(legacy), [{ content: legacy.content }]);
  assert.deepEqual(entries(current), [activeEntry, { content: "旧条目" }]);
  assert.deepEqual(entries(null), []);
  assert.deepEqual(entries(disabled), []);
});

test("a legacy book keeps at most one of its own previous choices", () => {
  assert.equal(resolve(library, bookSelection({ presetIds: [1, 99, "3", 2] })), current);
  assert.equal(resolve(library, bookSelection({ presetIds: [99] })), null);
  assert.equal(resolve(library, bookSelection({ presetIds: [] })), null);
  assert.equal(resolve(library, bookSelection({ writingPresetId: null, presetIds: [3] })), null);
});
