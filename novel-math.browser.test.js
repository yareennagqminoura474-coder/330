// Real mobile reader and local formula/font assets. No provider is contacted.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), http = require("node:http");
const { chromium } = require("playwright-core");

(async () => {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = path.resolve(__dirname, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(__dirname + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    res.setHeader("Content-Type", file.endsWith(".js") ? "application/javascript" : file.endsWith(".css") ? "text/css" : file.endsWith(".woff2") ? "font/woff2" : "text/html");
    res.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
  const body = String.raw`黑板上的化学式与公式，都要完整显示。

向含有 $1\text{ mol }\text{Ca(HCO}_3)_2$ 的溶液中逐滴加入 $\text{NaOH}$ 溶液。

先把 $\text{OH}^-$ 与 $\text{HCO}_3^-$ 的真实消耗比确定下来。

反应：$$\ce{Ca(HCO3)2 + 2 NaOH -> CaCO3 v + Na2CO3 + 2 H2O}$$

分数与根式：$\frac{a+b}{c}=\sqrt{x^2+1}$。

集合：\(x\in A,\quad A\subseteq B,\quad x\notin C\)。

积分求和：\[\int_0^1 x^2\,dx=\frac13,\quad \sum_{k=1}^n k=\frac{n(n+1)}2\]

矩阵：$$\begin{pmatrix}1&2\\3&4\end{pmatrix}\begin{bmatrix}x\\y\end{bmatrix}$$

物理：$\vec F=m\vec a,\quad E=mc^2,\quad \alpha+\beta=\pi$。

\begin{align}a+b&=c\\x^2+y^2&=z^2\end{align}

普通价格 $20 和 $30 不应变成公式。未知公式 $\unknownCommand{x}$ 应保留。
<img src=x onerror="window.__mathInjected=true"> 最后一行，原文保留。

他抬头说：“明天一起去书店吧。”她点点头。
她答道：「好，你说的『老地方』见。」`;
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    const errors = [], fontResponses = [], unexpected = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => { if (response.url().includes("/vendor/katex/fonts/")) fontResponses.push({ url: response.url(), status: response.status() }); });
    await page.route("**/*", route => {
      const url = route.request().url();
      if (url.startsWith(origin)) return route.continue();
      if (url.includes("unpkg.com/dexie")) return route.fulfill({ contentType: "application/javascript", body: fs.readFileSync(path.join(path.dirname(require.resolve("dexie")), "dexie.min.js"), "utf8") });
      if (/chat\/completions|generateContent|\/models/.test(url)) unexpected.push(url);
      return route.abort();
    });
    await page.goto(origin, { waitUntil: "domcontentloaded" }); await page.waitForFunction(() => window.ephoneAppReady);
    await page.locator("#update-notice-dismiss-btn").click();
    const id = await page.evaluate(async content => {
      const authorId = await window.db.grAuthors.add({ name: "公式测试", style: "自然" });
      return window.db.grStories.add({ title: "公式课堂", authorId, settings: { charIds: [], bookIds: [], outputLength: 5000 }, chapters: [{ title: "第三章 化学与数学", content, summary: "本章原文保留。" }], lastUpdated: Date.now() });
    }, body);
    const open = async () => {
      await page.evaluate(() => window.openGreenRiverScreen());
      await page.locator("#gr-book-list .gr-book-card").first().click();
      await page.waitForSelector("#gr-reader-screen.active");
    };
    await open();
    const reader = page.locator("#gr-reader-content .gr-chapter-text");
    assert.equal(await reader.locator(".katex").count(), 11, "all delimiter styles and chemistry render, unsupported notation remains literal");
    assert.ok(await reader.locator("math mfrac").count() >= 3);
    assert.ok(await reader.locator("math msqrt").count() >= 1);
    assert.ok(await reader.locator("math msub").count() >= 1);
    assert.ok(await reader.locator("math msup").count() >= 1);
    assert.ok(await reader.locator("math mtable").count() >= 3);
    assert.equal(await reader.locator(".katex-error").count(), 0);
    const text = await reader.textContent();
    for (const expected of ["普通价格 $20 和 $30", "$\\unknownCommand{x}$", "<img src=x", "最后一行，原文保留。", "先把"]) assert.ok(text.includes(expected), expected);
    assert.equal(await reader.locator("img, iframe, a").count(), 0);
    assert.equal((await reader.locator('.gr-dialogue').allTextContents()).join(''), '"window.__mathInjected=true"“明天一起去书店吧。”「好，你说的『老地方』见。」');
    assert.notEqual(await reader.locator('.gr-dialogue').first().evaluate(node => getComputedStyle(node).color), await reader.evaluate(node => getComputedStyle(node).color));
    assert.equal(await page.evaluate(() => !!window.__mathInjected), false);
    assert.equal(await page.evaluate(async id => (await window.db.grStories.get(id)).chapters[0].content, id), body);
    await page.evaluate(() => document.fonts.ready);
    assert.ok(fontResponses.length >= 4, "formula fonts load from this site's vendored assets");
    assert.ok(fontResponses.every(response => response.status === 200 && response.url.startsWith(origin)));
    assert.equal(await page.evaluate(() => document.querySelector("#gr-reader-content").scrollWidth > document.querySelector("#gr-reader-content").clientWidth + 1), false, "wide display math scrolls within its own line on a phone");
    await page.screenshot({ path: path.join(require("node:os").tmpdir(), "ephone-novel-math-mobile.png") });
    const cardTest = await reader.evaluate(node => {
      const pre = "手机亮了一下。\n" + "\x60\x60\x60html\n<!DOCTYPE html><html><head><style>@import url(https://card.invalid/font);.phone-widget {color:red}";
      const full = pre + '</style></head><body><div class="phone-widget"><div class="status-bar">10:05 5G</div><div class="title">寰宇私人银行 · 零花钱账户</div><div class="balance">¥534,200.00</div><div class="bill-card" onclick="window.__cardInjected=1"><span>转账汇入 · 中考奖励</span><span>+¥50,000</span></div><img src="https://card.invalid/img" onerror="window.__cardInjected=1"><script>window.__cardInjected=1</script></div></body></html>' + "\n\x60\x60\x60";
      const source = full + '\n她说：“你看。”\n【消息｜林修远｜考完了，去吃冰激凌？】\n【票根|夜班列车|北京南 → 上海虹桥|周五 18:30 · 06车 12A】\n【便签｜冰箱门上｜给你留了半个西瓜。】\n【通知｜图书馆｜预约成功】\n【账单｜早餐｜−¥12.00】\n$x^2$。结尾';
      const api = window.EPhoneNovelPresentation;
      api.renderStream(node, pre);
      const partial = node.textContent;
      api.renderStream(node, full + '\n她说：“你');
      const first = node.querySelector(".gr-card-bill");
      api.renderStream(node, full + '\n她说：“你看。”\n【消');
      const stable = first === node.querySelector(".gr-card-bill");
      api.renderStream(node, full + '\n她说：“你看。”\n【消息｜林修远｜考完了');
      const next = node.textContent;
      api.renderStream(node, source);
      const preview = node.innerHTML;
      api.render(node, source);
      const range = document.createRange();
      range.selectNodeContents(node.lastChild);
      return {
        stable, same: node.innerHTML === preview,
        partial, next, text: node.textContent,
        cards: node.querySelectorAll(".gr-story-card").length,
        safe: !node.querySelector("script,style,iframe,img,link,[onclick]") && !window.__cardInjected,
        fit: node.scrollWidth <= node.clientWidth + 1,
        dialogue: node.querySelector(".gr-dialogue").textContent,
        plain: EPhoneNovelCards.plain(source),
        count: EPhoneNovelChapters.count("【消息｜小林｜好的】"),
        selection: api.selectionEnd(node, range, source) === source.length
      };
    });
    assert.match(cardTest.partial, /正在接收卡片/);
    assert.match(cardTest.next, /林修远.*考完了/s);
    for (const value of [cardTest.partial, cardTest.next, cardTest.text, cardTest.plain]) assert.doesNotMatch(value, /DOCTYPE|phone-widget|import url|onclick|<script|【消息|5G/);
    assert.match(cardTest.text, /寰宇私人银行.*534,200\.00.*中考奖励.*50,000.*结尾/s);
    assert.equal(cardTest.cards, 6);
    assert.equal(cardTest.dialogue, "“你看。”");
    assert.equal(cardTest.count, 4);
    for (const flag of ["safe", "fit", "same", "stable", "selection"]) assert.equal(cardTest[flag], true, flag);
    await reader.screenshot({ path: path.join(require("node:os").tmpdir(), "ephone-novel-cards-mobile.png") });
    const bare = await reader.evaluate(node => {
      const source = '翻开手机。<div class="phone-widget"><div class="balance">¥123.00</div><div>早餐 <span>¥10</span></div></div>放回口袋。';
      EPhoneNovelPresentation.render(node, source);
      return [node.textContent, node.querySelector(".gr-card-bill").textContent];
    });
    assert.deepEqual(bare, ["翻开手机。账单¥123.00早餐 ¥10放回口袋。", "账单¥123.00早餐 ¥10"]);
    const appendOnly = await page.evaluate(() => {
      const node = document.createElement("div");
      EPhoneNovelPresentation.renderStream(node, "普通正文"); const first = node.firstChild;
      for (let i = 1; i <= 100; i++) EPhoneNovelPresentation.renderStream(node, "普通正文" + "继续往下写。".repeat(i));
      const reused = node.firstChild === first;
      EPhoneNovelPresentation.renderStream(node, "改成新段落 $\\frac{1}{2}$，<img src=x> 作为正文保留。");
      return { reused, math: node.querySelectorAll(".katex").length, images: node.querySelectorAll("img").length };
    });
    assert.deepEqual(appendOnly, { reused: true, math: 1, images: 0 }, "ordinary stream text appends without rebuilding the chapter; formulas and literal prose remain safe");
    // The same renderer handles streamed fragments without editing saved source.
    const incremental = await page.evaluate(() => {
      const node = document.createElement("div");
      EPhoneNovelPresentation.render(node, "正文 $\\frac{1}");
      const partial = node.textContent;
      EPhoneNovelPresentation.render(node, "正文 $\\frac{1}{2}$，结束。");
      const count = node.querySelectorAll(".katex").length;
      EPhoneNovelPresentation.render(node);
      return { partial, count, repeated: node.querySelectorAll(".katex").length, tail: node.textContent.endsWith("，结束。") };
    });
    assert.deepEqual(incremental, { partial: "正文 $\\frac{1}", count: 1, repeated: 1, tail: true });
    const dialogue = await page.evaluate(() => {
      const node = document.createElement('div');
      EPhoneNovelPresentation.renderStream(node, '他说：“还没');
      const partial = node.querySelector('.gr-dialogue').textContent;
      const source = '他说：“还没讲完 $x^2$ 呢。”她笑了。"我在听。"';
      EPhoneNovelPresentation.renderStream(node, source);
      EPhoneNovelPresentation.render(node);
      return { partial, highlighted: [...node.querySelectorAll('.gr-dialogue')].map(span => span.textContent).join(''), math: node.querySelectorAll('.katex').length, nested: node.querySelectorAll('.gr-dialogue .gr-dialogue').length, tail: node.textContent.endsWith('"我在听。"') };
    });
    assert.deepEqual(dialogue, { partial: '“还没', highlighted: '“还没讲完  呢。”"我在听。"', math: 1, nested: 0, tail: true });
    const sceneOffset = await page.evaluate(() => {
      const node = document.createElement("div");
      const original = "前文 $x^2$，她问：“你回来了吗？”\r\n他转身离开。";
      EPhoneNovelPresentation.render(node, original);
      const words = node.querySelector(".gr-dialogue").firstChild;
      const range = document.createRange();
      range.setStart(words, 1);
      range.setEnd(words, 4);
      return original.slice(0, EPhoneNovelPresentation.selectionEnd(node, range, original));
    });
    assert.equal(sceneOffset, '前文 $x^2$，她问：“你回来');
    const dialogueStream = await page.evaluate(() => {
      const node = document.createElement('div'), reference = document.createElement('div');
      let source = '他说：“还没';
      EPhoneNovelPresentation.renderStream(node, source);
      const first = node.firstChild, speech = node.querySelector('.gr-dialogue'), speechText = speech.firstChild;
      const chunks = ['说完，', '先听我说。', '”她回答：', '「那就去『老地方', '』等你。」', '\n\n'];
      const paragraph = '她说：“明天一起看书吧。”他说："好的。"旁白继续记录他们的日常。\n\n';
      chunks.push(...Array.from({ length: 500 }, () => paragraph));
      for (const chunk of chunks) { source += chunk; EPhoneNovelPresentation.renderStream(node, source); }
      EPhoneNovelPresentation.render(reference, source);
      const result = { preserved: node.firstChild === first && node.querySelector('.gr-dialogue') === speech && speech.firstChild === speechText,
        text: node.textContent === source, formatting: node.innerHTML === reference.innerHTML, longChapter: source.length > 15000 };
      // A manual/full render invalidates incremental state, so subsequent
      // updates cannot append to stale nodes or lose the newly added text.
      EPhoneNovelPresentation.render(node, '替换正文。');
      EPhoneNovelPresentation.renderStream(node, source + '新结尾。');
      result.afterReset = node.textContent === source + '新结尾。';
      EPhoneNovelPresentation.renderStream(node, '更短的新稿：“你好。”');
      result.rewrite = node.textContent === '更短的新稿：“你好。”';
      EPhoneNovelPresentation.renderStream(node, '更短的新稿：“你好。”公式 $x^2$。');
      result.math = node.querySelectorAll('.katex').length;
      return result;
    });
    assert.deepEqual(dialogueStream, { preserved: true, text: true, formatting: true, longChapter: true, afterReset: true, rewrite: true, math: 1 }, "long dialogue streaming retains existing nodes, exact text/colour, cross-packet quotes, replacements and formula fallback");
    // KaTeX trust is disabled: TeX cannot create external links or HTML nodes.
    assert.equal(await page.evaluate(() => {
      const node = document.createElement("div"); EPhoneNovelPresentation.render(node, "$\\href{javascript:alert(1)}{x}$ $\\includegraphics{https://example.invalid/x.png}$");
      return node.querySelectorAll("a,img,iframe").length;
    }), 0);
    await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForFunction(() => window.ephoneAppReady); await open();
    assert.equal(await reader.locator(".katex").count(), 11, "existing chapters re-render after re-entry, without regeneration");
    assert.deepEqual(unexpected, []); assert.deepEqual(errors, []);
    console.log("PASS: mobile reader chemistry, units, fractions, roots, sets, integrals, matrices, all delimiters, local fonts, preserved original/unsupported text, streaming fragments and safe reload without API calls");
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
