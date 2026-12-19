const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { chromium } = require("playwright-core");
const vm = require("node:vm");

const root = "http://127.0.0.1:30330/330/";
const dexie = fs.readFileSync(path.join(path.dirname(require.resolve("dexie")), "dexie.min.js"));
const books = [
  { id: "private-first", name: "海边日记", categoryId: 7, privateNote: "private-book-note", content: [
    { keys: ["灯塔", "海岸"], comment: "海岛", content: "潮声。\n第二行 🌊", enabled: true, local: "private-entry-note" },
    { keys: ["旧港"], comment: "旧条目", content: "已经停用", enabled: false },
    { keys: [], comment: "背景", content: "一年四季都吹风。" }
  ] },
  { id: "private-second", name: "远山", content: [
    { keys: ["山谷"], comment: "长条目", content: "山中有云。".repeat(4000) }
  ] }
];

test("plain-text and empty books use valid World Info data and safe JSON filenames", () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "world-book-export.js"), "utf8"), { window });
  const { toWorldInfo, filename } = window.EPhoneWorldBookExport;
  const legacy = toWorldInfo({ content: "旧版正文\n{{user}}" }).entries[0];
  assert.equal(legacy.content, "旧版正文\n{{user}}");
  assert.equal(legacy.constant, true);
  assert.equal(legacy.disable, false);
  assert.equal(Object.keys(toWorldInfo({ content: [] }).entries).length, 0);
  assert.equal(filename("第一册/地图:北岸.JSON"), "第一册_地图_北岸.json");
  assert.equal(filename("..."), "世界书.json");
  assert.equal(filename("CON"), "_CON.json");
  const longName = filename("🌊".repeat(200));
  assert.ok(longName.endsWith(".json") && longName.length <= 180 && Buffer.byteLength(longName) <= 255);
});

function checkBook(name, bytes, book) {
  assert.equal(name, book.name + ".json");
  const raw = bytes.toString("utf8");
  assert.doesNotMatch(raw, /private-|categoryId|privateNote/);
  const data = JSON.parse(raw);
  assert.deepEqual(Object.keys(data), ["entries"]);
  assert.equal(Array.isArray(data.entries), false);
  assert.deepEqual(Object.keys(data.entries), book.content.map((_, i) => String(i)));
  book.content.forEach((source, i) => {
    const { uid, key, comment, content, disable, constant } = data.entries[i];
    assert.deepEqual({ uid, key, comment, content, disable, constant }, {
      uid: i, key: source.keys, comment: source.comment, content: source.content,
      disable: source.enabled === false, constant: source.keys.length === 0
    });
  });
}

test("single World Info downloads from all books and categories on mobile and Android", async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
  try {
    const page = await browser.newPage({
      viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, serviceWorkers: "block"
    });
    page.setDefaultTimeout(15000);
    await page.route("**/*", route => {
      const url = route.request().url();
      if (url.includes("/dexie/")) return route.fulfill({ contentType: "application/javascript", body: dexie });
      if (!url.startsWith(root)) return route.abort();
      const file = path.resolve(__dirname, new URL(url).pathname.slice("/330/".length) || "index.html");
      if (!file.startsWith(__dirname + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())
        return route.fulfill({ status: 404 });
      return route.fulfill({ path: file });
    });
    await page.goto(root);
    await page.waitForFunction(() => window.ephoneAppReady);
    await page.locator("#update-notice-dismiss-btn").tap();
    await page.evaluate(async books => {
      await window.db.worldBookCategories.put({ id: 7, name: "海岛分类" });
      await window.db.worldBooks.bulkPut(books);
      window.showScreen("world-book-screen");
    }, books);
    const card = book => page.locator("#world-book-content-container .world-book-card:visible").filter({ hasText: book.name });
    const button = book => card(book).locator(".world-book-export-single");
    const checkList = async () => {
      assert.equal(await page.locator("#world-book-screen.active").count(), 1);
      assert.equal(await page.locator("#world-book-editor-screen.active, #custom-modal-overlay.visible").count(), 0);
    };
    for (const tab of ["全部", "海岛分类"]) {
      await page.locator("#world-book-tabs").getByText(tab, { exact: true }).tap();
      const target = button(books[0]);
      await target.waitFor();
      const bounds = await target.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 360);
      // Long-press delete on the surrounding card fires after 500 ms.
      const touch = tab === "全部";
      await target.dispatchEvent(touch ? "touchstart" : "mousedown");
      await page.waitForTimeout(600);
      await checkList();
      await target.dispatchEvent(touch ? "touchend" : "mouseup");
      const [download] = await Promise.all([page.waitForEvent("download"), target.tap()]);
      checkBook(download.suggestedFilename(), fs.readFileSync(await download.path()), books[0]);
      await checkList();
    }

    // Exercise the real bridge with only the Android file picker replaced.
    await page.evaluate(() => {
      const { port1, port2 } = new MessageChannel();
      window.savedMessages = [];
      port1.onmessage = ({ data }) => {
        window.savedMessages.push(JSON.parse(data));
        port1.postMessage("ok");
      };
      window.dispatchEvent(new MessageEvent("message", { data: "ephone.android.download", ports: [port2] }));
    });
    await page.locator("#world-book-tabs").getByText("全部", { exact: true }).tap();
    await button(books[1]).tap();
    await page.waitForFunction(() => window.savedMessages.at(-1)?.type === "close");
    const messages = await page.evaluate(() => window.savedMessages);
    assert.equal(messages[0].type, "open");
    const chunks = messages.slice(1, -1);
    assert.ok(chunks.length > 1 && chunks.every(chunk => chunk.type === "chunk"));
    checkBook(messages[0].name, Buffer.concat(chunks.map(chunk => Buffer.from(chunk.content, "base64"))), books[1]);
    await checkList();
    assert.deepEqual(await page.evaluate(() => window.db.worldBooks.toArray()), books);
    await card(books[0]).locator(".card-title").tap();
    await page.locator("#world-book-editor-screen.active").waitFor();
  } finally {
    await browser.close();
  }
});
