// Exercise the actual streaming reader in an isolated mobile page, without an API.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { existsSync } = require("node:fs");
const { chromium } = require("playwright-core");

let browser;
before(async () => {
  const executablePath = process.env.CHROME_PATH || [
    "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"
  ].find(existsSync);
  browser = await chromium.launch({ executablePath, headless: true });
});
after(async () => browser?.close());

async function openReader(t) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  t.after(() => page.close());
  await page.setContent('<main id="gr-reader-content"><div id="gr-live-preview-content"></div></main>');
  for (const file of ["novel-cards.js", "novel-presentation.js"]) {
    await page.addScriptTag({ path: path.join(__dirname, file) });
  }
  return page;
}

test("colons in prose, timestamps and extra fields remain readable, including inside closed cards", async t => {
  const page = await openReader(t);
  const rows = await page.evaluate(() => {
    const node = document.getElementById("gr-live-preview-content");
    EPhoneNovelPresentation.render(node, [
      "【朋友圈｜林澈｜今天的发现：我找到猫了。｜时间：16:30｜评论：林溪 / 哪儿？｜评论：林澄 / 太好了！】",
      "【私人信件｜林澈｜亲爱的林澈：明天等你。】",
      "【角色日记｜林澈｜日期：12月14日｜23:40 终于到家了｜正文：她说：晚安。】",
      "【考试成绩单｜期中考｜数学：98｜语文：93｜总分：191】",
      "【校园一卡通｜一中｜姓名：林澈｜有效期：一年】",
      "【快递包裹｜林澈｜附言：放在门口】",
      "【手机来电｜林澈｜来电地：北京】",
      "【校园论坛｜回家｜作者：匿名｜时间：12:00｜时间：仿佛又停下了。｜她说: 别忘了钥匙。】"
    ].join("\n"));
    return Array.from(node.querySelectorAll(".gr-story-card"), card => ({
      body: Array.from(card.querySelectorAll(".grc-story-paragraph"), p => p.textContent),
      details: card.querySelectorAll("details").length,
      comments: card.querySelectorAll(".grc-post-comment").length
    }));
  });
  assert.deepEqual(rows.map(row => row.body), [
    ["今天的发现：我找到猫了。"], ["亲爱的林澈：明天等你。"], ["23:40 终于到家了", "她说：晚安。"],
    ["数学：98", "语文：93"], ["有效期：一年"], ["附言：放在门口"], ["来电地：北京"],
    ["时间：仿佛又停下了。", "她说: 别忘了钥匙。"]
  ]);
  assert.equal(rows[0].comments, 2);
  assert.equal(rows[1].details, 1);
  assert.equal(rows[5].details, 1);
});

test("streaming later text, partial cards and math preserves the reader's choices", async t => {
  const page = await openReader(t);
  const result = await page.evaluate(async () => {
    const host = document.getElementById("gr-reader-content"), node = host.firstElementChild;
    window.ephonePlayerIdentity = { personKey: chat => String(chat.id) };
    EPhoneNovelCards.bindAvatars(host, async () => ({
      selectedIds: [1], chats: [{ id: 1, name: "林澈", avatar: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E" }],
      npcs: [], defaults: []
    }));
    let text = "";
    const append = suffix => EPhoneNovelPresentation.renderStream(node, text += suffix);
    append("她读到这里。\n【朋友圈｜林澈｜找到猫了｜评论：林溪 / 哪儿？】她又翻了翻。");
    await new Promise(resolve => setTimeout(resolve, 0));
    const post = node.querySelector(".gr-card-moments");
    post.querySelector("summary").click();
    append("还有一张单子。");
    append("\n【账单｜钱包｜余额 ¥12");
    node.querySelector(".grc-eye").click();
    append("3.00｜书店 / −¥22 / 14:20 / 备注：钢笔");
    node.querySelector(".grc-entry summary").click();
    append("｜餐厅 / −¥18 / 15:00 / 备注：午饭】");
    append("\n【私人信件｜林澈｜林澈：明天等你。");
    node.querySelector(".grc-letter-inside summary").click();
    append("｜正文：带上画笔。】\n公式 $x^2$。");
    const open = () => Array.from(node.querySelectorAll("details"), el => el.open);
    const choices = open(), total = node.querySelector(".grc-total").textContent;
    node.querySelector(".grc-eye").click();
    node.querySelector(".grc-entry summary").click();
    append("随后她收起了纸。");
    return {
      choices, total, after: open(), shown: node.querySelector(".grc-total").textContent,
      samePost: node.querySelector(".gr-card-moments") === post,
      portraits: post.querySelectorAll("img").length,
      letter: node.querySelector(".grc-letter-page").textContent
    };
  });
  assert.deepEqual(result.choices, [true, true, false, true]);
  assert.equal(result.total, "••••••");
  assert.deepEqual(result.after, [true, false, false, true]);
  assert.equal(result.shown, "¥123.00");
  assert.equal(result.samePost, true);
  assert.equal(result.portraits, 1);
  assert.match(result.letter, /带上画笔/);
});

test("new drafts, chapter mounts and static reads start with fresh card controls", async t => {
  const page = await openReader(t);
  const states = await page.evaluate(() => {
    const host = document.getElementById("gr-reader-content"), node = host.firstElementChild;
    const source = "【私人信件｜林澈｜正文：明天见。】【账单｜钱包｜余额 ¥30】";
    const show = value => EPhoneNovelPresentation.renderStream(node, value);
    const change = () => {
      node.querySelector("summary").click();
      node.querySelector(".grc-eye").click();
    };
    const state = () => [node.querySelector("details").open, node.querySelector(".grc-total").textContent];
    show(source);
    change();
    show(source.replace("明天", "后天"));
    const newDraft = state();
    change();
    EPhoneNovelCards.bindAvatars(host, async () => {});
    show(source.replace("明天", "后天") + "【便签｜明早｜吃饭】");
    const remounted = state();
    change();
    EPhoneNovelPresentation.render(node, source);
    return [newDraft, remounted, state()];
  });
  assert.deepEqual(states, [[false, "¥30"], [false, "¥30"], [false, "¥30"]]);
});
