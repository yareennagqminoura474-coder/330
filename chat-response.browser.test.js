const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), http = require("node:http");
const { chromium } = require("playwright-core");
(async () => {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = path.resolve(__dirname, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(__dirname + path.sep) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.setHeader("Content-Type", file.endsWith(".js") ? "application/javascript" : file.endsWith(".css") ? "text/css" : "text/html");
    res.end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
  const calls = [], errors = []; let fixtures = [], holdRequest = false, heldRoute, providerRequests = 0;
  const header = { type: "narration", content: "2026年3月5日，07点20分，星期四，地点：客厅" };
  const vertexBase = "https://us-central1-aiplatform.googleapis.com/v1/projects/mock-project/locations/us-central1/endpoints/openapi";
  const vertexCalls = [];
  const reply = (content) => ({ type: "text", name: "林", content });
  const openai = (raw, finish_reason = "stop") => ({ choices: [{ message: { content: raw }, finish_reason }] });
  const json = (items) => JSON.stringify(items);
  try {
    const page = await browser.newPage({ viewport: { width: 420, height: 900 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", async (route) => {
      const url = route.request().url(); if (url.startsWith(origin)) return route.continue();
      if (url.includes("unpkg.com/dexie")) return route.fulfill({ contentType: "application/javascript", body: fs.readFileSync(path.join(path.dirname(require.resolve("dexie")), "dexie.min.js"), "utf8") });
      if (url.startsWith("https://reply-test.invalid/") || url.startsWith("https://generativelanguage.googleapis.com/") || url.startsWith(vertexBase)) {
        providerRequests++;
        if (url.startsWith(vertexBase)) vertexCalls.push({ url, auth: route.request().headers().authorization });
        const body = route.request().postDataJSON(), daily = require("./browser-test-fixtures.js").dailyReply(body.messages?.[0]?.content || "");
        if (daily) return route.fulfill({ contentType: "application/json", body: JSON.stringify(daily) });
        calls.push(body);
        if (holdRequest) { heldRoute = route; return; }
        const fixture = fixtures.shift();
        if (!fixture) return route.fulfill({ status: 500, body: "Missing isolated test fixture" });
        if (fixture.sse) return route.fulfill({ contentType: "text/event-stream", body: fixture.sse });
        if (fixture.httpStatus) return route.fulfill({ status: fixture.httpStatus, contentType: "application/json", body: JSON.stringify({ error: { message: "isolated HTTP 500 failure" } }) });
        if (fixture.rawHttp) return route.fulfill({ contentType: "application/json", body: fixture.rawHttp });
        return route.fulfill({ contentType: "application/json", body: JSON.stringify(fixture) });
      }
      return route.abort(); // No real provider calls or user data.
    });
    await page.goto(origin, { waitUntil: "domcontentloaded" }); await page.waitForFunction(() => window.ephoneAppReady);
    await page.locator("#update-notice-dismiss-btn").click();
    await page.evaluate(async () => {
      const config = await window.db.apiConfig.get("main") || { id: "main" };
      await window.db.apiConfig.put({ ...config, proxyUrl: "https://reply-test.invalid/v1", apiKey: "test-placeholder", model: "test-model", secondaryProxyUrl: "https://reply-test.invalid/v1", secondaryApiKey: "test-aux-placeholder", secondaryModel: "auxiliary-test-model" });
      const avatar = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="lightblue"/></svg>');
      const member = { id: "reply-person", originalName: "林", groupNickname: "林", persona: "爱好书法。", avatar };
      await window.db.presets.clear();
      await window.db.presets.bulkPut([
        { id: 1, name: "简练", content: [{ content: "STYLE_FIRST_ONLY" }] },
        { id: "preset-2", name: "对白", content: [{ content: "STYLE_SECOND_ONLY" }, { content: "STYLE_DISABLED", enabled: false }] },
      ]);
      await window.db.chats.put({ id: member.id, name: "林", originalName: "林", isGroup: false, avatar, settings: { aiPersona: member.persona, aiAvatar: avatar, maxMemory: 20 }, history: [{ role: "user", content: "继续", timestamp: 100 }] });
      await window.db.chats.put({ ...await window.db.chats.get(member.id), id: "reply-offline", settings: { aiPersona: member.persona, isOfflineMode: true, offlinePresetId: 1, maxMemory: 20 } });
      for (const [id, watch] of [["reply-watch", true], ["reply-standard", false]]) {
        await window.db.chats.put({ id, name: id, isGroup: true, isSpectatorGroup: watch, avatar, members: [member],
          settings: { maxMemory: 20, myNickname: "我", linkedMemoryChatIds: [], linkedWorldBookIds: [] }, history: [{ role: "user", content: "继续", timestamp: 100 }] });
      }
    });
    await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForFunction(() => window.ephoneAppReady);
    async function chooseWritingPreset(selectId, value) {
      await page.evaluate(() => window.openPresetScreen());
      await page.locator("#" + selectId).selectOption(value);
      await page.waitForFunction((id) => !document.getElementById(id).disabled, selectId);
    }
    const chatSelector = "chat-writing-preset", novelSelector = "novel-writing-preset";
    const beforeSelecting = providerRequests;
    await page.evaluate(() => window.openPresetScreen());
    assert.equal(await page.locator("#" + chatSelector).inputValue(), "preset:1");
    assert.equal(await page.locator("#" + novelSelector).inputValue(), "preset:1");
    await chooseWritingPreset(novelSelector, "");
    assert.equal(await page.locator("#" + chatSelector).inputValue(), "preset:1");
    await chooseWritingPreset(chatSelector, "preset:preset-2");
    assert.equal(await page.locator("#" + novelSelector).inputValue(), "");
    await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForFunction(() => window.ephoneAppReady);
    await page.evaluate(() => window.openPresetScreen());
    assert.equal(await page.locator("#" + chatSelector).inputValue(), "preset:preset-2");
    assert.equal(await page.locator("#" + novelSelector).inputValue(), "");
    await chooseWritingPreset(novelSelector, "preset:1");
    assert.equal(await page.locator("#" + chatSelector).inputValue(), "preset:preset-2");
    assert.equal(providerRequests, beforeSelecting, "persisting separate writing presets is local");
    async function openChat(id) {
      await page.evaluate(() => window.showScreen("chat-list-screen"));
      await page.locator(`.chat-list-item[data-chat-id="${id}"]`).click();
      await page.waitForSelector("#chat-interface-screen.active");
    }
    async function generate(id, responses, failure) {
      await openChat(id); fixtures = [...responses]; const before = calls.length;
      await page.locator(id === "reply-watch" ? "#spectator-propel-btn" : "#wait-reply-btn").click();
      if (failure) {
        try { await page.waitForFunction((text) => { const modal = document.getElementById("custom-modal-overlay"); return modal?.classList.contains("visible") && modal.textContent.includes(text); }, failure); }
        catch (error) { throw new Error(id + ": expected failure " + failure + "; actual " + await page.locator("#custom-modal-overlay").textContent(), { cause: error }); }
        await page.locator("#custom-modal-overlay button").last().click();
      }
      await page.waitForFunction(() => !window.isPersonaSpaceBusy());
      assert.equal(fixtures.length, 0); return calls.slice(before);
    }
    const morning = new Date(2026, 2, 5, 7, 20).getTime();
    const offlineRequests = await generate("reply-offline", [openai(json([reply("线下文风。")]))]);
    const offlineBody = JSON.stringify(offlineRequests[0]);
    assert.equal(offlineBody.split("STYLE_FIRST_ONLY").length - 1, 1);
    assert.ok(!offlineBody.includes("STYLE_SECOND_ONLY"));
    await openChat("reply-watch"); await page.evaluate((time) => window.ephoneTimeMachine.jumpTo(time, "frozen"), morning);
    const multipart = json([header, reply("多段回复的正文没有丢失。")]);
    await generate("reply-watch", [{ candidates: [{ content: { parts: [{ thought: true, text: "不展示的思考" }, { text: multipart.slice(0, 40) }, { text: multipart.slice(40) }] }, finishReason: "STOP" }] }]);
    assert.ok(await page.evaluate(async () => (await window.db.chats.get("reply-watch")).history.some((item) => item.content === "多段回复的正文没有丢失。")));
    for (const id of ["reply-person", "reply-standard", "reply-watch"]) {
      await openChat(id); await page.evaluate((time) => window.ephoneTimeMachine.jumpTo(time, "frozen"), morning);
      const countBefore = await page.evaluate(async (id) => (await window.db.chats.get(id)).history.length, id);
      const long = "这段已经生成的正文必须全部显示，不因长度或格式被丢弃。".repeat(250);
      const tail = "最后已经收到的尾句也完整保留。";
      const partial = json([header, reply(long)]).slice(0, -1) + ',{"type":"text","name":"林","content":"' + tail;
      const requests = await generate(id, [openai(partial, "length")]);
      assert.equal(requests.length, 1, id);
      assert.equal(requests[0].max_tokens, undefined); assert.equal(requests[0].max_completion_tokens, undefined);
      const outgoing = JSON.stringify(requests[0]);
      assert.equal(outgoing.split("STYLE_SECOND_ONLY").length - 1, 1, id);
      assert.ok(!outgoing.includes("STYLE_FIRST_ONLY") && !outgoing.includes("STYLE_DISABLED"), id);
      const added = await page.evaluate(async ({ id, countBefore }) => (await window.db.chats.get(id)).history.slice(countBefore), { id, countBefore });
      assert.equal(added.filter((item) => item.content === long).length, 1, id + ": keep all thousands of received characters");
      assert.equal(added.filter((item) => item.content === tail).length, 1, id + ": keep the unclosed final text string");
      assert.equal(added.filter((item) => item.type === "narration" && /2026年3月5日/.test(item.content)).length, 1, id + ": exactly one opening clock header, without hiding prose");
      assert.equal(await page.evaluate(() => window.ephoneTimeMachine.nowMs()), morning);
      const headerOnly = await generate(id, [openai(json([header]) + ', {"type":"transfer","amount":999')], "没有剧情正文");
      assert.equal(headerOnly.length, 1, "a time-only response is explained without retry or executing an incomplete payment");
      assert.equal(await page.evaluate(async (id) => (await window.db.chats.get(id)).history.some((item) => item.type === "transfer"), id), false);
      await generate(id, [openai("无需角色元数据也要显示的原始正文。")]);
      assert.ok(await page.evaluate(async (id) => (await window.db.chats.get(id)).history.some((item) => item.content === "无需角色元数据也要显示的原始正文。"), id));
      const combinedBody = "补齐时间标题之后，这里的剧情不能被一起删除。";
      await generate(id, [openai(json([{ ...header, content: header.content + "\n\n" + combinedBody }]))]);
      assert.ok(await page.evaluate(async ({ id, content }) => (await window.db.chats.get(id)).history.some((item) => item.content === content), { id, content: combinedBody }));
      const quoted = '问的时候客气一点，不要说"我今晚带爸妈来"，说家里人想登门感谢。';
      const following = "下一条独立消息也完整保留。";
      const literalMarkup = "这里的 <visit> 和 a < b & c > d 也必须完整显示。";
      const malformed = json([reply(quoted), reply(following), reply(literalMarkup)]).replace(/\\"/g, '"');
      const quoteRequests = await generate(id, [openai(malformed)]);
      assert.equal(quoteRequests.length, 1, id + ": quote recovery is local, not a second API call");
      for (const content of [quoted, following, literalMarkup]) {
        const saved = await page.evaluate(async ({ id, content }) => (await window.db.chats.get(id)).history.filter((item) => item.content === content), { id, content });
        assert.equal(saved.length, 1, id + ": save the full original sentence exactly once");
        const bubble = page.locator(`.message-bubble[data-timestamp="${saved[0].timestamp}"]`);
        assert.ok((await bubble.textContent()).includes(content), id + ": the actual mobile bubble must show all received words");
      }
    }
    for (const id of ["reply-person", "reply-standard", "reply-watch"]) {
      for (const [fixture, message] of [[{ httpStatus: 500 }, "500"], [{ rawHttp: '{"choices":[' }, "接口响应数据未完整传输"],
        [{ choices: [{ message: { content: null, reasoning_content: "not a final reply" } }], usage: { completion_tokens: 5000, completion_tokens_details: { reasoning_tokens: 5000 } } }, "最终正文确实为空"]]) {
        const before = await page.evaluate(async (id) => (await window.db.chats.get(id)).history, id);
        const requests = await generate(id, [fixture], message);
        assert.equal(requests.length, 1, id + ": failed API calls do not trigger retries");
        assert.deepEqual(await page.evaluate(async (id) => (await window.db.chats.get(id)).history, id), before);
      }
    }
    const fences = '```json\n' + json([header]) + '\n```\n```json\n' + json([reply("第二个格式块也保留。")]) + '\n```';
    await generate("reply-watch", [openai(fences)]);
    assert.ok(await page.evaluate(async () => (await window.db.chats.get("reply-watch")).history.some((item) => item.content === "第二个格式块也保留。")));
    await generate("reply-standard", [openai([{ type: "text", text: json([reply("数组格式的回复也保留。")]) }])]);
    assert.ok(await page.evaluate(async () => (await window.db.chats.get("reply-standard")).history.some((item) => item.content === "数组格式的回复也保留。")));
    await generate("reply-watch", [{ data: openai(json([reply("包装在data里面的正文也能显示。")])) }]);
    assert.ok(await page.evaluate(async () => (await window.db.chats.get("reply-watch")).history.some((item) => item.content === "包装在data里面的正文也能显示。")));
    await generate("reply-watch", [openai([reply("直接返回对象数组的第三方正文也能显示。")])]);
    assert.ok(await page.evaluate(async () => (await window.db.chats.get("reply-watch")).history.some((item) => item.content === "直接返回对象数组的第三方正文也能显示。")));
    // A genuinely empty response still cannot create a second paid request.
    await openChat("reply-watch"); await page.evaluate((time) => window.ephoneTimeMachine.jumpTo(time, "frozen"), morning);
    const historyBeforeFailure = await page.evaluate(async () => (await window.db.chats.get("reply-watch")).history);
    fixtures = [openai("")]; const beforeFailure = calls.length;
    await page.locator("#spectator-propel-btn").click();
    await page.waitForFunction(() => { const modal = document.getElementById("custom-modal-overlay"); return modal?.classList.contains("visible") && modal.textContent.includes("未自动重试"); });
    assert.equal(calls.length - beforeFailure, 1);
    assert.deepEqual(await page.evaluate(async () => (await window.db.chats.get("reply-watch")).history), historyBeforeFailure);
    assert.equal(await page.evaluate(async () => (await window.db.spaceClock.get("main"))?.holdNextReply), true);
    await page.locator("#custom-modal-overlay button").last().click(); await page.waitForFunction(() => !window.isPersonaSpaceBusy());
    // A second press stops the one in-flight request, not starts another.
    holdRequest = true; fixtures = [];
    const beforeCancel = calls.length;
    await page.locator("#spectator-propel-btn").click();
    await page.waitForFunction(() => window.isPersonaSpaceBusy());
    await page.waitForFunction(() => document.querySelector("#spectator-propel-btn")?.classList.contains("is-generating") || window.isPersonaSpaceBusy());
    for (let i = 0; i < 100 && !heldRoute; i++) await page.waitForTimeout(50);
    assert.ok(heldRoute); assert.equal(calls.length - beforeCancel, 1);
    await page.locator("#spectator-propel-btn").click(); await page.waitForFunction(() => !window.isPersonaSpaceBusy());
    await heldRoute.fulfill({ contentType: "application/json", body: JSON.stringify(openai(json([reply("停止后不应出现。")])) ) }).catch(() => {});
    assert.deepEqual(await page.evaluate(async () => (await window.db.chats.get("reply-watch")).history), historyBeforeFailure);
    holdRequest = false;
    const beforeDisabling = providerRequests;
    await chooseWritingPreset(chatSelector, "");
    assert.equal(await page.locator("#" + novelSelector).inputValue(), "preset:1");
    assert.equal(providerRequests, beforeDisabling);
    // Native Gemini preserves already-received text even on MAX_TOKENS.
    await page.evaluate(async () => {
      const config = await window.db.apiConfig.get("main");
      await window.db.apiConfig.put({ ...config, proxyUrl: "https://generativelanguage.googleapis.com/v1beta/models", model: "test-gemini" });
    });
    await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForFunction(() => window.ephoneAppReady);
    const gemini = (text, reason = "STOP") => ({ candidates: [{ content: { parts: [{ thought: true, text: "hidden thoughts" }, { text: text.slice(0, 20) }, { text: text.slice(20) }] }, finishReason: reason }] });
    for (const id of ["reply-person", "reply-standard", "reply-watch"]) {
      const content = "原生接口触及服务商长度上限，仍保留已收到的正文。";
      const requests = await generate(id, [gemini(json([header, reply(content)]).slice(0, -1), "MAX_TOKENS")]);
      assert.equal(requests.length, 1); assert.ok(requests[0].contents);
      assert.ok(!JSON.stringify(requests[0]).includes("STYLE_"), id + ": explicit opt-out survives reload");
      assert.equal(requests[0].generationConfig?.maxOutputTokens, undefined);
      assert.ok(await page.evaluate(async ({ id, content }) => (await window.db.chats.get(id)).history.some((item) => item.content === content), { id, content }));
      const manualRequests = await generate(id, [gemini(json([header, reply("原生接口手动请求的正文。")]))]);
      assert.equal(manualRequests.length, 1);
      assert.ok(!JSON.stringify(manualRequests).includes("本轮回复完整性修复"));
      assert.ok(await page.evaluate(async (id) => (await window.db.chats.get(id)).history.some((item) => item.content === "原生接口手动请求的正文。"), id));
    }
    await page.evaluate(() => window.showScreen("api-settings-screen"));
    await page.locator("#twintail-chat").check();
    await page.locator("#twintail-open").click();
    await page.locator("#twintail-panel-advanced").check();
    assert.equal(await page.locator("#twintail-advanced").isChecked(), true);
    await page.locator("#twintail-qq-level").selectOption("low");
    await page.locator("#twintail-recovery-enabled").locator("xpath=ancestor::details").locator("summary").click();
    await page.locator("#twintail-recovery-enabled").check();
    await page.locator("#twintail-close").click();
    await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForFunction(() => window.ephoneAppReady);
    assert.equal(await page.evaluate(() => window.EPhoneTwinTail.chatStream), true);
    for (const id of ["reply-person", "reply-watch"]) {
      const visible = "双马尾接收完整回复。";
      const sse = "data: " + JSON.stringify(gemini(json([header, reply(visible)]))) + "\n\ndata: [DONE]\n\n";
      const requests = await generate(id, [{ sse }]);
      assert.equal(requests.length, 1);
      assert.equal(requests[0].generationConfig.thinkingConfig.thinkingLevel, "LOW");
      assert.ok(await page.evaluate(async ({ id, visible }) => (await window.db.chats.get(id)).history.some(item => item.content === visible), { id, visible }));
    }
    await page.evaluate(() => window.showScreen("api-settings-screen"));
    await page.locator("#twintail-open").click();
    assert.match(await page.locator("#twintail-history").textContent(), /QQ 观看模式/);
    assert.match(await page.locator("#twintail-history").textContent(), /QQ 回复/);
    await page.locator("#twintail-close").click();
    await page.locator("#twintail-view").click();
    assert.match(await page.locator("#twintail-body").inputValue(), /双马尾接收完整回复/);
    assert.doesNotMatch(await page.locator("#twintail-body").inputValue(), /hidden thoughts/);
    await page.locator("#twintail-dialog button").click();
    await page.waitForFunction(async () => {
      const req = indexedDB.open("ephone-twintail-recovery", 1);
      const db = await new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = reject; });
      try {
        const read = db.transaction("replies").objectStore("replies").get((window.EPHONE_SPACE_ID || "default") + ":qq");
        return await new Promise(resolve => { read.onsuccess = () => resolve(read.result?.raw?.includes("双马尾接收完整回复")); });
      } finally { db.close(); }
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.ephoneAppReady);
    await openChat("reply-person");
    await page.locator("#twintail-chat-open").click();
    const recoveryButton = page.locator("#twintail-recover-qq");
    await recoveryButton.locator("xpath=ancestor::details").locator("summary").click();
    await recoveryButton.click();
    await page.waitForSelector("#twintail-dialog[open]");
    assert.match(await page.locator("#twintail-body").inputValue(), /双马尾接收完整回复/);
    await page.locator("#twintail-dialog button").click();
    await page.locator("#twintail-close").click();
    await page.evaluate(() => window.showScreen("api-settings-screen"));
    await page.evaluate(async vertexBase => window.db.apiConfig.update("main", { proxyUrl: vertexBase, apiKey: "fake-vertex-oauth", model: "google/mock-gemini" }), vertexBase);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.ephoneAppReady);
    await page.evaluate(() => window.showScreen("api-settings-screen"));
    const vertexStatus = page.locator("#primary-provider-tools > p");
    assert.match(await vertexStatus.textContent(), /google\/mock-gemini.*Vertex AI.*直连/);
    const sse = "data: " + JSON.stringify({ choices: [{ delta: { content: json([header, reply("官方端点的剧情测试。")]) }, finish_reason: "stop" }] }) + "\n\ndata: [DONE]\n\n";
    const direct = await generate("reply-person", [{ sse }]);
    assert.equal(direct.length, 1);
    assert.deepEqual(vertexCalls, [{ url: vertexBase + "/chat/completions", auth: "Bearer fake-vertex-oauth" }]);
    assert.equal(direct[0].model, "google/mock-gemini");
    assert.equal(direct[0].reasoning_effort, undefined);
    assert.match(JSON.stringify(direct[0].messages), /爱好书法/);
    assert.ok(await page.evaluate(async () => (await window.db.chats.get("reply-person")).history.some(item => item.content === "官方端点的剧情测试。")));
    await page.locator("#twintail-chat-open").click();
    await page.locator("#twintail-vertex-pass").locator("xpath=ancestor::details").locator("summary").click();
    await page.locator("#twintail-vertex-pass").uncheck();
    await page.locator("#twintail-close").click();
    const adapted = await generate("reply-person", [{ sse }]);
    assert.equal(adapted.length, 1);
    assert.equal(adapted[0].reasoning_effort, "low");
    assert.deepEqual(vertexCalls[0], vertexCalls[1]);
    await page.evaluate(() => window.showScreen("api-settings-screen"));
    await page.locator("#twintail-enabled").uncheck();
    assert.equal(await page.locator("#twintail-chat").isDisabled(), true);
    assert.deepEqual(errors, []);
    console.log("PASS: all three chat modes preserve long/length-marked and incomplete-JSON text, unnamed replies and narration after time headers; no output caps or extra requests, unfinished payments stay inert, real empty/errors/cancellation still work");
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
