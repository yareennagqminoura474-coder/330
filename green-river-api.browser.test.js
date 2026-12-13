// Real mobile app/UI and IndexedDB; all provider traffic is intercepted.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), http = require("node:http");
const { chromium } = require("playwright-core");

(async () => {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname), file = path.resolve(__dirname, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(__dirname + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    res.setHeader("Content-Type", file.endsWith(".js") ? "application/javascript" : file.endsWith(".css") ? "text/css" : "text/html"); res.end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch({ executablePath: process.env.EPHONE_TEST_BROWSER || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
  const calls = [], errors = [], dialogs = [], held = []; let failPrimary = false, upstreamFailure = false, invalidPrimary = "", responseFormat = "json", lengthReason = false, holdPrimary = false, serial = 0, shortSse = false, completionText = "";
  let memoryMode = 'ok';
  const shortRaw = "<novel_title>一起去旧书店吧</novel_title><novel_content>他拿出了一本刚刚";
  const chapter = (n) => ({ title: "第" + n + "章 <约定>", content: "完整小说正文" + n + "：\n" + (n === 1 ? "陈安正在整理书架。" : n === 2 ? "林澈把旧书摆上柜台。" : "") + "日常散步和整理旧书的完整细节。".repeat(80) + '\n<约定>照旧。<img src=x onerror="window.__greenRiverInjected=true">' + "CHAPTER_END_" + n + "，数学符号（$\\in$ 与 $\\notin$）。", summary: "本章总结" + n + '：</textarea><img src=x onerror="window.__greenRiverInjected=true">' + (n === 1 ? "\n【近况｜陈安｜书架】正在等一块新隔板。\n【近况｜许婶｜行李】拉杆送去维修了。\n【惦记｜许婶、陈安｜交书】听陈安说过，等交书后再问。\n【亲历｜陈安｜侧门】他只看见蓝色雨衣。" : "") });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    page.on("pageerror", (error) => errors.push(error.message)); page.on("dialog", (dialog) => { dialogs.push(dialog.message()); return dialog.accept(); });
    await page.route("**/*", async (route) => {
      const request = route.request(), url = request.url(); if (url.startsWith(origin)) return route.continue();
      if (url.includes("unpkg.com/dexie")) return route.fulfill({ contentType: "application/javascript", body: fs.readFileSync(path.join(path.dirname(require.resolve("dexie")), "dexie.min.js"), "utf8") });
      const native = url.startsWith("https://generativelanguage.googleapis.com/"), primary = native ? request.headers()["x-goog-api-key"] === "fake-native-primary" : url.startsWith("https://gr-primary.invalid/");
      if (!native && !primary && !url.startsWith("https://gr-auxiliary.invalid/")) return route.abort();
      const body = request.postDataJSON(), prompt = JSON.stringify(body), novel = prompt.includes("写作任务");
      const call = { primary, native, novel, url, body, prompt }; calls.push(call);
      if (prompt.includes('# 小说旧章记忆整理')) {
        assert.equal(primary, false, 'summary preparation must use only the auxiliary API');
        if (memoryMode === 'hold') { held.push({ route, native }); return; }
        const memoryPrompt = body.messages?.[0]?.content || body.contents?.[0]?.parts?.[0]?.text || body.system_instruction?.parts?.[0]?.text || body.systemInstruction?.parts?.[0]?.text;
        const parts = JSON.parse(memoryPrompt.split('输入正文：\n')[1]);
        const content = JSON.stringify({ summaries: memoryMode === 'invalid' ? [] : parts.map(part => ({ id: part.id, summary: 'SAVED_OLD_FACTS：陈安和林澈已经约好周六上午归还旧书，尚未履行。两人已相识；林澈仍不知道书店的秘密。' })) });
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(native ? { candidates: [{ content: { parts: [{ text: content }] }, finishReason: 'STOP' }] } : { choices: [{ message: { content }, finish_reason: 'stop' }] }) });
      }
      if (novel) {
        for (const key of ["max_tokens", "max_completion_tokens", "max_output_tokens", "stop"]) assert.equal(body[key], undefined, "novel requests must not add an output cap or stop sequence");
        assert.equal(body.generationConfig?.maxOutputTokens, undefined); assert.equal(body.generationConfig?.stopSequences, undefined);
      }
      if (native) { assert.ok(url.includes(primary ? "novel-native-model" : "novel-native-aux-model")); assert.equal(request.headers()["x-goog-api-key"], primary ? "fake-native-primary" : "fake-native-secondary"); assert.ok(!new URL(url).searchParams.has("key")); }
      else { assert.equal(body.model, primary ? "novel-primary-model" : "auxiliary-model"); assert.equal(request.headers().authorization, primary ? "Bearer fake-primary" : "Bearer fake-auxiliary"); }
      if (novel && failPrimary) return route.fulfill({ status: 503, body: "isolated novel provider failure" });
      if (novel && upstreamFailure) return route.fulfill({ contentType: "text/event-stream", body: 'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: "<novel_content>上游报错前已经收到的小说正文。" } }] }) + '\n\ndata: {"error":{"message":"An internal error has occurred.","type":"upstream_error","code":500}}data: [DONE]' });
      if (novel && holdPrimary) { held.push({ route, native }); return; }
      if (novel && responseFormat === "audit-empty-billed") {
        const usage = { prompt_tokens: 99194, completion_tokens: 245, completion_tokens_details: { reasoning_tokens: 0 }, output_tokens: 0 };
        call.wire = [
          { choices: [{ index: 0, delta: { role: "assistant", content: "" } }], usage },
          { choices: [{ index: 0, delta: { content: "" } }], usage },
          { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: null },
          { choices: [], usage }
        ].map(packet => "data: " + JSON.stringify(packet) + "\n\n").join("") + "data: [DONE]\n\n";
        return route.fulfill({ contentType: "text/event-stream", body: call.wire });
      }
      if (novel && shortSse) {
        call.raw = shortRaw;
        return route.fulfill({ contentType: "text/event-stream", body: [
          { choices: [{ index: 0, delta: { role: "assistant", content: "" } }] },
          { choices: [{ index: 0, delta: { content: shortRaw } }] },
          { choices: [{ index: 0, delta: {}, finish_reason: null }] },
          { choices: [], usage: { prompt_tokens: 58445, completion_tokens: 34 } }
        ].map(item => "data: " + JSON.stringify(item) + "\n\n").join("") + "data: [DONE]\n\n" });
      }
      if (novel && completionText) {
        call.raw = "<novel_content>" + completionText + "</novel_content><novel_summary>整理好整章的实际剧情。</novel_summary>";
        return route.fulfill({ contentType: "application/json", body: JSON.stringify({ choices: [{ message: { content: call.raw }, finish_reason: "stop" }] }) });
      }
      if (novel && responseFormat.startsWith('audit-')) {
        const expected = chapter(++serial); call.expected = expected;
        const prose = '<novel_content>' + expected.content + '</novel_content>';
        const packet = value => 'data: ' + JSON.stringify(value) + '\n\n';
        const delta = content => ({ choices: [{ index: 0, delta: { content } }] });
        let wire;
        if (responseFormat === 'audit-snapshot') wire = packet(delta(prose)) + packet({ choices: [{ index: 0, message: { content: '<novel_content>不同的短快照' }, finish_reason: 'stop' }] });
        if (responseFormat === 'audit-empty-delta') wire = packet(delta(prose.slice(0, 50))) + packet({ choices: [{ index: 0, delta: {}, message: { content: prose }, finish_reason: 'stop' }] });
        if (responseFormat === 'audit-eof') wire = 'data: {"choices":[{"index":0,"delta":{"content":' + JSON.stringify(prose).slice(0, -1);
        if (responseFormat === 'audit-separators') wire = [prose.slice(0, 50), prose.slice(50)].map(part => packet(delta(part)).replace(/\n\n$/, '\n')).join('');
        if (responseFormat !== 'audit-eof') wire += 'data: [DONE]\n\n';
        return route.fulfill({ contentType: 'text/event-stream', body: wire });
      }
      let raw;
      if (!novel) raw = JSON.stringify({ result: "auxiliary remains independent" });
      else if (invalidPrimary === "malformed") raw = '{"title":"结构无效，无可恢复的正文", "summary":';
      else if (invalidPrimary === "missing") raw = JSON.stringify({ title: "缺少正文", summary: "不应覆盖旧章" });
      else {
        const result = chapter(++serial); call.expected = result;
        if (responseFormat === "plain") raw = result.content;
        else if (responseFormat === "tags") raw = '<novel_title>' + result.title + '</novel_title>\n<novel_content>' + result.content + '</novel_content>\n<novel_summary>' + result.summary + '</novel_summary>';
        else if (responseFormat === "loose-json") raw = '{"title":' + JSON.stringify(result.title) + ',"content":"' + result.content + '","summary":' + JSON.stringify(result.summary) + '}';
        else if (responseFormat === "partial-tags") raw = '<novel_title>' + result.title + '</novel_title>\n<novel_content>' + result.content;
        else raw = JSON.stringify(result);
      }
      call.raw = raw;
      const response = native ? { candidates: [{ content: { parts: [{ text: raw }] }, finishReason: lengthReason ? "MAX_TOKENS" : "STOP" }] } : { choices: [{ message: { content: raw }, finish_reason: lengthReason ? "length" : "stop" }] };
      return route.fulfill({ contentType: "application/json", body: JSON.stringify(response) });
    });
    const ready = async () => { await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForFunction(() => window.ephoneAppReady); };
    const stories = () => page.evaluate(() => window.db.grStories.toArray());
    const openBook = async () => { await page.evaluate(() => window.openGreenRiverScreen()); await page.locator("#gr-book-list .gr-book-card").first().click(); await page.waitForSelector("#gr-reader-screen.active"); await page.evaluate(() => window.openChapterList()); await page.locator("#gr-chapter-list-content .gr-sidebar-item").last().click(); await page.waitForSelector("#gr-writing-controls:visible"); };
    const settle = () => page.waitForFunction(() => !document.getElementById("gr-generate-btn").disabled);
    const finish = async (before, expected, beforeDialogs) => {
      if (expected) await page.waitForFunction(async (before) => !document.getElementById("gr-generate-btn").disabled && JSON.stringify((await window.db.grStories.toArray())[0].chapters) !== before, before);
      else { const deadline = Date.now() + 10000; while (dialogs.length === beforeDialogs && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20)); assert.ok(dialogs.length > beforeDialogs, "failed generation must explain failure"); }
      await settle();
    };
    const generate = async (direction) => {
      const before = JSON.stringify((await stories())[0].chapters), n = dialogs.length;
      await page.locator("#gr-direction-input").fill(direction); await page.locator("#gr-generate-btn").click();
      await finish(before, true, n);
      const next = page.locator("#gr-next-chapter-btn");
      if (await next.textContent() === "下一章") await next.click();
      await page.waitForSelector("#gr-writing-controls:visible");
    };
    const reroll = async (expected = true) => { const before = JSON.stringify((await stories())[0].chapters), n = dialogs.length; await page.locator("#gr-reroll-btn").click(); await page.locator("#gr-rewrite-modal.visible #gr-rewrite-direct").click(); await finish(before, expected, n); };
    const config = async (patch) => { await page.evaluate(async (patch) => window.db.apiConfig.update("main", patch), patch); await ready(); await openBook(); };
    const chooseApi = async (value) => {
      const before = calls.length;
      await page.locator('#gr-reader-screen [title="设定"]').click(); await page.waitForSelector("#gr-settings-modal.visible");
      await page.locator("#gr-generation-api").selectOption(value); await page.locator("#gr-save-story-btn").click(); await page.waitForSelector("#gr-reader-screen.active");
      assert.equal((await stories())[0].settings.generationApi, value); assert.equal(calls.length, before, "choosing an API must not send a generation request");
    };
    await page.goto(origin, { waitUntil: "domcontentloaded" }); await page.waitForFunction(() => window.ephoneAppReady); await page.locator("#update-notice-dismiss-btn").click();
    await page.evaluate(async () => {
      const config = await window.db.apiConfig.get("main") || { id: "main" };
      await window.db.apiConfig.put({ ...config, proxyUrl: "https://gr-primary.invalid/v1", apiKey: "fake-primary", model: "novel-primary-model", secondaryProxyUrl: "https://gr-auxiliary.invalid/v1", secondaryApiKey: "fake-auxiliary", secondaryModel: "auxiliary-model" });
      const avatar = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="lightblue"/></svg>');
      const base = { avatar, history: [], settings: { aiAvatar: avatar, myNickname: "原用户", myPersona: "OLD_DEFAULT_USER", maxMemory: 20 }, longTermMemory: [] };
      await window.db.chats.put({ ...base, id: "gr-mentor", name: "林清洲", originalName: "林清洲", settings: { ...base.settings, aiPersona: "NEW_MENTOR_PROFILE：成年教师，喜欢旧书，不擅长烹饪，沉静认真。" } });
      await window.db.chats.put({ ...base, id: "gr-player", name: "林澈", originalName: "林澈", settings: { ...base.settings, aiPersona: "NEW_PLAYER_PROFILE：成年研究助理，开朗好奇，家境普通，有独立生活。" } });
      await window.db.chats.put({ ...base, id: "gr-outsider", name: "无关角色", originalName: "无关角色", settings: { ...base.settings, aiPersona: "OUTSIDER_NOT_SELECTED" } });
      await window.db.npcs.put({ id: 501, name: "陈安", persona: "FULL_NPC_PROFILE：成年书店店长，耐心细致，有自己的工作与朋友。", avatar });
      await window.db.chats.put({ ...base, id: "gr-group", name: "旧书群", isGroup: true, isSpectatorGroup: true,
        members: [{ id: "gr-mentor", originalName: "林清洲", groupNickname: "老师", persona: "OLD_MENTOR_SNAPSHOT", ephonePersonaOverride: false, avatar },
          { id: "gr-player", originalName: "林澈", groupNickname: "小林", persona: "OLD_PLAYER_SNAPSHOT", ephonePersonaOverride: false, avatar },
          { id: "npc_501", originalName: "陈安", isNpc: true, persona: "OLD_NPC_SNAPSHOT", ephonePersonaOverride: false, avatar }],
        settings: { ...base.settings, aiPersona: "PLACEHOLDER_GROUP_ONLY", linkedMemoryChatIds: [], linkedWorldBookIds: [] },
        history: [{ role: "assistant", type: "text", senderName: "林澈", timestamp: 100, vts: new Date(2026, 2, 5, 10).getTime(), content: "他拿起手机核对藏书目录。" + "这段真正的聊天内容必须完整保留。".repeat(12) + "FULL_HISTORY_TAIL" }],
        longTermMemory: [{ content: "SELECTED_GROUP_MEMORY：三人约好了周末在旧书店整理书架。", timestamp: 99 }] });
      await window.db.spaceProfiles.put({ id: "player", key: "chat:gr-player", name: "林澈" });
      await window.db.characterRelations.put({ id: JSON.stringify(["chat:gr-mentor", "chat:gr-player"].sort()), a: "chat:gr-mentor", b: "chat:gr-player", aToB: "师弟", bToA: "师兄", detail: "RELATION_ONLY_DIRECTORY：这是同门师兄弟，双方没有父子关系。", source: "manual", revision: 1 });
      await window.db.personaPresets.put({ id: 7, name: "明确指定的身份", persona: "EXPLICIT_USER_PRESET_COMPLETE：成年修复师，独立生活的身份设定。" });
      await window.db.presets.bulkPut([
        { id: 701, name: "写作要求 <测试>", content: [{ content: "SELECTED_WRITING_PRESET：使用自然对话。", enabled: true }, { content: "DISABLED_WRITING_PRESET", enabled: false }] },
        { id: 702, name: "未选用预设", content: [{ content: "UNSELECTED_WRITING_PRESET" }] }
      ]);
      await window.db.worldBooks.put({ id: 9, name: "旧书店设定", content: [{ comment: "营业时间", content: "EXPLICIT_WORLD_BOOK_COMPLETE：旧书店周六上午十点营业。", enabled: true }, { content: "DISABLED_WORLD_BOOK_ENTRY", enabled: false }] });
      await window.db.worldBooks.put({ id: 10, name: "新世界书", content: [{ comment: "站台", content: "LIVE_WORLD_BOOK：小镇新增一座车站。", enabled: true }] });
    });
    await ready(); await page.evaluate(() => window.openGreenRiverScreen());
    await page.locator('#green-river-screen [title="新建作品"]').click(); await page.waitForSelector("#gr-settings-modal.visible");
    assert.equal(await page.locator('#gr-writing-preset').inputValue(), "default", "new books follow the Green River default");
    assert.equal(await page.locator("#gr-generation-api").inputValue(), "primary", "new and legacy works default to the previously selected primary API");
    await page.locator("#gr-story-title").fill("旧书店的一天"); await page.locator('#gr-char-list input[value="gr-group"]').check(); await page.locator("#gr-macro-world-view").fill("现代日常故事，人物保持真实关系。");
    await page.locator('#gr-preset-list details').first().locator('summary').click();
    assert.match(await page.locator('#gr-preset-list details').first().textContent(), /SELECTED_WRITING_PRESET/);
    await page.locator("#gr-save-story-btn").click(); await page.waitForSelector("#gr-reader-screen.active"); assert.equal(calls.length, 0, "creating and reviewing story settings does not call a provider");
    await generate("三人在旧书店重逢。"); assert.equal(calls.length, 1); assert.equal(calls.at(-1).primary, true);
    assert.equal((await stories())[0].chapters[0].content, chapter(1).content);
    assert.equal((await stories())[0].lastGeneration.http.transport, "browser xhr", "public direct novel requests use progress-preserving HTTP reception");
    assert.ok((await page.locator("#gr-reader-content .gr-chapter-text").textContent()).startsWith(chapter(1).content.split("数学符号")[0]), "novel prose including literal angle brackets remains complete on screen");
    assert.equal(await page.locator("#gr-reader-content .gr-chapter-text .katex").count(), 2, "saved formulas are typeset from their original source");
    assert.equal(await page.locator("#gr-reader-content textarea").first().inputValue(), chapter(1).summary, "summary text cannot close its textarea or inject markup");
    assert.equal(await page.locator("#gr-reader-content img").count(), 0); assert.equal(await page.evaluate(() => !!window.__greenRiverInjected), false);
    const firstPrompt = calls.at(-1).prompt;
    assert.match(firstPrompt, /【类型｜标题或发件人｜内容｜可选的其他明细】/);
    assert.match(firstPrompt, /每种商品各占一条/);
    assert.match(firstPrompt, /我（姓名）：回复/);
    assert.match(firstPrompt, /【录取通知书｜学校名/);
    for (const kind of ["校园一卡通", "考试成绩单", "朋友圈", "快递包裹", "私人信件", "手机来电", "校园论坛", "角色日记"]) {
      assert.ok(firstPrompt.includes("【" + kind + "｜"), "the generation request explains " + kind);
    }
    assert.match(firstPrompt, /SELECTED_WRITING_PRESET：使用自然对话/);
    assert.doesNotMatch(firstPrompt, /DISABLED_WRITING_PRESET/);
    assert.doesNotMatch(firstPrompt, /UNSELECTED_WRITING_PRESET/, "new works only send one writing preset");
    assert.equal((await stories())[0].settings.writingPresetId, undefined);
    await page.evaluate(async () => {
      const main = await window.db.globalSettings.get('main');
      await window.db.globalSettings.put({ ...main, id: 'main', novelWritingPresetId: '702' });
    });
    await ready(); await openBook();
    await page.locator('#gr-reader-screen [title="设定"]').click();
    await page.waitForSelector('#gr-settings-modal.visible');
    assert.equal(await page.locator('#gr-writing-preset').inputValue(), "default");
    const preview = page.locator('#gr-preset-list');
    assert.match(await preview.textContent(), /UNSELECTED_WRITING_PRESET/, "reopening follows the changed global selection");
    assert.doesNotMatch(await preview.textContent(), /使用自然对话/);
    await page.locator('#gr-writing-preset').selectOption('preset:701');
    assert.doesNotMatch(await preview.textContent(), /UNSELECTED_WRITING_PRESET|DISABLED_WRITING_PRESET/);
    assert.equal(await page.locator("#gr-story-cards").isChecked(), true);
    await page.locator("#gr-story-cards").uncheck();
    await page.locator('#gr-save-story-btn').click();
    await page.evaluate(async () => {
      await window.db.presets.update(701, { content: [{ content: 'UPDATED_WRITING_PRESET' + '完整预设内容。'.repeat(2000) + 'LONG_PRESET_TAIL' }] });
    });
    for (const marker of ["NEW_MENTOR_PROFILE", "NEW_PLAYER_PROFILE", "FULL_NPC_PROFILE", "RELATION_ONLY_DIRECTORY", "SELECTED_GROUP_MEMORY", "FULL_HISTORY_TAIL"]) assert.ok(firstPrompt.includes(marker), "novel must include " + marker);
    assert.doesNotMatch(firstPrompt, /OUTSIDER_NOT_SELECTED/);
    await generate("接着一起整理旧书。"); assert.equal(calls.length, 2); assert.equal(calls.at(-1).primary, true);
    assert.equal((await stories())[0].settings.storyCards, false);
    assert.match(calls.at(-1).prompt, /不插入小卡片/);
    assert.doesNotMatch(calls.at(-1).prompt, /【类型｜标题或发件人/);
    assert.match(calls.at(-1).prompt, /本场可能接得上的旧事/);
    assert.match(calls.at(-1).prompt, /正在等一块新隔板/);
    assert.match(calls.at(-1).prompt, /等交书后再问/);
    assert.match(calls.at(-1).prompt, /他只看见蓝色雨衣/);
    assert.match(calls.at(-1).prompt, /不逐句配心理解说/);
    assert.doesNotMatch(calls.at(-1).prompt, /拉杆送去维修了/);
    assert.match(calls.at(-1).prompt, /从上一章留下的实际状态继续/);
    assert.match(calls.at(-1).prompt, /至少留下一个具体变化/);
    assert.match(calls.at(-1).prompt, /已发生的变化、已写过的桥段、仍待兑现的线索、章末状态/);
    assert.match(calls.at(-1).prompt, /UPDATED_WRITING_PRESET/);
    assert.ok(calls.at(-1).body.messages[0].content.includes("UPDATED_WRITING_PRESET" + "完整预设内容。".repeat(2000) + "LONG_PRESET_TAIL"));
    assert.doesNotMatch(calls.at(-1).prompt, /UNSELECTED_WRITING_PRESET/);
    assert.doesNotMatch(calls.at(-1).prompt, /SELECTED_WRITING_PRESET/);
    assert.ok(calls.at(-1).prompt.includes("CHAPTER_END_1"), "continuation reads complete prior chapter, not just its summary");
    assert.match(calls.at(-1).prompt, /陈安：此前正文或摘要中已有姓名\/别称线索/, "a character mentioned in an older body is not lost when the summary omits their name");
    for (const rule of [/不得用‘第几章’/, /不得把一章当作一天/, /实际生成日期或电脑时间/, /无法确定具体间隔时/, /历史正文或旧摘要若已有这种出戏写法/]) assert.match(calls.at(-1).prompt, rule, "actual continuation request uses story time, not chapter numbers or generation timestamps");
    assert.doesNotMatch(calls.at(-1).prompt, /首次文字线索在第\d+章/);
    assert.match(calls.at(-1).prompt, /紧接本次续写之前的情节/);
    assert.match(calls.at(-1).prompt, /人设是人物理解事情、取舍和行动的背景/);
    assert.deepEqual((await stories())[0].chapters.map((c) => c.content), [chapter(1).content, chapter(2).content]);
    await reroll(); assert.equal(calls.length, 3); assert.equal(calls.at(-1).primary, true);
    assert.match(calls.at(-1).prompt, /UPDATED_WRITING_PRESET/);
    assert.ok(calls.at(-1).body.messages[0].content.includes("UPDATED_WRITING_PRESET" + "完整预设内容。".repeat(2000) + "LONG_PRESET_TAIL"));
    assert.doesNotMatch(calls.at(-1).prompt, /UNSELECTED_WRITING_PRESET/);
    assert.deepEqual((await stories())[0].chapters.map((c) => c.content), [chapter(1).content, chapter(3).content], "reroll replaces the last chapter once");
    assert.ok(calls.at(-1).prompt.includes("CHAPTER_END_1")); assert.doesNotMatch(calls.at(-1).prompt, /CHAPTER_END_2/, "reroll excludes the chapter being replaced");
    assert.doesNotMatch(calls.at(-1).prompt, /林澈：此前正文或摘要中已有/, "a discarded rewrite chapter cannot establish a character's prior appearance");
    assert.deepEqual(await page.locator("#gr-reader-content .gr-chapter-text annotation").allTextContents(), ["\\in", "\\notin"]);
    const beforeChoice = calls.length, beforeChoiceChapters = (await stories())[0].chapters;
    await page.locator("#gr-direction-input").fill("DO_NOT_USE_NEXT_CHAPTER_DRAFT");
    await page.locator("#gr-reroll-btn").click(); await page.waitForSelector("#gr-rewrite-modal.visible");
    assert.match(await page.locator("#gr-rewrite-description").inputValue(), /接着一起整理旧书/);
    assert.equal(await page.locator("#gr-rewrite-described").isDisabled(), false);
    await page.locator("#gr-rewrite-description").fill("暂存的重写方向");
    await page.locator("#gr-rewrite-cancel").click();
    await page.locator("#gr-reroll-btn").click();
    assert.equal(await page.locator("#gr-rewrite-description").inputValue(), "暂存的重写方向");
    await page.locator("#gr-rewrite-cancel").click(); assert.equal(calls.length, beforeChoice);
    assert.deepEqual((await stories())[0].chapters, beforeChoiceChapters);
    await reroll(); assert.equal(calls.length, beforeChoice + 1);
    assert.doesNotMatch(calls.at(-1).prompt, /DO_NOT_USE_NEXT_CHAPTER_DRAFT/);
    assert.match(calls.at(-1).prompt, /接着一起整理旧书/);
    assert.equal(await page.locator("#gr-direction-input").inputValue(), "DO_NOT_USE_NEXT_CHAPTER_DRAFT");
    const beforeDescribed = JSON.stringify((await stories())[0].chapters), describedCalls = calls.length;
    await page.locator("#gr-reroll-btn").click(); await page.locator("#gr-rewrite-description").fill("让店长先解释旧书来历，保留原来人物关系。DESCRIBED_REWRITE");
    await page.locator("#gr-rewrite-described").click(); await finish(beforeDescribed, true, dialogs.length);
    assert.equal(calls.length, describedCalls + 1); assert.match(calls.at(-1).prompt, /DESCRIBED_REWRITE/);
    assert.doesNotMatch(calls.at(-1).prompt, /DO_NOT_USE_NEXT_CHAPTER_DRAFT/);
    assert.equal((await stories())[0].chapters.length, beforeChoiceChapters.length);
    assert.match((await stories())[0].chapters.at(-1).generationDirection, /DESCRIBED_REWRITE/);
    assert.equal((await stories())[0].settings.writingPresetId, '701');
    await page.evaluate(async () => {
      const book = (await window.db.grStories.toArray())[0];
      delete book.settings.writingPresetId;
      book.settings.presetIds = ['removed', '701', '702'];
      await window.db.grStories.update(book.id, { settings: book.settings });
    });
    await page.locator('#gr-reader-screen [title="设定"]').click(); await page.waitForSelector("#gr-settings-modal.visible");
    assert.equal(await page.locator('#gr-writing-preset').inputValue(), 'preset:701', 'old multiple selections keep one available preset');
    await page.locator('#gr-writing-preset').selectOption('default');
    await page.locator("#gr-user-persona-select").selectOption("7"); await page.locator('#gr-worldbook-list input[value="9"]').check(); await page.locator("#gr-save-story-btn").click(); await page.waitForSelector("#gr-reader-screen.active");
    const beforeMissingAux = calls.length; await config({ secondaryApiKey: "", secondaryModel: "" }); await generate("这一章没有副API也能创作。");
    assert.equal(calls.length, beforeMissingAux + 1); assert.equal(calls.at(-1).primary, true);
    assert.match(calls.at(-1).prompt, /EXPLICIT_USER_PRESET_COMPLETE/); assert.match(calls.at(-1).prompt, /EXPLICIT_WORLD_BOOK_COMPLETE/); assert.doesNotMatch(calls.at(-1).prompt, /DISABLED_WORLD_BOOK_ENTRY/);
    assert.match(calls.at(-1).prompt, /UNSELECTED_WRITING_PRESET/);
    assert.doesNotMatch(calls.at(-1).prompt, /UPDATED_WRITING_PRESET/);
    const followingSettings = (await stories())[0].settings;
    assert.equal(followingSettings.writingPresetId, undefined);
    assert.equal(followingSettings.presetIds, undefined);
    const preserved = (await stories())[0].chapters;
    await page.evaluate(() => window.db.globalSettings.update('main', { novelWritingPresetId: null }));
    failPrimary = true; await reroll(false); failPrimary = false; assert.deepEqual((await stories())[0].chapters, preserved, "failed reroll preserves existing complete chapters");
    assert.doesNotMatch(calls.at(-1).prompt, /UPDATED_WRITING_PRESET|UNSELECTED_WRITING_PRESET/, "a following book immediately honors a disabled default");
    await page.evaluate(() => window.db.globalSettings.update('main', { novelWritingPresetId: '702' }));
    assert.equal((await stories())[0].lastGeneration.http.status, 503);
    assert.equal((await stories())[0].lastGeneration.raw, "", "a failed new HTTP response cannot keep displaying the prior generation's paid result as its own diagnostics");
    for (const invalid of ["malformed", "missing"]) {
      invalidPrimary = invalid; const beforeInvalid = calls.length; await reroll(false); invalidPrimary = "";
      assert.equal(calls.length, beforeInvalid + 1, "invalid output uses one main request without automatic retry"); assert.equal(calls.at(-1).primary, true);
      assert.deepEqual((await stories())[0].chapters, preserved, "malformed or missing novel body cannot replace the old chapter");
      const savedReturn = (await stories())[0].lastGeneration;
      assert.equal(savedReturn.status, "error"); assert.equal(savedReturn.raw, calls.at(-1).raw, "an unsuccessful parse retains the complete paid provider output locally");
      if (invalid === "malformed") await page.screenshot({ path: path.join(require("node:os").tmpdir(), "ephone-green-river-return-mobile.png") });
      const beforeView = calls.length; await page.locator("#gr-last-response-btn").click(); await page.waitForSelector("#gr-last-response-modal.visible");
      assert.equal(await page.locator("#gr-last-response-content").inputValue(), calls.at(-1).raw);
      await page.locator("#gr-last-response-close").click(); assert.equal(calls.length, beforeView, "reviewing the saved output makes no API request");
    }
    responseFormat = "audit-empty-billed";
    const beforeEmpty = calls.length;
    await reroll(false);
    responseFormat = "json";
    assert.equal(calls.length, beforeEmpty + 1, "empty body with reported usage must not send another paid request");
    const emptyStory = (await stories())[0], emptyReturn = emptyStory.lastGeneration;
    assert.deepEqual(emptyStory.chapters, preserved);
    assert.equal(emptyReturn.raw, "");
    assert.equal(emptyReturn.bodyCharacters, 0);
    assert.equal(emptyReturn.usage.outputTokens, 245);
    assert.equal(emptyReturn.wireEvidence.tail, calls.at(-1).wire);
    assert.match(dialogs.at(-1), /未收到正文（0 字）。接口报告 245 个输出 token/);
    assert.match(await page.locator('#gr-generation-note').textContent(), /本次未生成章节.*未收到正文/);
    assert.deepEqual(JSON.parse(emptyReturn.request.body), calls.at(-1).body, "audit captures the actual final payload without changing it");
    assert.ok(!emptyReturn.request.body.includes('fake-primary'), "connection keys are not part of the request snapshot");
    await ready(); await openBook();
    assert.match(await page.locator('#gr-generation-note').textContent(), /本次未生成章节.*245/);
    await page.locator('#gr-last-response-btn').click();
    await page.locator('#gr-request-details summary').click();
    assert.deepEqual(JSON.parse(await page.locator('#gr-request-content').inputValue()), calls.at(-1).body);
    await page.locator('#gr-last-response-close').click();
    assert.equal(calls.length, beforeEmpty + 1, "reopening the failure and its request is local, with no paid retry");
    await config({ apiKey: "" }); const beforeMissingMain = calls.length; await reroll(false);
    assert.equal(calls.length, beforeMissingMain, "missing primary credentials do not spend on auxiliary API"); assert.deepEqual((await stories())[0].chapters, preserved, "missing main configuration must not remove the last chapter");
    assert.ok(dialogs.some((s) => s.includes("主 API")));
    await config({ apiKey: "fake-primary" });
    await page.evaluate(async () => { const story = (await window.db.grStories.toArray())[0]; await window.db.grStories.update(story.id, { settings: { ...story.settings, referenceSpaceDatabase: "another-persona-space" } }); });
    const beforeForeignSpace = calls.length; await reroll(false); assert.equal(calls.length, beforeForeignSpace, "foreign-space references must stop before any request"); assert.deepEqual((await stories())[0].chapters, preserved); assert.match(dialogs.at(-1), /另一个空间/);
    await page.evaluate(async () => { const story = (await window.db.grStories.toArray())[0]; await window.db.grStories.update(story.id, { settings: { ...story.settings, referenceSpaceDatabase: window.db.spaceProfiles.db.name } }); });
    for (const format of ["tags", "loose-json", "plain", "partial-tags"]) {
      responseFormat = format; const beforeRecovery = calls.length; await generate("检查完整正文格式兼容：" + format);
      assert.equal(calls.length, beforeRecovery + 1, "format recovery is entirely local and must not call a second API");
      const latest = (await stories())[0], expected = calls.at(-1).expected;
      assert.equal(latest.chapters.at(-1).content, expected.content, "recover all prose from " + format);
      assert.equal(latest.lastGeneration.raw, calls.at(-1).raw, "retain the exact provider return for " + format);
      assert.equal(latest.lastGeneration.status, "saved");
      if (format === "partial-tags") assert.equal(latest.lastGeneration.partial, true, "a missing closing tag is marked partial rather than pretending the chapter completed");
    }
    responseFormat = "json";
    for (const mode of ['snapshot', 'empty-delta', 'eof', 'separators']) {
      responseFormat = 'audit-' + mode;
      const before = calls.length;
      await generate('同一页面连续测试接收兼容：' + mode);
      const saved = (await stories())[0];
      assert.equal(calls.length, before + 1);
      assert.equal(saved.chapters.at(-1).content, calls.at(-1).expected.content, 'do not discard paid content: ' + mode);
      assert.ok(saved.lastGeneration.wireEvidence.tail.startsWith('data: '));
      if (mode === 'snapshot') assert.equal(saved.lastGeneration.stats.ignoredShortSnapshots, 1);
    }
    responseFormat = 'json';
    // Tiny paid response + DONE + natural EOF is a fragment, not a finished
    // novel. Explicit completion appends to the same chapter in one request.
    shortSse = true;
    const beforeShort = calls.length;
    await generate("从书店门口开始。"); shortSse = false;
    let shortStory = (await stories())[0]; const partialCount = shortStory.chapters.length;
    assert.equal(calls.length, beforeShort + 1); assert.equal(shortStory.chapters.at(-1).content, "他拿出了一本刚刚");
    assert.equal(shortStory.lastGeneration.usage.outputTokens, 34); assert.equal(shortStory.lastGeneration.assessment.partial, true);
    assert.equal(shortStory.lastGeneration.stats.httpEOF, true); assert.equal(shortStory.lastGeneration.stats.readerCancelled, false);
    assert.match(await page.locator("#gr-generation-note").textContent(), /正文结构未闭合/);
    await page.locator("#gr-last-response-btn").click(); await page.waitForSelector("#gr-last-response-modal.visible");
    assert.match(await page.locator("#gr-last-response-info").textContent(), /仅表示接口结束传输，不代表正文完整/);
    assert.match(await page.locator("#gr-last-response-info").textContent(), /接口未提供/);
    assert.equal(await page.locator("#gr-last-response-content").inputValue(), shortRaw);
    const beforeWire = calls.length;
    await page.locator('#gr-wire-details summary').click();
    const wire = await page.locator('#gr-wire-content').inputValue();
    assert.match(wire, /data: \{"choices"/); assert.match(wire, /"completion_tokens":34/); assert.match(wire, /data: \[DONE\]/);
    assert.equal(wire, shortStory.lastGeneration.wireEvidence.tail);
    assert.doesNotMatch(wire, /fake-primary|Authorization|NEW_MENTOR_PROFILE/);
    assert.equal(calls.length, beforeWire, 'opening original packets must not spend on another request');
    await page.locator('#gr-wire-content').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(require('node:os').tmpdir(), 'ephone-novel-wire-mobile.png') });
    await page.locator("#gr-last-response-close").click();
    await page.screenshot({ path: path.join(require("node:os").tmpdir(), "ephone-novel-incomplete-mobile.png") });
    await ready(); await openBook();
    completionText = "买来的旧书。随后，两人一起归还了借书。";
    const beforeCompletion = calls.length, beforeCompleteState = JSON.stringify(shortStory.chapters);
    await page.locator("#gr-complete-chapter-btn").evaluate(button => { button.click(); button.click(); });
    await finish(beforeCompleteState, true, dialogs.length);
    shortStory = (await stories())[0];
    assert.equal(calls.length, beforeCompletion + 1); assert.equal(shortStory.chapters.length, partialCount);
    assert.equal(shortStory.chapters.at(-1).content, "他拿出了一本刚刚" + completionText);
    assert.equal(shortStory.lastGeneration.raw, calls.at(-1).raw, "diagnostics keep only the exact newly received text, not a fabricated merged return");
    assert.equal(shortStory.lastGeneration.completingChapter, true);
    assert.equal(shortStory.chapters.at(-1).generationPartial, undefined);
    assert.match(calls.at(-1).prompt, /补完当前未完成章节（不是新的一章）/);
    assert.match(calls.at(-1).prompt, /UNSELECTED_WRITING_PRESET/);
    assert.doesNotMatch(calls.at(-1).prompt, /UPDATED_WRITING_PRESET/);
    assert.match(calls.at(-1).prompt, /他拿出了一本刚刚/);
    assert.equal(await page.locator("#gr-complete-chapter-btn").isVisible(), false);
    completionText = "";
    // A partial rewrite replaces the chapter and archives the original.
    shortSse = true; const originalComplete = shortStory.chapters;
    await page.locator("#gr-reroll-btn").click(); await page.locator("#gr-rewrite-direct").click();
    await finish(JSON.stringify(originalComplete), true, dialogs.length);
    shortSse = false;
    const replaced = (await stories())[0];
    assert.equal(replaced.lastGeneration.status, "saved");
    assert.deepEqual(replaced.chapters.slice(0, -1), originalComplete.slice(0, -1));
    assert.equal(replaced.chapters.length, originalComplete.length);
    assert.equal(replaced.chapters.at(-1).content, "他拿出了一本刚刚");
    assert.equal(replaced.chapters.at(-1).generationPartial, true);
    assert.ok(Object.values(replaced.chapterVersions).flat().some(version => version.content === originalComplete.at(-1).content));
    assert.match(await page.locator("#gr-generation-note").textContent(), /本章已替换/);
    failPrimary = true; const beforeFailedComplete = dialogs.length;
    await page.locator("#gr-complete-chapter-btn").click();
    await finish(JSON.stringify(replaced.chapters), false, beforeFailedComplete); failPrimary = false;
    assert.deepEqual((await stories())[0].chapters, replaced.chapters);
    await ready(); await openBook();
    assert.equal(await page.locator("#gr-complete-chapter-btn").textContent(), "补完未完章节");
    completionText = "找到的手写目录。";
    const beforeDraftCompletion = calls.length;
    await page.locator("#gr-complete-chapter-btn").click(); await finish(JSON.stringify(replaced.chapters), true, dialogs.length);
    assert.equal(calls.length, beforeDraftCompletion + 1);
    assert.equal((await stories())[0].chapters.length, partialCount);
    assert.equal((await stories())[0].chapters.at(-1).content, "他拿出了一本刚刚" + completionText);
    completionText = "";
    await chooseApi("secondary"); await ready(); await openBook();
    await page.locator('#gr-reader-screen [title="设定"]').click(); await page.waitForSelector("#gr-settings-modal.visible");
    assert.equal(await page.locator("#gr-generation-api").inputValue(), "secondary", "the per-work selection survives reload and reopening settings");
    await page.locator("#gr-cancel-settings-btn").click();
    await config({ apiKey: "", secondaryApiKey: "fake-auxiliary", secondaryModel: "auxiliary-model" });
    const beforeSecondary = calls.length; await generate("这个作品明确使用副API写正文。");
    assert.equal(calls.length, beforeSecondary + 1); assert.equal(calls.at(-1).primary, false); assert.equal(calls.at(-1).novel, true);
    assert.equal((await stories())[0].lastGeneration.api, "secondary");
    const secondaryPreserved = (await stories())[0].chapters;
    await config({ apiKey: "fake-primary", secondaryApiKey: "" });
    const beforeMissingSecondary = calls.length; await reroll(false);
    assert.equal(calls.length, beforeMissingSecondary, "a missing selected auxiliary API must not fall back to an available primary API");
    assert.deepEqual((await stories())[0].chapters, secondaryPreserved); assert.match(dialogs.at(-1), /副 API/);
    await config({ secondaryProxyUrl: "https://generativelanguage.googleapis.com/v1beta/models", secondaryApiKey: "fake-native-secondary", secondaryModel: "novel-native-aux-model" });
    const beforeNativeSecondary = calls.length; await generate("原生Gemini副API写作。");
    assert.equal(calls.length, beforeNativeSecondary + 1); assert.equal(calls.at(-1).native, true); assert.equal(calls.at(-1).primary, false);
    await chooseApi("primary");
    await config({ proxyUrl: "https://generativelanguage.googleapis.com/v1beta/models", apiKey: "fake-native-primary", model: "novel-native-model", secondaryProxyUrl: "https://gr-auxiliary.invalid/v1", secondaryApiKey: "fake-auxiliary", secondaryModel: "auxiliary-model" });
    lengthReason = true; const beforeNative = calls.length; await generate("原生Gemini继续这个故事。"); lengthReason = false;
    assert.equal(calls.length, beforeNative + 1); assert.equal(calls.at(-1).native, true); assert.equal(calls.at(-1).primary, true);
    const nativeAudit = (await stories())[0].lastGeneration.request.body;
    assert.deepEqual(JSON.parse(nativeAudit), calls.at(-1).body, "native Gemini request snapshot also matches the sent payload");
    assert.ok(!nativeAudit.includes('fake-native-primary'));
    assert.equal((await stories())[0].chapters.at(-1).content, chapter(serial).content, "a provider length flag alone cannot discard valid complete returned content");
    const beforeAuxiliary = calls.length; assert.match(await page.evaluate(() => window.EPhoneMarketAdapter.generate("OTHER_AUXILIARY_TASK")), /auxiliary remains independent/);
    assert.equal(calls.length, beforeAuxiliary + 1); assert.equal(calls.at(-1).primary, false); assert.equal(calls.at(-1).body.model, "auxiliary-model");
    // A second tap while a request is pending cannot spend twice; navigating to
    // another work cannot redirect the first work's result into that new work.
    await page.locator('#gr-reader-screen [title="设定"]').click();
    await page.waitForSelector('#gr-settings-modal.visible');
    assert.equal(await page.locator('#gr-writing-preset').inputValue(), 'default');
    await page.locator('#gr-writing-preset').selectOption('none');
    await page.locator('#gr-save-story-btn').click();
    await page.waitForSelector('#gr-settings-modal.visible', { state: 'hidden' });
    assert.equal((await stories())[0].settings.writingPresetId, null);
    holdPrimary = true; const beforeHeld = calls.length, source = (await stories())[0], sourceCount = source.chapters.length;
    await page.locator("#gr-direction-input").fill("继续原来的旧书店故事。"); await page.locator("#gr-generate-btn").evaluate((button) => { button.click(); button.click(); });
    const deadline = Date.now() + 10000; while (!held.length && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(held.length, 1); assert.equal(calls.length, beforeHeld + 1);
    assert.doesNotMatch(calls.at(-1).prompt, /UPDATED_WRITING_PRESET|UNSELECTED_WRITING_PRESET/);
    const worldDuringReply = "LIVE_WORLD_VIEW：旧书店以后对面就是新站台。";
    assert.doesNotMatch(calls.at(-1).prompt, /LIVE_WORLD_VIEW|LIVE_WORLD_BOOK/);
    await page.locator('#gr-reader-screen [title="设定"]').click();
    await page.waitForSelector('#gr-settings-modal.visible');
    assert.equal(await page.locator("#gr-save-story-btn").textContent(), "保存世界观");
    assert.equal(await page.locator("#gr-generation-api").isVisible(), false);
    await page.locator("#gr-macro-world-view").fill(worldDuringReply);
    await page.locator('#gr-worldbook-list input[value="10"]').check();
    await page.locator("#gr-save-story-btn").click();
    await page.waitForSelector('#gr-settings-modal.visible', { state: 'hidden' });
    const savedWorld = (await stories())[0].settings;
    assert.deepEqual(savedWorld, { ...source.settings, macroWorldView: worldDuringReply, bookIds: [...source.settings.bookIds.map(String), "10"] });
    assert.equal(calls.length, beforeHeld + 1);
    assert.equal(await page.locator("#gr-stop-generation-btn").isVisible(), true);
    const otherId = await page.evaluate(async () => { const story = structuredClone((await window.db.grStories.toArray())[0]); delete story.id; return window.db.grStories.add({ ...story, settings: {...story.settings, writingPresetId: '701'}, title: "导航测试另一作品", chapters: [], lastUpdated: Date.now() + 1 }); });
    await page.evaluate(() => window.openGreenRiverScreen()); await page.locator("#gr-book-list .gr-book-card").filter({ hasText: "导航测试另一作品" }).click(); await page.waitForSelector("#gr-reader-screen.active");
    assert.equal(await page.locator("#gr-book-name-display").textContent(), "导航测试另一作品");
    holdPrimary = false;
    for (const { route, native } of held.splice(0)) { const raw = JSON.stringify(chapter(++serial)); await route.fulfill({ contentType: "application/json", body: JSON.stringify(native ? { candidates: [{ content: { parts: [{ text: raw }] }, finishReason: "STOP" }] } : { choices: [{ message: { content: raw }, finish_reason: "stop" }] }) }); }
    await page.waitForFunction(async ({ id, count }) => (await window.db.grStories.get(id)).chapters.length === count, { id: source.id, count: sourceCount + 1 });
    await settle();
    const finishedSource = await page.evaluate(id => window.db.grStories.get(id), source.id);
    assert.equal(finishedSource.chapters.at(-1).content, chapter(serial).content);
    assert.equal(finishedSource.lastGeneration.status, "saved");
    assert.deepEqual(finishedSource.settings, savedWorld);
    assert.equal((await page.evaluate((id) => window.db.grStories.get(id), otherId)).chapters.length, 0); assert.equal(calls.length, beforeHeld + 1);
    assert.equal(await page.locator("#gr-book-name-display").textContent(), "导航测试另一作品", "background completion does not switch the visible work");
    holdPrimary = true; const beforeStop = calls.length;
    await page.locator("#gr-direction-input").fill("等待时可以由用户停止，不付费重试。"); await page.locator("#gr-generate-btn").click();
    const stopDeadline = Date.now() + 10000; while (!held.length && Date.now() < stopDeadline) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(held.length, 1); assert.equal(calls.length, beforeStop + 1);
    assert.match(calls.at(-1).prompt, /UPDATED_WRITING_PRESET/);
    assert.doesNotMatch(calls.at(-1).prompt, /UNSELECTED_WRITING_PRESET/);
    assert.match(calls.at(-1).prompt, /LIVE_WORLD_VIEW/);
    assert.match(calls.at(-1).prompt, /LIVE_WORLD_BOOK/);
    assert.equal(await page.locator("#gr-stop-generation-btn").isVisible(), true, "a slow pending request exposes a stop action");
    assert.ok((await page.locator("#gr-generation-status-text").textContent()).trim());
    await page.locator("#gr-stop-generation-btn").click(); await settle();
    const stoppedBeforeHeaders = (await page.evaluate((id) => window.db.grStories.get(id), otherId)).chapters;
    assert.equal(stoppedBeforeHeaders.length, 1, "even stopping before response headers keeps a chapter");
    assert.equal(stoppedBeforeHeaders[0].content, "");
    assert.equal(stoppedBeforeHeaders[0].generationPartial, true);
    assert.equal(calls.length, beforeStop + 1, "stopping does not retry or switch provider");
    for (const { route } of held.splice(0)) await route.abort().catch(() => {}); holdPrimary = false;
    upstreamFailure = true; const beforeUpstream = calls.length;
    await page.locator("#gr-complete-chapter-btn").click();
    let upstreamStory; const upstreamDeadline = Date.now() + 10000;
    while (Date.now() < upstreamDeadline) {
      upstreamStory = await page.evaluate(id => window.db.grStories.get(id), otherId);
      if (upstreamStory.lastGeneration?.providerError?.code === 500 && !await page.locator("#gr-generate-btn").isDisabled()) break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    if (!upstreamStory.chapters.at(-1)?.content) console.log({ failure: upstreamStory.lastGeneration?.error, paused: upstreamStory.lastGeneration?.paused, lastDialog: dialogs.at(-1), requests: calls.length - beforeUpstream });
    assert.equal(upstreamStory.chapters.at(-1).content, "上游报错前已经收到的小说正文。");
    assert.equal(upstreamStory.chapters.length, 1, "completing the empty chapter fills it in place");
    assert.equal(upstreamStory.lastGeneration.partial, true); assert.equal(upstreamStory.lastGeneration.stats.malformedEvents, 0);
    assert.equal(calls.length, beforeUpstream + 1, "an explicit upstream failure does not cause an automatic paid retry");
    await page.locator("#gr-last-response-btn").click();
    await page.locator("#gr-last-response-modal [data-gr-history-open], [data-gr-history-open]:visible").last().click();
    const logRow = page.locator("#gr-history-list li").first();
    await logRow.waitFor();
    assert.match(await logRow.textContent(), /补完.*接收中断/);
    assert.ok((await logRow.textContent()).includes("实收正文 " + [...upstreamStory.chapters.at(-1).content].length + " 字"));
    await page.locator("#gr-history-provider").selectOption({index:1});
    await page.locator("#gr-history-model").selectOption({index:1});
    await page.locator("#gr-history-modal button").click();
    await page.locator("#gr-last-response-close").click();
    assert.equal(calls.length, beforeUpstream + 1);
    assert.match(await page.locator("#gr-generation-note").textContent(), /上游服务报错.*500/);
    await page.locator("#gr-last-response-btn").click(); await page.waitForSelector("#gr-last-response-modal.visible");
    assert.match(await page.locator("#gr-last-response-content").inputValue(), /【接口返回的错误】/);
    assert.doesNotMatch(await page.locator("#gr-last-response-content").inputValue(), /【未能解析/);
    await page.locator("#gr-last-response-close").click();
    assert.deepEqual(errors, []);
    upstreamFailure = false;
    await config({ proxyUrl: 'https://gr-primary.invalid/v1', apiKey: 'fake-primary', model: 'novel-primary-model', secondaryProxyUrl: 'https://gr-auxiliary.invalid/v1', secondaryApiKey: 'fake-auxiliary', secondaryModel: 'auxiliary-model' });
    await page.evaluate(async () => {
      const book = (await window.db.grStories.toArray())[0];
      await window.db.grStories.update(book.id, { lastUpdated: Date.now() + 1000000, chapters: [
        { title: '较早的约定', content: 'OLD_FULL_TEXT：陈安和林澈约好周六归还旧书。'.repeat(1600), summary: '' },
        { title: '已有的摘要', content: 'VALID_OLD_FULL'.repeat(500), summary: 'VALID_EXISTING_MEMORY' },
        { title: '紧接着的事', content: 'LATEST_FULL_TEXT'.repeat(200), summary: '' }
      ] });
    });
    await ready(); await openBook();
    const memoryChapters = (await stories())[0].chapters;
    const settings = async () => { await page.locator('#gr-reader-screen [title="设定"]').click(); await page.waitForSelector('#gr-settings-modal.visible'); };
    await settings();
    assert.match(await page.locator('#gr-memory-status').textContent(), /1 章.*2 次/);
    const beforeSummary = calls.length;
    await page.locator('#gr-memory-build').click();
    try { await page.waitForFunction(() => document.getElementById('gr-memory-build').disabled && document.getElementById('gr-memory-status').textContent.includes('无需额外请求')); }
    catch (error) { console.log({ memoryStatus: await page.locator('#gr-memory-status').textContent(), memoryRaw: await page.locator('#gr-memory-raw').inputValue(), pageErrors: errors, requests: calls.slice(beforeSummary).map(call => ({ primary: call.primary, native: call.native, prefix: call.prompt.slice(0, 50) })) }); throw error; }
    assert.equal(calls.length, beforeSummary + 2, 'bounded batches make exactly the disclosed auxiliary calls');
    const summarized = (await stories())[0];
    assert.deepEqual(summarized.chapters.map(c => c.content), memoryChapters.map(c => c.content));
    assert.match(summarized.chapters[0].summary, /SAVED_OLD_FACTS/);
    for (const call of calls.slice(beforeSummary)) assert.doesNotMatch(call.prompt, /LATEST_FULL_TEXT|VALID_OLD_FULL|NEW_MENTOR_PROFILE|UPDATED_WRITING_PRESET/);
    await page.locator('#gr-cancel-settings-btn').click();
    await generate('继续约定的故事');
    assert.equal(calls.length, beforeSummary + 3, 'normal novel generation still makes only one request');
    assert.match(calls.at(-1).prompt, /LATEST_FULL_TEXT/);
    assert.match(calls.at(-1).prompt, /SAVED_OLD_FACTS|VALID_EXISTING_MEMORY/);
    assert.doesNotMatch(calls.at(-1).prompt, /OLD_FULL_TEXT|VALID_OLD_FULL/);
    // Invalid auxiliary output preserves the full unsummarized chapter and is
    // visible for inspection, without falling back to the primary model.
    memoryMode = 'invalid'; await settings(); const beforeInvalidMemory = calls.length;
    await page.locator('#gr-memory-build').click();
    await page.waitForFunction(() => document.getElementById('gr-memory-status').textContent.includes('摘要数量不符'));
    assert.equal(calls.length, beforeInvalidMemory + 1);
    assert.equal((await stories())[0].chapters[2].summary, '');
    memoryMode = 'hold'; await page.locator('#gr-memory-build').click();
    await page.waitForFunction(() => document.getElementById('gr-memory-build').textContent === '停止整理');
    while (!held.length) await new Promise(resolve => setTimeout(resolve, 20));
    const beforeMemoryStop = calls.length;
    await page.locator('#gr-memory-build').click();
    await page.waitForFunction(() => document.getElementById('gr-memory-status').textContent.includes('已停止整理'));
    assert.equal(calls.length, beforeMemoryStop);
    for (const { route } of held.splice(0)) await route.abort().catch(() => {});
    assert.equal((await stories())[0].chapters[2].summary, '');
    await page.locator('#gr-cancel-settings-btn').click();
    await config({ secondaryApiKey: '' }); await settings(); const beforeNoAuxMemory = calls.length;
    await page.locator('#gr-memory-build').click();
    await page.waitForFunction(() => document.getElementById('gr-memory-status').textContent.includes('副 API 尚未配置完整'));
    assert.equal(calls.length, beforeNoAuxMemory, 'no auxiliary configuration means no paid request to any provider');
    await page.locator('#gr-cancel-settings-btn').click();
    await config({ secondaryProxyUrl: 'https://generativelanguage.googleapis.com/v1beta/models', secondaryApiKey: 'fake-native-secondary', secondaryModel: 'novel-native-aux-model' });
    memoryMode = 'ok'; await settings(); const beforeNativeMemory = calls.length;
    await page.locator('#gr-memory-build').click();
    await page.waitForFunction(() => document.getElementById('gr-memory-status').textContent.includes('无需额外请求'));
    assert.equal(calls.length, beforeNativeMemory + 1); assert.equal(calls.at(-1).native, true); assert.equal(calls.at(-1).primary, false);
    await page.locator('#gr-cancel-settings-btn').click();
    await ready(); await openBook(); await settings();
    assert.equal(await page.locator('#gr-memory-build').isDisabled(), true, 'saved summaries survive reload and do not need another paid request');
    assert.equal(calls.length, beforeNativeMemory + 1);
    await page.locator('#gr-memory-status').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(require('node:os').tmpdir(), 'ephone-novel-memory-mobile.png') });
    await page.locator('#gr-context-limit').fill('0');
    await page.locator('#gr-save-story-btn').click();
    await page.waitForSelector('#gr-settings-modal.visible', { state: 'hidden' });
    const beforeFreeWriting = (await stories())[0].chapters, beforeFreeWritingCalls = calls.length;
    await generate('');
    assert.equal(calls.length, beforeFreeWritingCalls + 1);
    assert.deepEqual((await stories())[0].chapters.slice(0, -1), beforeFreeWriting);
    assert.match(calls.at(-1).prompt, /近几章反复使用过的矛盾、互动和收场方式/);
    assert.ok(calls.at(-1).body.messages[0].content.includes(beforeFreeWriting.at(-1).content));
    assert.doesNotMatch(calls.at(-1).prompt, /FULL_HISTORY_TAIL/);
    const beforePlotNotebook = calls.length;
    await page.locator("#gr-notebook-open").click();
    await page.locator("#gr-notebook[open]").waitFor();
    await page.locator("#gr-notebook-summaries > summary").click();
    await page.locator("#gr-notebook-summary-list details summary").first().click();
    assert.ok((await page.locator("#gr-notebook-summary-list details[open] p").textContent()).trim());
    await page.locator("#gr-notebook-kind").selectOption("open");
    await page.locator("#gr-notebook-text").fill("NOTEBOOK_HOLD：暂缓描写旧书出售");
    await page.locator("#gr-notebook-save").click();
    const note = page.locator(".gr-notebook-entry").filter({ hasText: "NOTEBOOK_HOLD" });
    await note.getByRole("button", { name: "编辑" }).click();
    await page.locator("#gr-notebook-kind").selectOption("hold");
    await page.locator("#gr-notebook-save").click();
    await page.locator("#gr-notebook-notes section").filter({ has: page.getByRole("heading", { name: "暂缓", exact: true }) }).filter({ hasText: "NOTEBOOK_HOLD" }).waitFor();
    await page.locator("#gr-notebook-kind").selectOption("next");
    await page.locator("#gr-notebook-text").fill("NOTEBOOK_NEXT：林澈把借来的伞还给邻居");
    await page.locator("#gr-notebook-save").click();
    await page.locator(".gr-notebook-entry").filter({ hasText: "NOTEBOOK_NEXT" }).waitFor();
    await page.locator("#gr-notebook-close").click();
    await ready(); await openBook();
    await page.locator("#gr-notebook-open").click();
    await page.locator("#gr-notebook[open] .gr-notebook-entry").filter({ hasText: "NOTEBOOK_HOLD" }).waitFor();
    await page.locator("#gr-notebook").screenshot({ path: path.join(require("node:os").tmpdir(), "ephone-plot-notebook-mobile.png") });
    await page.locator(".gr-notebook-entry").filter({ hasText: "NOTEBOOK_NEXT" }).getByRole("button", { name: "删除" }).click();
    await page.locator(".gr-notebook-entry").filter({ hasText: "NOTEBOOK_NEXT" }).waitFor({ state: "detached" });
    await page.locator("#gr-notebook-close").click();
    await page.locator("#gr-direction-input").fill("保留我手写的方向。");
    for (let i = 0; i < 2; i++) {
      await page.locator("#gr-direction-cards > summary").click();
      await page.getByRole("button", { name: "换个人物视角" }).click();
    }
    const cardDirection = await page.locator("#gr-direction-input").inputValue();
    assert.match(cardDirection, /^保留我手写的方向。/);
    assert.equal(cardDirection.match(/换一位已有角色的视角/g)?.length, 1);
    assert.equal(calls.length, beforePlotNotebook, "reading/editing the notebook and choosing a card never sends API requests");
    await generate(cardDirection);
    const notebookRequest = calls.at(-1).body.messages[0].content;
    assert.equal(calls.length, beforePlotNotebook + 1);
    assert.match(notebookRequest, /暂缓：NOTEBOOK_HOLD/);
    assert.doesNotMatch(notebookRequest, /NOTEBOOK_NEXT/);
    assert.ok(notebookRequest.includes(cardDirection));
    assert.deepEqual(errors, []);
    console.log("PASS: Green River saved primary/auxiliary choices and compatible/native routing, complete character/relationship/history context, local JSON/tag/plaintext recovery and exact retained output, safe literal prose, failure preservation, no fallback or retries, pending stop/duplicate-tap/navigation isolation");
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
