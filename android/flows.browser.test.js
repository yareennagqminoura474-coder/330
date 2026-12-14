const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const test = require("node:test");
const JSZip = require("jszip");
const { chromium } = require("playwright-core");

const project = path.resolve(__dirname, "..");
const waitVisible = (page, selector) => page.locator(selector).waitFor({ state: "visible" });

async function backup(parts) {
  const zip = new JSZip();
  for (const [index, data] of parts) zip.file("slice_" + index + ".json", JSON.stringify({ version: 4, type: "slice", data }));
  return zip.generateAsync({ type: "nodebuffer" });
}

test("Android navigation and web ZIP restore use the normal app controls", async () => {
  const app = http.createServer((request, response) => {
    const route = new URL(request.url, "http://localhost").pathname.replace(/^\/330\//, "/");
    const file = path.resolve(project, "." + (route === "/" ? "/index.html" : route));
    if (!file.startsWith(project + path.sep) || !fs.existsSync(file)) return response.writeHead(404).end();
    const type = file.endsWith(".js") ? "application/javascript" : file.endsWith(".css") ? "text/css" : "text/html";
    response.setHeader("Content-Type", type);
    response.end(fs.readFileSync(file));
  });
  await new Promise(resolve => app.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe" });
    const userAgent = await browser.newPage().then(async page => {
      const value = await page.evaluate(() => navigator.userAgent);
      await page.close();
      return value + " EphoneAndroid/1.0.1";
    });
    const origin = "http://127.0.0.1:" + app.address().port;
    const context = await browser.newContext({ userAgent, isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    const dexie = fs.readFileSync(path.join(path.dirname(require.resolve("dexie")), "dexie.min.js"));
    await context.route("**/*", route => {
      const url = route.request().url();
      if (url.startsWith(origin)) return route.continue();
      if (url.includes("/dexie")) return route.fulfill({ contentType: "application/javascript", body: dexie });
      if (url.includes("/jszip/")) return route.fulfill({ contentType: "application/javascript", body: fs.readFileSync(require.resolve("jszip/dist/jszip.min.js")) });
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(origin + "/330/");
    await page.waitForFunction(() => window.ephoneAppReady);
    await page.locator("#update-notice-dismiss-btn").click();
    const back = () => page.evaluate(() => window.EPhoneAndroidNavigation.goBack());
    assert.equal(await back(), false, "system back may leave the app at its desktop");
    await page.evaluate(async () => {
      await window.db.grStories.put({ id: 10, title: "原有小说", settings: {}, lastUpdated: Date.now(), chapters: [{ id: 1, title: "原章", content: "原来已经保存的正文。" }] });
      await window.db.chats.put({ id: "original", name: "原聊天", settings: {}, history: [] });
    });
    await page.evaluate(() => window.openGreenRiverScreen());
    await page.locator("#gr-book-list .gr-book-card").first().click();
    await waitVisible(page, "#gr-reader-screen.active");
    await page.locator("#gr-focus-enter").tap();
    await page.locator("#gr-focus-settings").tap();
    await waitVisible(page, "#gr-focus-panel[open]");
    assert.equal(await back(), true);
    await page.locator("#gr-focus-panel").waitFor({ state: "hidden" });
    await waitVisible(page, "#gr-focus-nav");
    await page.locator("#gr-focus-menu").tap();
    await waitVisible(page, "#gr-sidebar-overlay.visible");
    assert.equal(await back(), true);
    await page.locator("#gr-sidebar-overlay").waitFor({ state: "hidden" });
    assert.equal(await back(), true);
    await waitVisible(page, "#gr-reader-screen.active #gr-focus-enter");
    await page.evaluate(() => window.openChapterList());
    await waitVisible(page, "#gr-sidebar-overlay.visible");
    assert.equal(await back(), true);
    await page.locator("#gr-sidebar-overlay").waitFor({ state: "hidden" });
    await page.locator('#gr-reader-screen [title="设定"]').click();
    await waitVisible(page, "#gr-settings-modal.visible");
    assert.equal(await back(), true);
    await page.locator("#gr-settings-modal").waitFor({ state: "hidden" });
    assert.equal(await back(), true);
    await waitVisible(page, "#green-river-screen.active");
    assert.equal(await back(), true);
    await waitVisible(page, "#home-screen.active");

    await page.evaluate(() => window.showScreen("api-settings-screen"));
    await waitVisible(page, "#android-refresh");
    const check = page.locator("#android-refresh");
    const status = page.locator("#android-update-status");
    const probe = "**/sw.js?check=*";
    await check.click();
    await status.filter({ hasText: "当前已是最新版本" }).waitFor();
    await page.route(probe, route => route.fulfill({ body: 'const CACHE_VERSION = "v9.0.0";' }));
    await page.evaluate(() => { window.savedBusy = window.isPersonaSpaceBusy; window.isPersonaSpaceBusy = () => true; });
    await check.click();
    await status.filter({ hasText: "请等当前任务完成" }).waitFor();
    await page.evaluate(() => { window.isPersonaSpaceBusy = window.savedBusy; });
    await page.unroute(probe);
    await page.route(probe, route => route.abort());
    await check.click();
    await status.filter({ hasText: "暂时无法检查更新" }).waitFor();
    await page.unroute(probe);
    const input = page.locator("#import-data-input");
    assert.match(await input.getAttribute("accept"), /\.zip/);
    const data = [
      [1, { chats: [{ id: "zip-chat", name: "备份聊天", settings: {}, history: [] }] }],
      [2, { grStories: [{ id: 20, title: "备份小说", settings: {}, lastUpdated: Date.now(), chapters: [{ id: 1, title: "第一章", content: "备份里的正文。" }] }] }],
    ];
    await input.setInputFiles({ name: "EPhone-Sliced-Backup.zip", mimeType: "application/octet-stream", buffer: await backup(data.slice().reverse()) });
    await waitVisible(page, "#import-options-modal.visible");
    assert.match(await page.locator("#import-preview-list").innerText(), /绿江小说/);
    assert.equal(await page.evaluate(() => window.db.grStories.get(20)), undefined, "preview does not write records");
    await page.locator("#confirm-selective-import-btn").click();
    await waitVisible(page, "#confirm-merge-import-btn");
    assert.match(await page.locator("#selective-import-modal").innerText(), /绿江小说/);
    await page.locator("#confirm-merge-import-btn").click();
    await waitVisible(page, "#custom-modal-overlay.visible");
    await page.locator("#custom-modal-confirm").click();
    const acknowledge = page.locator("#custom-modal-overlay.visible button", { hasText: "好的" });
    await acknowledge.click();
    await page.waitForFunction(() => document.querySelector("#custom-modal-body")?.textContent.includes("刷新"));
    await Promise.all([page.waitForEvent("framenavigated", frame => frame === page.mainFrame()), acknowledge.click()]);
    await page.waitForFunction(() => window.ephoneAppReady);
    await page.waitForFunction(async () => (await window.db.grStories.get(20))?.title === "备份小说");
    assert.equal(await page.evaluate(async () => (await window.db.grStories.get(10)).title), "原有小说");
    assert.equal(await page.evaluate(async () => (await window.db.chats.get("zip-chat")).name), "备份聊天");
    assert.equal(await page.evaluate(async () => (await window.db.chats.get("original")).name), "原聊天");

    await page.evaluate(() => window.showScreen("api-settings-screen"));
    await input.setInputFiles({
      name: "slice_2.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ type: "slice", version: 4, data: data[1][1] })),
    });
    await waitVisible(page, "#import-options-modal.visible");
    assert.equal(await page.locator("#confirm-full-import-btn").isVisible(), false);
    await page.locator("#cancel-import-options-btn").click();
    await input.setInputFiles({ name: "incomplete.zip", mimeType: "application/zip", buffer: await backup([data[1]]) });
    await waitVisible(page, "#custom-modal-overlay.visible");
    assert.match(await page.locator("#custom-modal-body").innerText(), /备份分片缺失/);
    assert.equal(await page.locator("#import-options-modal").isVisible(), false);
    await page.locator("#custom-modal-confirm").click();
    await page.route(probe, route => route.fulfill({ body: 'const CACHE_VERSION = "v9.0.0";' }));
    page.once("dialog", dialog => dialog.accept());
    await Promise.all([page.waitForURL("**/?appVersion=v9.0.0"), check.click()]);
    await page.waitForFunction(() => window.ephoneAppReady);
    assert.equal(await page.evaluate(async () => (await window.db.grStories.get(20)).title), "备份小说");
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => app.close(resolve));
  }
});
