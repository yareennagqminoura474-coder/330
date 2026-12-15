// All generation requests use an isolated mock provider.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), http = require("node:http");
const { chromium } = require("playwright-core"), core = require("./novel-chapters.js");
(async () => {
  const server = http.createServer((req, res) => {
    const file = path.resolve(__dirname, "." + (new URL(req.url, "http://localhost").pathname === "/" ? "/index.html" : new URL(req.url, "http://localhost").pathname));
    if (!file.startsWith(__dirname + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    res.setHeader("Content-Type", file.endsWith(".js") ? "application/javascript" : file.endsWith(".css") ? "text/css" : "text/html"); res.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
  const generated = '林澈停下来，回头说：“这回让我把话说完。”\n门外的脚步声慢了下来。', calls = [], errors = [], alerts = [];
  let pending, globalDeleteConfirmed = false;
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    page.on("pageerror", error => errors.push(error.message));
    page.on("dialog", dialog => {
      if (dialog.type() === "confirm" && !globalDeleteConfirmed) globalDeleteConfirmed = true;
      else alerts.push(dialog.message());
      return dialog.accept();
    });
    await page.route("**/*", route => {
      const url = route.request().url();
      if (url.startsWith(origin)) return route.continue();
      if (url.includes("unpkg.com/dexie")) return route.fulfill({ contentType: "application/javascript", body: fs.readFileSync(path.join(path.dirname(require.resolve("dexie")), "dexie.min.js"), "utf8") });
      if (url.startsWith("https://chapter-test.invalid/")) { calls.push(route.request().postDataJSON()); pending = route; return; }
      return route.abort();
    });
    const until = async (predicate, message) => { const deadline = Date.now() + 10000; while (Date.now() < deadline) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 20)); } throw new Error(message); };
    const ready = async () => { await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForFunction(() => window.ephoneAppReady); };
    await page.goto(origin, { waitUntil: "domcontentloaded" }); await page.waitForFunction(() => window.ephoneAppReady); await page.locator("#update-notice-dismiss-btn").click();
    const seed = [
      { title: "旧的一章", content: "ORIGINAL_FIRST_BODY。\n这是原来的第一章。\n她把门边的旧雨伞轻轻放下。", summary: "STALE_FIRST_SUMMARY", timestamp: 1 },
      { title: "要删的中间章", content: "DELETED_MIDDLE_BODY。\n她把门边的旧雨伞慢慢放下。", summary: "DELETED_MIDDLE_SUMMARY", timestamp: 2 },
      { title: "保留的末章", content: "RETAINED_TAIL_BODY。", summary: "RETAINED_TAIL_SUMMARY", timestamp: 3, generationDirection: "旧版用过的方向" }
    ];
    const id = await page.evaluate(async chapters => {
      const config = await window.db.apiConfig.get("main") || { id: "main" };
      await window.db.apiConfig.put({ ...config, proxyUrl: "https://chapter-test.invalid/v1", apiKey: "fake-test", model: "fake-novel-model" });
      await window.db.chats.put({ id: "chapter-role", name: "林澈", settings: { aiPersona: "成年教师，有独立生活。", myPersona: "成年同事。", myNickname: "我" }, history: [] });
      const authorId = await window.db.grAuthors.add({ name: "章节测试作者", style: "自然" });
      // Before the upgrade, even expired avoid notes and marked sentence forms
      // lived in individual books. This book is never opened by the reader.
      await window.db.grStories.add({
        title: "旧书的秘密", authorId, settings: {}, lastUpdated: 1,
        chapters: [{ timestamp: 181, title: "旧章", content: "PRIVATE_QUOTE" }],
        plotNotebook: [
          { id: "private", kind: "open", text: "PRIVATE_PLOT" },
          { id: "old-syntax", kind: "syntax", text: "他倒要看看谁会先开口" },
          { id: "old-avoid", kind: "avoid", startIndex: 0, text: "争吵后总靠意外生病和好",
            source: { key: "time:181", quote: "PRIVATE_QUOTE", offset: 0 } }
        ]
      });
      return window.db.grStories.add({ title: "章节管理", authorId, directionDraft: "旧版用过的方向", settings: { charIds: ["chapter-role"], bookIds: [], outputLength: 5000, generationApi: "primary", streamOutput: true }, chapters, lastUpdated: Date.now(),
        plotNotebook: [{ id: "old-avoid", kind: "avoid", startIndex: 50, text: " 争吵后总靠意外生病和好 " }] });
    }, seed);
    const story = () => page.evaluate(id => window.db.grStories.get(id), id);
    const preferences = () => page.evaluate(async () => (await window.db.globalSettings.get("grWritingPreferences"))?.entries || []);
    const entry = text => page.locator("#gr-notebook-notes .gr-notebook-entry").filter({ hasText: text });
    const open = async (title = "章节管理") => {
      await page.evaluate(() => window.openGreenRiverScreen());
      await page.locator("#gr-book-list .gr-book-card").filter({ has: page.getByText(title, { exact: true }) }).click();
      await page.waitForSelector("#gr-reader-screen.active");
      await page.waitForFunction(title => document.getElementById("gr-book-name-display").textContent === title, title);
    };
    const checkLegacy = prompt => {
      assert.equal(prompt.split("争吵后总靠意外生病和好").length, 2, "legacy avoid is included once even beyond three chapters");
      assert.equal(prompt.split("他倒要看看谁会先开口").length, 2, "legacy syntax is included once");
      assert.doesNotMatch(prompt, /PRIVATE_QUOTE|PRIVATE_PLOT|旧书的秘密/, "another book's source and ordinary notes are not writing preferences");
    };
    const catalog = async () => { await page.evaluate(() => window.openChapterList()); await page.waitForSelector("#gr-chapter-sidebar.visible"); };
    await ready(); await open();
    assert.equal(await page.locator("#gr-direction-input").inputValue(), "");
    await catalog();
    const oldBody = await page.locator(".gr-chapter-text").elementHandle();
    await page.locator(".gr-sidebar-item").first().click();
    await page.waitForFunction(node => !node.isConnected, oldBody);
    await page.evaluate(() => {
      const node = document.querySelector(".gr-chapter-text").firstChild;
      const range = document.createRange();
      range.setStart(node, node.textContent.indexOf("她把门边"));
      range.setEnd(node, node.length);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    });
    await page.locator("#gr-find-similar").click();
    const panes = page.locator(".gr-similarity-panes section");
    await panes.last().waitFor();
    assert.match(await panes.first().innerText(), /轻轻放下/);
    assert.match(await panes.last().innerText(), /第 2 章.*要删的中间章/s);
    assert.match(await panes.last().innerText(), /慢慢放下/);
    assert.equal(calls.length, 0);
    await page.locator("#gr-local-close").click();
    await catalog();
    assert.deepEqual(await page.locator(".gr-catalog-count").allTextContents(), seed.map(ch => core.count(ch.content).toLocaleString() + " 字"));
    await page.locator(".gr-catalog-edit").first().click(); await page.waitForSelector("#gr-chapter-edit-modal.visible");
    const edited = 'EDITED_FIRST_BODY_ONLY。\n林澈说：“先把门关上，我们再慢慢说。”\n<img src=x onerror="window.__chapterInjected=true">';
    await page.locator("#gr-edit-chapter-content").fill(edited); await page.locator("#gr-title-from-body-btn").click();
    assert.equal(await page.locator("#gr-edit-chapter-title").inputValue(), "先把门关上，我们再慢慢说。");
    assert.equal(await page.locator("#gr-edit-chapter-count").textContent(), core.count(edited).toLocaleString() + " 字");
    await page.locator("#gr-edit-chapter-title").fill("手动标题 <标签>");
    await page.screenshot({ path: path.join(require("node:os").tmpdir(), "ephone-novel-chapter-editor-mobile.png") });
    await page.locator("#gr-edit-chapter-save").click(); await page.waitForSelector("#gr-chapter-edit-modal.visible", { state: "hidden" });
    assert.equal((await story()).chapters[0].content, edited); assert.equal((await story()).chapters[0].summaryStale, true);
    assert.equal((await story()).chapters[0].summary, "STALE_FIRST_SUMMARY"); assert.equal((await story()).chapters[0].wordCount, core.count(edited));
    assert.equal(await page.locator("#gr-reader-content img").count(), 0); assert.equal(await page.evaluate(() => !!window.__chapterInjected), false);
    assert.equal(calls.length, 0, "editing, counting and extracting a title do not use an API");
    await catalog(); await page.locator(".gr-sidebar-item").last().click(); await page.locator("#gr-next-chapter-btn").click();
    await page.locator("#gr-direction-input").fill("留下钥匙再走");
    await page.locator("#gr-generate-btn").click(); await until(() => !!pending, "generation not sent");
    await catalog(); assert.equal(await page.locator(".gr-catalog-edit").first().isDisabled(), true); assert.equal(await page.locator(".gr-catalog-delete").first().isDisabled(), true);
    const prompt = JSON.stringify(calls[0]); assert.match(prompt, /EDITED_FIRST_BODY_ONLY/); assert.doesNotMatch(prompt, /STALE_FIRST_SUMMARY|ORIGINAL_FIRST_BODY/);
    checkLegacy(prompt);
    assert.equal((await preferences()).length, 2);
    assert.equal((await preferences()).find(note => note.kind === "avoid").origins.length, 2);
    const legacyBook = await page.evaluate(async () => (await window.db.grStories.toArray()).find(b => b.title === "旧书的秘密"));
    assert.deepEqual(legacyBook.plotNotebook.map(note => note.id), ["private"]);
    await pending.fulfill({ contentType: "application/json", body: JSON.stringify({ choices: [{ message: { content: '<novel_title>虚构的浮世辉光</novel_title><novel_content>' + generated + '</novel_content><novel_summary>他们决定把话说清楚。</novel_summary>' }, finish_reason: "stop" }] }) }); pending = null;
    await until(async () => (await story()).chapters.length === 4 && !await page.locator("#gr-generate-btn").isDisabled(), "generation not committed");
    assert.equal(await page.locator("#gr-direction-input").inputValue(), "");
    assert.equal((await story()).lastSubmittedDirection, "留下钥匙再走");
    assert.equal((await story()).chapters.at(-1).title, "这回让我把话说完。"); assert.equal((await story()).chapters.at(-1).wordCount, core.count(generated));
    await page.locator("#gr-previous-direction").click();
    await page.waitForSelector("#gr-local-reader-dialog[open]");
    assert.equal(await page.locator("#gr-local-body").innerText(), "留下钥匙再走");
    await page.locator("#gr-local-close").click();
    assert.equal(calls.length, 1);
    await page.evaluate(() => window.closeChapterList()); await catalog();
    await page.locator(".gr-sidebar-item").first().click();
    await until(() => page.locator("#gr-reader-content .gr-chapter-text").textContent().then(text => text.includes("EDITED_FIRST_BODY_ONLY")), "selected first chapter not rendered");
    await page.locator("#gr-reader-content textarea").fill("已更新的第一章接续摘要"); await page.locator("#gr-reader-content .save-summary-btn").click();
    await until(async () => (await story()).chapters[0].summaryStale === false, "inline summary save did not validate the edited chapter's checkpoint");
    assert.equal((await story()).chapters[1].prevSummary, "已更新的第一章接续摘要");
    await catalog();
    await page.locator(".gr-catalog-delete").nth(1).click(); await page.waitForSelector("#gr-chapter-delete-modal.visible");
    await page.locator("#gr-delete-chapter-cancel").click(); assert.equal((await story()).chapters.length, 4);
    await page.locator(".gr-catalog-delete").nth(1).click(); await page.waitForSelector("#gr-chapter-delete-modal.visible"); await page.locator("#gr-delete-chapter-confirm").click();
    await page.waitForSelector("#gr-chapter-delete-modal.visible", { state: "hidden" });
    assert.deepEqual((await story()).chapters.map(ch => ch.content), [edited, seed[2].content, generated]);
    assert.equal((await story()).lastGeneration.chapterIndex, 2); assert.equal(await page.locator(".gr-sidebar-item").count(), 3);
    await page.screenshot({ path: path.join(require("node:os").tmpdir(), "ephone-novel-chapter-catalog-mobile.png") });
    await ready(); await open();
    assert.equal(await page.locator("#gr-direction-input").inputValue(), "");
    assert.equal((await story()).lastSubmittedDirection, "留下钥匙再走");
    await catalog();
    assert.deepEqual(await page.locator(".gr-catalog-count").allTextContents(), [edited, seed[2].content, generated].map(body => core.count(body).toLocaleString() + " 字"));
    await page.locator(".gr-catalog-edit").first().click(); await page.waitForSelector("#gr-chapter-edit-modal.visible");
    await page.evaluate(async id => { const book = await window.db.grStories.get(id); book.chapters[0].title = "另一个页面已修改"; await window.db.grStories.put(book); }, id);
    await page.locator("#gr-edit-chapter-title").fill("不得覆盖的新标题"); await page.locator("#gr-edit-chapter-save").click();
    await until(() => page.locator("#gr-edit-chapter-status").textContent().then(text => text.includes("章节已在其他位置改变")), "a stale editor overwrote a concurrent change");
    assert.equal((await story()).chapters[0].title, "另一个页面已修改"); await page.locator("#gr-edit-chapter-cancel").click();
    await catalog();
    await page.locator(".gr-sidebar-item").last().click();
    await page.locator("#gr-reroll-btn").click();
    await page.locator("#gr-rewrite-direct").click();
    await until(() => !!pending, "rewrite not sent");
    checkLegacy(calls.at(-1).messages[0].content);
    const rewritten = "另一版的结尾。";
    await pending.fulfill({ contentType: "application/json", body: JSON.stringify({ choices: [{ message: { content: "<novel_title>另一版的结尾。</novel_title><novel_content>" + rewritten + "</novel_content><novel_summary>改写后的结尾。</novel_summary>" }, finish_reason: "stop" }] }) });
    pending = null;
    await page.locator("#gr-versions").click();
    assert.equal(await page.locator("#gr-local-body textarea").first().inputValue(), generated);
    assert.equal(await page.locator("#gr-local-body textarea").last().inputValue(), rewritten);
    const drafts = page.locator("#gr-local-body textarea");
    await drafts.first().evaluate(el => el.setSelectionRange(0, 2));
    await drafts.last().evaluate(el => el.setSelectionRange(0, 2));
    await page.getByRole("button", {name: "把旧稿选文插入当前选区"}).click();
    const combined = generated.slice(0, 2) + rewritten.slice(2);
    assert.equal(await drafts.last().inputValue(), combined);
    await page.getByRole("button", {name: "保存当前正文"}).click();
    await until(async () => (await story()).chapters.at(-1).content === combined, "merge failed");
    await page.locator("#gr-versions").click();
    await page.locator("#gr-local-body select").selectOption("1");
    await page.locator("#gr-local-body").getByText("采用整份旧稿").click();
    await until(async () => (await story()).chapters.at(-1).content === generated, "restore failed");
    await page.waitForSelector("#gr-local-reader-dialog", {state:"hidden"});
    await catalog(); await page.locator("#gr-book-search").click();
    await page.getByRole("searchbox").fill("先把门关上");
    await page.locator("#gr-local-body div button").first().click();
    await page.waitForFunction(() => document.querySelector("#gr-reader-content .gr-chapter-text")?.textContent.includes("EDITED_FIRST_BODY_ONLY"));
    await page.locator("#gr-search-return").click();
    await page.waitForFunction(() => document.querySelector("#gr-reader-content .gr-chapter-text")?.textContent.includes("脚步声"));
    await page.evaluate(() => {
      const element = document.querySelector("#gr-reader-content .gr-chapter-text .gr-dialogue");
      const range = document.createRange(); range.selectNodeContents(element);
      window.getSelection().removeAllRanges(); window.getSelection().addRange(range);
    });
    await page.locator("#gr-quote-note").click();
    await page.waitForSelector("#gr-notebook[open]");
    assert.match(await page.locator("#gr-notebook-text").inputValue(), /这回让我把话说完/);
    await page.locator("#gr-notebook-knowledge summary").click();
    await page.locator("#gr-note-restricted").check();
    await page.locator("#gr-note-people").getByLabel("林澈").check();
    await page.locator("#gr-notebook-save").click();
    await page.locator("#gr-notebook-notes").getByText("出处 · 第 3 章").click();
    await until(async () => (await story()).plotNotebook[0].source.quote.includes("这回让我"), "quote not saved");
    const preMarkCalls = calls.length;
    await page.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector("#gr-reader-content .gr-chapter-text .gr-dialogue"));
      window.getSelection().removeAllRanges(); window.getSelection().addRange(range);
    });
    await page.locator("#gr-mark-syntax").click();
    await page.waitForFunction(() => [...(CSS.highlights.get("gr-syntax-lines") || [])].some(range => range.toString().includes("这回让我")));
    assert.equal((await preferences()).filter(note => note.kind === "syntax" && note.text.includes("这回让我")).length, 1);
    await page.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector(".gr-dialogue"));
      window.getSelection().removeAllRanges(); window.getSelection().addRange(range);
    });
    await page.locator("#gr-avoid-excerpt").click();
    await page.waitForSelector("#gr-notebook[open]");
    assert.equal(await page.locator("#gr-notebook-kind").inputValue(), "avoid");
    assert.match(await page.locator("#gr-notebook-text").inputValue(), /这回让我把话说完/);
    await page.locator("#gr-notebook-text").fill("反复打断同一句对白");
    await page.locator("#gr-notebook-save").click();
    await entry("反复打断同一句对白").waitFor();
    assert.doesNotMatch(await page.locator("#gr-notebook-notes").innerText(), /适用第|已结束/);
    assert.equal((await preferences()).length, 4);
    assert.deepEqual((await story()).plotNotebook.map(note => note.kind), ["open"]);
    await page.locator("#gr-notebook-close").click();
    assert.equal(calls.length, preMarkCalls);
    await page.locator("#gr-next-chapter-btn").click();
    await page.locator("#gr-input-preview-open").click();
    const chapterOption = page.locator("#gr-input-preview-chapters label").filter({hasText:"第 3 章"}).locator("input");
    await chapterOption.check();
    const previewSize = Number((await page.locator("#gr-input-preview-total").textContent()).match(/（([\d,]+) 个字符/)[1].replaceAll(",", ""));
    assert.equal(calls.length, preMarkCalls);
    assert.equal((await story()).chapters.length, 3);
    await page.locator("#gr-input-preview-send").click();
    await until(() => !!pending, "continuation not sent");
    assert.doesNotMatch(JSON.stringify(calls.at(-1).messages), /留下钥匙再走|旧版用过的方向/);
    assert.equal((await story()).lastSubmittedDirection, "");
    assert.equal(calls.at(-1).messages.reduce((sum, message) => sum + message.content.length, 0), previewSize);
    assert.ok(!calls.at(-1).messages[0].content.includes("# 上一章完整正文"));
    assert.match(JSON.stringify(calls.at(-1)), /所有作品少用的句式.*这回让我把话说完/);
    const restoredPrompt = JSON.stringify(calls.at(-1));
    assert.ok(restoredPrompt.includes("这回让我把话说完"));
    assert.ok(!restoredPrompt.includes(rewritten));
    assert.match(restoredPrompt, /知情范围：林澈/);
    assert.match(restoredPrompt, /所有作品避开的同类情节.*反复打断同一句对白/);
    checkLegacy(restoredPrompt);
    await catalog();
    assert.equal(await page.locator("#gr-catalog-progress").textContent(), "等首字");
    await pending.fulfill({ contentType: "application/json", body: JSON.stringify({ choices: [{ message: { content: "<novel_content>清晨到了。</novel_content><novel_summary>清晨。</novel_summary>" }, finish_reason: "stop" }] }) });
    pending = null;
    await until(async () => (await story()).chapters.at(-1).content === "清晨到了。", "new chapter not saved");
    assert.match(await page.locator("#gr-reader-content .gr-chapter-text").textContent(), /脚步声/);
    await page.evaluate(() => window.closeChapterList());
    await catalog();
    await page.locator(".gr-sidebar-item").nth(2).getByRole("button", {name: "从这里分支"}).click();
    await page.getByRole("textbox", {name: "分支书名"}).fill("章节管理的另一条线");
    await page.getByRole("button", {name: "创建分支"}).click();
    await page.waitForFunction(() => document.getElementById("gr-book-name-display").textContent === "章节管理的另一条线");
    const branch = await page.evaluate(async () => (await window.db.grStories.toArray()).find(book => book.title === "章节管理的另一条线"));
    assert.equal(branch.branchOrigin.id, id);
    assert.deepEqual(branch.chapters.map(ch => ch.content), (await story()).chapters.slice(0, 3).map(ch => ch.content));
    assert.equal(branch.lastGeneration, undefined);
    assert.ok(Object.values(branch.chapterVersions).flat().some(version => version.content === rewritten));
    assert.equal(branch.plotNotebook[0].knownBy[0].name, "林澈");
    assert.equal(calls.length, 3, "forking and opening a branch stay on the device");
    await page.locator("#gr-next-chapter-btn").click();
    await page.locator("#gr-generate-btn").click();
    await until(() => !!pending, "branch continuation not sent");
    const branchPrompt = JSON.stringify(calls.at(-1));
    assert.match(branchPrompt, /知情范围：林澈/);
    checkLegacy(branchPrompt);
    assert.equal(branchPrompt.split("反复打断同一句对白").length, 2);
    assert.deepEqual(branch.plotNotebook.map(note => note.kind), ["open"]);
    assert.doesNotMatch(branchPrompt, /清晨到了/);
    await pending.fulfill({ contentType: "application/json", body: JSON.stringify({ choices: [{ message: { content: "<novel_content>分支的清晨。</novel_content><novel_summary>他们出门。</novel_summary>" }, finish_reason: "stop" }] }) });
    pending = null;
    await until(async () => (await page.evaluate(id => window.db.grStories.get(id), branch.id)).chapters.at(-1).content === "分支的清晨。", "branch did not save");
    assert.equal((await story()).chapters.at(-1).content, "清晨到了。");
    await page.evaluate(() => window.openGreenRiverScreen());
    await page.locator("#gr-book-list .gr-book-card").filter({has: page.getByText("章节管理", {exact: true})}).click();
    await page.waitForFunction(() => document.getElementById("gr-book-name-display").textContent === "章节管理");
    await catalog();
    const previousBody = await page.locator(".gr-chapter-text").elementHandle();
    await page.locator(".gr-sidebar-item").nth(2).click();
    await page.waitForFunction(node => !node.isConnected, previousBody);
    await page.evaluate(() => {
      const dialogue = document.createTreeWalker(document.querySelector("#gr-reader-content .gr-chapter-text .gr-dialogue"), NodeFilter.SHOW_TEXT).nextNode();
      const range = document.createRange();
      range.setStart(dialogue, 1);
      range.setEnd(dialogue, 3);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    });
    await page.locator("#gr-interrupt-scene").click();
    await page.waitForSelector("#gr-local-reader-dialog[open] .gr-interruption-form");
    assert.match(await page.locator(".gr-interruption-form blockquote").textContent(), /这回让我把话说完。”$/);
    assert.equal(calls.length, 4, "opening an interruption is free");
    const originalChapters = (await story()).chapters;
    await page.getByLabel("替谁插话").selectOption("林澈");
    await page.getByLabel("说一句").fill("你怎么知道门外有人？");
    await page.getByLabel("分支书名").fill("如果当时开口");
    await page.getByRole("button", {name:"创建分支并续写"}).click();
    await until(() => !!pending, "interruption did not request a continuation");
    assert.equal(calls.length, 5);
    const alternate = (await page.evaluate(() => window.db.grStories.toArray())).find(book => book.title === "如果当时开口");
    const prefix = '林澈停下来，回头说：“这回让我把话说完。”\n\n林澈说：“你怎么知道门外有人？”\n\n';
    assert.deepEqual(alternate.chapters.slice(0, 2), originalChapters.slice(0, 2));
    assert.equal(alternate.chapters[2].content, prefix);
    assert.equal(alternate.chapters[2].summary, "");
    assert.equal(alternate.branchOrigin.scene, true);
    const interruptionPrompt = calls.at(-1).messages[0].content;
    checkLegacy(interruptionPrompt);
    assert.match(interruptionPrompt, /反复打断同一句对白/);
    assert.ok(interruptionPrompt.includes(prefix));
    assert.match(interruptionPrompt, /紧接台词写在场人物的真实反应/);
    assert.doesNotMatch(interruptionPrompt, /脚步声|清晨到了|他们决定把话说清楚/);
    const reaction = "门边的人迟了一拍，才把手从门把上移开。";
    await pending.fulfill({ contentType: "application/json", body: JSON.stringify({ choices: [{ message: {
      content: "<novel_content>" + reaction + "</novel_content><novel_summary>有人松开门把。</novel_summary>"
    }, finish_reason: "stop" }] }) });
    pending = null;
    await until(async () => (await page.evaluate(id => window.db.grStories.get(id), alternate.id)).chapters[2].content === prefix + reaction, "scene response was not appended to the interruption");
    assert.deepEqual((await story()).chapters, originalChapters);
    await page.locator("#gr-scene-original:enabled").click();
    await page.waitForFunction(() => document.getElementById("gr-book-name-display").textContent === "章节管理");
    assert.match(await page.locator("#gr-reader-content .gr-chapter-text").textContent(), /脚步声/);

    // A separate, newly created book has no chapters, inherited hand-written
    // notes or branch parent. It should still receive both sets of preferences.
    const newId = await page.evaluate(async id => {
      const { authorId, settings } = await window.db.grStories.get(id);
      return window.db.grStories.add({ title: "独立新书", authorId, settings, chapters: [], lastUpdated: Date.now() });
    }, id);
    await ready(); await open("独立新书");
    await page.locator("#gr-input-preview-open").click();
    await page.locator("#gr-input-preview-send:enabled").waitFor();
    const firstSize = Number((await page.locator("#gr-input-preview-total").textContent()).match(/（([\d,]+) 个字符/)[1].replaceAll(",", ""));
    assert.equal(calls.length, 5, "migration and preview must be local");
    await page.locator("#gr-input-preview-send").click();
    await until(() => !!pending, "opening chapter not sent");
    assert.equal(calls.length, 6);
    const opening = calls.at(-1).messages;
    assert.equal(opening.reduce((size, message) => size + message.content.length, 0), firstSize);
    checkLegacy(opening[0].content);
    assert.match(opening[0].content, /所有作品少用的句式[\s\S]*这回让我把话说完/);
    assert.match(opening[0].content, /所有作品避开的同类情节[\s\S]*反复打断同一句对白/);
    assert.doesNotMatch(opening[0].content, /EDITED_FIRST_BODY_ONLY|脚步声|林澈停下来|知情范围：林澈|旧版用过的方向/);
    await pending.fulfill({ contentType: "application/json", body: JSON.stringify({ choices: [{ message: {
      content: "<novel_content>晚班车来了。</novel_content><novel_summary>车已到站。</novel_summary>"
    }, finish_reason: "stop" }] }) });
    pending = null;
    await page.waitForFunction(async id => (await window.db.grStories.get(id)).chapters[0]?.content === "晚班车来了。" &&
      !document.getElementById("gr-generate-btn").disabled, newId);
    await page.locator("#gr-reader-content .gr-chapter-text").filter({ hasText: "晚班车来了。" }).waitFor();
    await page.locator("#gr-notebook-open").click();
    await page.waitForSelector("#gr-notebook[open]");
    await entry("反复打断同一句对白").getByRole("button", { name: "编辑" }).click();
    await page.locator("#gr-notebook-text").fill("一到关键对话就被电话或敲门声打断");
    await page.locator("#gr-notebook-save").click();
    await entry("一到关键对话").waitFor();
    await entry("这回让我把话说完").getByRole("button", { name: "全局删除" }).click();
    await entry("这回让我把话说完").waitFor({ state: "detached" });
    assert.equal(globalDeleteConfirmed, true);
    assert.equal((await preferences()).length, 3);
    await page.locator("#gr-notebook-close").click();
    await ready(); await open();
    await catalog(); await page.locator(".gr-sidebar-item").nth(2).click();
    await page.waitForFunction(() => document.querySelector("#gr-reader-content .gr-chapter-text")?.textContent.includes("脚步声"));
    assert.equal(await page.evaluate(() => CSS.highlights.get("gr-syntax-lines")?.size || 0), 0, "global delete also removes the original underline");
    await page.locator("#gr-notebook-open").click();
    await entry("一到关键对话").waitFor();
    assert.equal(await entry("反复打断同一句对白").count(), 0);
    assert.equal(await entry("这回让我把话说完").count(), 1, "the separate local quote is intact");
    await page.locator("#gr-notebook-close").click();
    assert.equal(calls.length, 6, "editing and deleting global preferences must not request generation");
    await catalog(); await page.locator(".gr-sidebar-item").last().click();
    await page.locator("#gr-reroll-btn").click();
    await page.locator("#gr-rewrite-direct").click();
    await until(() => !!pending, "rewrite with shared edits not sent");
    const editedPrompt = calls.at(-1).messages[0].content;
    checkLegacy(editedPrompt);
    assert.match(editedPrompt, /一到关键对话就被电话或敲门声打断/);
    assert.doesNotMatch(editedPrompt, /反复打断同一句对白/);
    await pending.fulfill({ contentType: "application/json", body: JSON.stringify({ choices: [{ message: {
      content: "<novel_content>灯亮了。</novel_content><novel_summary>灯亮了。</novel_summary>"
    }, finish_reason: "stop" }] }) });
    pending = null;
    await until(async () => (await story()).chapters.at(-1).content === "灯亮了。" && !await page.locator("#gr-generate-btn").isDisabled(), "rewrite did not commit");
    const beforeStalePreview = (await story()).chapters.length;
    await page.locator("#gr-input-preview-open").click();
    await page.locator("#gr-input-preview-send:enabled").waitFor();
    await page.evaluate(async () => {
      const row = await window.db.globalSettings.get("grWritingPreferences");
      row.entries.push({ id: "other-tab", kind: "avoid", text: "其他窗口新加的偏好", origins: [] });
      await window.db.globalSettings.put(row);
    });
    await page.locator("#gr-input-preview-send").click();
    await until(() => alerts.length, "stale preferences did not cancel preview");
    assert.match(alerts.pop(), /通用写作偏好已变化/);
    await until(async () => !await page.locator("#gr-generate-btn").isDisabled(), "stale preview blocked generation");
    assert.equal(calls.length, 7);
    assert.equal((await story()).chapters.length, beforeStalePreview);
    await page.context().setOffline(true);
    while ((await story()).chapters.length) {
      await catalog(); await page.locator(".gr-catalog-delete").last().click(); await page.waitForSelector("#gr-chapter-delete-modal.visible"); await page.locator("#gr-delete-chapter-confirm").click(); await page.waitForSelector("#gr-chapter-delete-modal.visible", { state: "hidden" });
    }
    assert.equal((await story()).lastGeneration, null); assert.equal(await page.locator("#gr-chapter-tools").isVisible(), false);
    assert.equal(await page.locator(".gr-sidebar-item").count(), 0); assert.match(await page.locator("#gr-reader-content").textContent(), /故事尚未开始/);
    assert.equal(calls.length, 7); assert.deepEqual(errors, []); assert.deepEqual(alerts, []);
    console.log("PASS: mobile chapter editing/deletion, local titles, stale-summary and conflict guards, shared writing preference migration and edits, preview parity, opening/rewrite/branch prompts, local source isolation and no extra API calls");
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
