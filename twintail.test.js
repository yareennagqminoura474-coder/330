const test = require("node:test");
const assert = require("node:assert/strict");
globalThis.EPhoneNovelStream = require("./novel-stream.js");
globalThis.ephoneChatResponse = require("./chat-response.js");
require("./twintail.js");
const plugin = globalThis.EPhoneTwinTail;
const packet = text => JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] });
const encoder = new TextEncoder();

test("emits array elements before EOF and survives a broken tail", async () => {
  let controller, first;
  const firstReceived = new Promise(resolve => { first = resolve; });
  const response = new Response(new ReadableStream({ start(c) { controller = c; } }));
  const run = plugin.read(response, { waitForEOF: true, onProgress: update => {
    if (update.raw) first(update.raw);
  } }, "绿江小说");
  const text = '这句里有括号 ] 和引号 "。';
  for (const byte of encoder.encode("[" + packet(text))) controller.enqueue(Uint8Array.of(byte));
  assert.equal(await firstReceived, text);
  controller.enqueue(encoder.encode("," + packet("后半句。")));
  controller.close();
  const result = await run;
  assert.equal(result.raw, text + "后半句。");
  assert.equal(result.partial, true);
});

test("reads QQ stream once and preserves late prose, actual usage and stop reason", async () => {
  const sse = obj => "data: " + JSON.stringify(obj) + "\n\n";
  const response = new Response(sse({ choices: [{ delta: { content: "上半句", reasoning_content: "思考" } }] }) +
    "data: [DONE]\n\n" + sse({ choices: [{ delta: { content: "下半句" }, finish_reason: "stop" }], usage: { completion_tokens: 12 } }),
    { headers: { "Content-Type": "text/event-stream" } });
  const result = await plugin.chat(response, new AbortController().signal, "QQ 回复", false);
  assert.equal(result.choices[0].message.content, "上半句下半句");
  assert.equal(result.usage.completion_tokens, 12);
  assert.equal(result.choices[0].finish_reason, "stop");
  assert.equal(response.bodyUsed, true);
  assert.equal(plugin.nativeUrl("https://example.org/models/m:generateContent?key=fake", true), "https://example.org/models/m:streamGenerateContent?key=fake&alt=sse");
});

test("preserves ordinary arrays and reports explicit provider failures", async () => {
  const raw = JSON.stringify([{ type: "text", content: "一段正文" }]);
  const original = await globalThis.EPhoneNovelStream.read(new Response(raw), { waitForEOF: true });
  assert.equal((await plugin.read(new Response(raw), { waitForEOF: true }, "测试")).raw, original.raw);
  await assert.rejects(plugin.read(new Response('[{"error":{"message":"测试错误"}}]'), {}, "测试"), /测试错误/);
});


test("request settings keep each task independent and never repeat a rejected or cancelled request", async () => {
  const vm = require("node:vm"), fs = require("node:fs");
  const records = new Map([["ephone.twintail.levels.v1", JSON.stringify({ qq: "low", novel: "auto", aux: "follow" })]]);
  const context = { URL, localStorage: { getItem: key => records.get(key), setItem: (key, value) => records.set(key, value) } };
  vm.runInNewContext(fs.readFileSync(require.resolve("./twintail-engine"), "utf8"), context);
  const plugin = context.EPhoneTwinTailControls;
  const url = "https://example.invalid/v1/chat/completions?key=mock-query-key";
  const options = { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: "private test prose" }], model: "test" }), signal: new AbortController().signal };
  let requests = 0, actual;
  const response = new Response("test");
  const forward = async (_, next) => { requests++; actual = next; return response; };
  assert.equal(await plugin.send(forward, url, options, "绿江小说"), response);
  assert.equal(actual, options);
  await plugin.send(forward, url, options);
  assert.equal(JSON.parse(actual.body).reasoning_effort, "low");
  assert.equal(actual.signal, options.signal);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(plugin.send(async (_, next) => { requests++; next.signal.throwIfAborted(); }, url, { ...options, signal: controller.signal }, "QQ 回复"), { name: "AbortError" });
  assert.equal(requests, 3);
  const history = records.get("ephone.twintail.requests.v1");
  assert.match(history, /已取消/);
  assert.doesNotMatch(history, /private test prose|mock-query-key/);
});


test("opt-in stream protection ignores heartbeats and returns all received text", async () => {
  const streams = globalThis.EPhoneNovelStream;
  let heartbeat, cancelled = false;
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"留住这句。"}}]}\n\n'));
      heartbeat = setInterval(() => controller.enqueue(encoder.encode(": ping\n\nevent: ping\ndata: {}\n\n")), 5);
    },
    cancel() { cancelled = true; clearInterval(heartbeat); },
  }));
  try {
    const result = await streams.read(response, { waitForEOF: true, idleDuringMs: 35 });
    assert.equal(result.raw, "留住这句。");
    assert.equal(result.partial, true);
    assert.equal(result.aborted, false);
    assert.equal(result.stats.completionSignal, "idle_protection");
    assert.equal(cancelled, true);
  } finally { clearInterval(heartbeat); }
  await assert.rejects(
    streams.read(new Response(new ReadableStream({ start() {} })), { idleBeforeMs: 15 }),
    error => error.code === "EPHONE_STREAM_IDLE" && error.stats.idleProtection,
  );
});


test("Vertex pass-through preserves the original request, and other providers keep their own policies", () => {
  const vm = require("node:vm"), fs = require("node:fs");
  const provider = require("./twintail-provider");
  const values = new Map([["ephone.twintail.v5", '{"enabled":true,"chatStream":true,"advanced":true}']]);
  const context = { URL, EPhoneTwinTailProvider: provider, localStorage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) } };
  vm.runInNewContext(fs.readFileSync(require.resolve("./twintail-engine"), "utf8"), context);
  const controls = context.EPhoneTwinTailControls;
  assert.equal(controls.getSettings().chatStream, true);
  controls.updateSettings({ ...controls.getSettings(), qq: "low", clean: true });
  const messages = [{ role: "system", content: "世界书\u0000\n记忆" }, { role: "user", content: "继续" }];
  const options = { method: "POST", body: JSON.stringify({ model: "google/mock", messages, stream: true }) };
  const vertex = "https://aiplatform.googleapis.com/v1/projects/mock/locations/global/endpoints/openapi";
  const endpoint = provider.endpoint(vertex, "chat/completions");
  assert.equal(endpoint, vertex + "/chat/completions");
  assert.equal(controls.prepareRequest(endpoint, options, "QQ 回复").options, options);
  const lookalike = endpoint.replace(".googleapis.com", ".googleapis.com.example.invalid");
  assert.equal(provider.describe(lookalike).id, "compatible");
  const outgoing = JSON.parse(controls.prepareRequest(lookalike, options, "QQ 回复").options.body);
  assert.deepEqual(outgoing.messages, [{ role: "system", content: "世界书\n记忆" }, messages[1]]);
  assert.equal(outgoing.reasoning_effort, "low");
  assert.equal(controls.prepareRequest("https://example.invalid/v1/images/generations", options), null);
  controls.updateSettings({ ...controls.getSettings(), vertexPass: false });
  assert.equal(JSON.parse(controls.prepareRequest(endpoint, options, "QQ 回复").options.body).reasoning_effort, "low");
  const reloaded = { ...context };
  vm.runInNewContext(fs.readFileSync(require.resolve("./twintail-engine"), "utf8"), reloaded);
  assert.equal(reloaded.EPhoneTwinTailControls.getSettings().vertexPass, false);
  assert.equal(reloaded.EPhoneTwinTailControls.getSettings().chatStream, true);
});
