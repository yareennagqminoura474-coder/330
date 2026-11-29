const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { chromium } = require("playwright-core");
(async () => {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = path.resolve(__dirname, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(__dirname + path.sep) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.setHeader("Content-Type", file.endsWith(".js") ? "application/javascript" : file.endsWith(".css") ? "text/css" : "text/html");
    res.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 840 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    const errors = [], network = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
      const url = route.request().url();
      if (url.includes("script-network-probe")) network.push(url);
      if (url.startsWith(origin)) return route.continue();
      if (url.includes("unpkg.com/dexie")) return route.fulfill({ contentType: "application/javascript", body: fs.readFileSync(path.join(path.dirname(require.resolve("dexie")), "dexie.min.js"), "utf8") });
      return route.abort();
    });
    const get = id => page.locator("#script-library-" + id);
    const ready = async () => {
      await page.goto(origin, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => window.ephoneAppReady);
    };
    const open = async () => {
      await page.evaluate(() => window.showScreen("api-settings-screen"));
      await get("open").click();
      await get("dialog").waitFor({ state: "visible" });
    };
    const waitStatus = async text => page.waitForFunction(value => document.getElementById("script-library-list").textContent.includes(value), text);
    const fixture = {
      type: "script", id: "isolated-counter", name: "计数测试", enabled: true, info: "Y",
      button: { enabled: true, buttons: [{ name: "加一", visible: true }] }, data: { count: 1 }, export_with: { data: true, button: true },
      content: [
        'eventOn(getButtonEvent("加一"), async () => {',
        '  const opts = { type: "script", script_id: getScriptId() };',
        '  const vars = getVariables(opts);',
        '  vars.count++;',
        '  replaceVariables(vars, opts);',
        '  console.log("计数", vars.count);',
        '  try { await fetch("https://script-network-probe.invalid/"); console.error("意外发起请求"); }',
        '  catch { console.log("网络已隔离"); }',
        '  try { indexedDB.open("probe"); console.error("意外访问储存"); }',
        '  catch { console.log("储存已隔离"); }',
        '});',
      ].join("\r\n"),
    };
    async function importData(value) {
      await get("file").setInputFiles({ name: "script.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(value)) });
      await page.waitForFunction(() => document.getElementById("script-library-status").textContent.includes("已导入"));
    }
    await ready();
    await page.locator("#update-notice-dismiss-btn").click();
    await open();
    await importData({ type: "folder", name: "测试分组", scripts: [fixture] });
    await waitStatus("已停用");
    assert.match(await get("list").textContent(), /测试分组/);
    await get("list").getByRole("checkbox", { name: "启用 计数测试" }).check();
    await waitStatus("运行中");
    await get("tools").getByRole("button", { name: "加一" }).click();
    await get("list").getByRole("button", { name: "编辑" }).click();
    await page.waitForFunction(() => /计数 2[\s\S]*网络已隔离[\s\S]*储存已隔离/.test(document.getElementById("script-library-logs").textContent));
    assert.deepEqual(network, []);
    const data = await page.evaluate(async key => {
      const db = await new Promise((resolve, reject) => { const r = indexedDB.open("ephone-local-script-library"); r.onsuccess = () => resolve(r.result); r.onerror = reject; });
      try {
        const records = await new Promise(resolve => { const r = db.transaction("scripts").objectStore("scripts").getAll(); r.onsuccess = () => resolve(r.result); });
        return records.find(r => r.scriptId === key);
      } finally { db.close(); }
    }, fixture.id);
    assert.equal(data.content, fixture.content);
    assert.equal(data.data.count, 2);
    await get("cancel").click();
    const downloaded = page.waitForEvent("download");
    await get("list").getByRole("button", { name: "导出" }).click();
    const result = JSON.parse(fs.readFileSync(await (await downloaded).path(), "utf8"));
    assert.equal(result.content, fixture.content);
    assert.equal(result.data.count, 2);
    await ready();
    await open();
    await waitStatus("运行中");
    await get("tools").getByRole("button", { name: "加一" }).click();
    await get("list").getByRole("button", { name: "编辑" }).click();
    await page.waitForFunction(() => document.getElementById("script-library-logs").textContent.includes("计数 3"));
    await get("cancel").click();
    await get("list").getByRole("checkbox", { name: "启用 计数测试" }).uncheck();
    await waitStatus("已停用");
    assert.equal(await get("tools").isHidden(), true);

    await get("close").click();
    await page.evaluate(async () => {
      const settings = { aiPersona: "测试角色", aiAvatar: "", maxMemory: 20 };
      for (const [id, name] of [["script-scope-a", "脚本聊天甲"], ["script-scope-b", "脚本聊天乙"]])
        await window.db.chats.put({ id, name, isGroup: false, avatar: "", settings, history: [] });
    });
    await ready();
    async function enterChat(id) {
      await page.evaluate(() => window.showScreen("chat-list-screen"));
      await page.locator('.chat-list-item[data-chat-id="' + id + '"]').click();
      await page.waitForSelector("#chat-interface-screen.active");
    }
    await enterChat("script-scope-a");
    await page.locator("#chat-settings-btn").click();
    await get("open-chat").click();
    await get("list").getByRole("button", { name: "编辑" }).click();
    await get("scope").selectOption("chat");
    await get("editor").getByRole("button", { name: "保存" }).click();
    await get("list").getByRole("checkbox", { name: "启用 计数测试" }).check();
    await waitStatus("运行中");
    await get("close").click();
    await enterChat("script-scope-b");
    await get("chat-tools").waitFor({ state: "hidden" });
    await enterChat("script-scope-a");
    await get("chat-tools").getByRole("button", { name: "加一" }).waitFor();
    await open();

    const originalPath = process.env.EPHONE_SCRIPT_IMPORT_CHECK;
    if (originalPath) {
      const original = JSON.parse(fs.readFileSync(originalPath, "utf8"));
      await get("file").setInputFiles(originalPath);
      const imported = get("list").locator("article").filter({ hasText: original.name });
      await imported.waitFor();
      assert.equal(await imported.getByRole("checkbox").isChecked(), false);
      const preserved = await page.evaluate(async id => {
        const db = await new Promise(resolve => { const r = indexedDB.open("ephone-local-script-library"); r.onsuccess = () => resolve(r.result); });
        try {
          const rows = await new Promise(resolve => { const r = db.transaction("scripts").objectStore("scripts").getAll(); r.onsuccess = () => resolve(r.result); });
          return rows.find(row => row.scriptId === id)?.content;
        } finally { db.close(); }
      }, original.id);
      assert.equal(preserved, original.content);
    }

    await get("file").setInputFiles({ name: "超时测试.js", mimeType: "text/javascript", buffer: Buffer.from("while (true) {}") });
    await get("list").getByRole("checkbox", { name: "启用 超时测试" }).check();
    await waitStatus("运行失败");
    await get("list").locator("article").filter({ hasText: "超时测试" }).getByRole("button", { name: "编辑" }).click();
    assert.match(await get("logs").textContent(), /脚本启动超时/);
    assert.deepEqual(errors, []);
    console.log("PASS: mobile script import preserves code, startup toggle, persisted own variables, buttons/logs, network/storage isolation, and timeout with responsive UI");
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
