// Two isolated mobile installations. Intercept downloads and serve only local files.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const JSZip = require("jszip");
const { chromium } = require("playwright-core");

const root = "http://127.0.0.1:30330/330/";
const dexie = fs.readFileSync(path.join(path.dirname(require.resolve("dexie")), "dexie.min.js"));
const jszip = fs.readFileSync(require.resolve("jszip/dist/jszip.min.js"));
const ready = page => page.waitForFunction(() => window.ephoneAppReady);
const confirm = page => page.locator("#custom-modal-overlay.visible #custom-modal-confirm").click();

async function install(browser, source) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block"
  });
  await context.route("**/*", route => {
    const url = route.request().url();
    if (url.includes("/dexie")) return route.fulfill({ contentType: "application/javascript", body: dexie });
    if (url.includes("/jszip/")) return route.fulfill({ contentType: "application/javascript", body: jszip });
    if (!url.startsWith(root)) return route.abort();
    const file = path.resolve(__dirname, new URL(url).pathname.slice("/330/".length) || "index.html");
    if (!file.startsWith(__dirname + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())
      return route.fulfill({ status: 404 });
    return route.fulfill({ path: file });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(root);
  await ready(page);
  await page.locator("#update-notice-dismiss-btn").click();
  await page.evaluate(async source => {
    const spaces = [
      { id: "default", name: "默认空间" },
      source ? { id: "sea", name: "海边" } : { id: "local", name: "仅本机" },
      { id: "garden", name: "花园" }
    ];
    localStorage.setItem("ephone-persona-spaces-v1", JSON.stringify(spaces));
    const tag = source ? "source" : "target";
    for (const { id } of spaces) {
      if (window.EPHONE_SPACE_ID !== id) await window.EPhoneSpaces.switchSpace(id);
      const name = tag + "-" + id;
      await window.db.chats.put({ id: "same-id", name, settings: {}, history: [] });
      await window.db.memories.put({ id: 21, chatId: "same-id", content: name, timestamp: 7 });
      if (id === "sea") {
        await window.db.chats.put({ id: "read-group", name: "群聊", isGroup: true, members: [], settings: {}, history: [] });
        window.EPhoneGroupReading.write(window.db.chats.db.name, "read-group", { offset: 72, atEnd: false });
        await window.db.memories.bulkPut(Array.from({ length: 130 }, (_, i) =>
          ({ id: 100 + i, chatId: "same-id", content: "batch-" + i, timestamp: 20 + i })));
      }
    }
    if (!source) await window.db.chats.put({ id: "other-chat", name: "保留的聊天", settings: {}, history: [] });
    await window.db.grStories.put({ id: 33, title: tag, settings: {}, chapters: [], lastUpdated: 5 });
    await window.db.worldBooks.put({ id: "same-book", name: tag, content: [] });
    window.showScreen("api-settings-screen");
  }, source);
  return page;
}

async function download(page, option, blob = false) {
  await page.evaluate(() => {
    window.captured = null;
    window.streamSaver = {
      createWriteStream(name) {
        const chunks = [];
        return new WritableStream({
          write(chunk) { chunks.push(chunk); },
          async close() {
            window.captured = { name, bytes: [...new Uint8Array(await new Blob(chunks).arrayBuffer())] };
          }
        });
      }
    };
  });
  await page.locator("#export-data-btn").click();
  await page.locator("#custom-modal-overlay.visible").getByText(option).click();
  const browserDownload = blob && page.waitForEvent("download");
  await confirm(page);
  let name, bytes;
  if (blob) {
    const download = await browserDownload;
    name = download.suggestedFilename();
    bytes = fs.readFileSync(await download.path());
  } else {
    await page.waitForFunction(() => window.captured);
    ({ name, bytes } = await page.evaluate(() => window.captured));
  }
  await confirm(page);
  assert.equal(await page.evaluate(() => window.EPHONE_SPACE_ID), "garden");
  return { name, mimeType: name.endsWith(".zip") ? "application/zip" : "application/json", buffer: Buffer.from(bytes) };
}

async function preview(page, file) {
  await page.evaluate(() => window.showScreen("api-settings-screen"));
  await page.locator("#import-data-input").setInputFiles(file);
  const modal = page.locator("#selective-import-modal.visible");
  await modal.waitFor();
  const all = modal.locator("#select-all-import-types");
  assert.equal(await all.isChecked(), true);
  await all.uncheck();
  assert.equal(await modal.locator("#confirm-merge-import-btn").isDisabled(), true);
  const group = id => modal.locator('[data-backup-space="' + id + '"]');
  for (const id of ["default", "garden", "sea", "shared"]) {
    assert.equal(await group(id).locator(".backup-group-check").isChecked(), false);
  }
  return group;
}

async function selectTable(group, table) {
  const box = group.locator('input[data-table="' + table + '"]');
  if (!await box.isVisible()) await group.locator("details > summary").click();
  await box.check();
}

async function restore(page) {
  await page.locator("#confirm-merge-import-btn").click();
  await confirm(page);
  await page.waitForFunction(() => document.querySelector("#custom-modal-body")?.textContent.includes("刷新"));
  await Promise.all([page.waitForEvent("framenavigated", frame => frame === page.mainFrame()), confirm(page)]);
  await ready(page);
  assert.equal(await page.evaluate(() => window.EPHONE_SPACE_ID), "garden", "restore must keep the active space");
}

async function checkSpace(page, id, chat, memory) {
  const values = await page.evaluate(async id => {
    if (window.EPHONE_SPACE_ID !== id) await window.EPhoneSpaces.switchSpace(id);
    return [(await window.db.chats.get("same-id"))?.name, (await window.db.memories.get(21))?.content];
  }, id);
  assert.deepEqual(values, [chat, memory], id);
}

test("all spaces export together, then ZIP and JSON restore only the selected spaces and tables", async () => {
  const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe" });
  try {
    const source = await install(browser, true);
    const zip = await download(source, /分片导出/);
    const archive = await JSZip.loadAsync(zip.buffer);
    const manifest = JSON.parse(await archive.file("manifest.json").async("string"));
    assert.equal(manifest.type, "ephone-spaces");
    assert.equal(manifest.version, 5);
    assert.deepEqual(manifest.spaces.map(item => item.id).sort(), ["default", "garden", "sea"]);
    assert.equal(manifest.activeSpaceId, "garden");
    assert.equal(Object.hasOwn(manifest.shared, "chats"), false);
    assert.ok(manifest.spaces.every(space => !Object.hasOwn(space.tables, "grStories")));
    const json = await download(source, /智能导出/);
    assert.match(json.name, /\.json$/i);
    const blob = await download(source, /传统导出/, true);
    const streamed = JSON.parse(json.buffer);
    const traditional = JSON.parse(blob.buffer);
    assert.deepEqual(traditional.spaces, streamed.spaces);
    assert.deepEqual(traditional.shared, streamed.shared);
    await source.context().close();

    const target = await install(browser, false);
    const spaces = () => target.evaluate(() => JSON.parse(localStorage.getItem("ephone-persona-spaces-v1")));
    const shared = () => target.evaluate(async () =>
      [(await window.db.grStories.get(33)).title, (await window.db.worldBooks.get("same-book")).name]);
    const groups = await preview(target, zip);
    await groups("sea").locator(".backup-group-check").check();
    await selectTable(groups("garden"), "chats");
    assert.equal((await spaces()).some(space => space.id === "sea"), false, "preview must not add spaces");
    assert.equal(await target.evaluate(() => window.Dexie.exists(window.EPHONE_DB_BASE_NAME + "__space_sea")), false);
    await checkSpace(target, "garden", "target-garden", "target-garden");
    await restore(target);
    assert.deepEqual((await spaces()).map(space => space.name).sort(), ["默认空间", "花园", "仅本机", "海边"].sort());
    assert.deepEqual(await shared(), ["target", "target"]);
    assert.equal(await target.evaluate(async () => (await window.db.chats.get("other-chat"))?.name), "保留的聊天");
    await checkSpace(target, "sea", "source-sea", "source-sea");
    assert.equal(await target.evaluate(() => window.EPhoneGroupReading.read(window.db.chats.db.name, "read-group").offset), 72);
    assert.deepEqual(await target.evaluate(async () => [await window.db.memories.count(),
      (await window.db.memories.get(229))?.content]), [131, "batch-129"]);
    await checkSpace(target, "default", "target-default", "target-default");
    await checkSpace(target, "local", "target-local", "target-local");
    await checkSpace(target, "garden", "source-garden", "target-garden");

    const again = await preview(target, json);
    await selectTable(again("shared"), "grStories");
    await selectTable(again("default"), "chats");
    await restore(target);
    assert.equal((await spaces()).length, 4, "importing twice must not duplicate spaces");
    assert.deepEqual(await shared(), ["source", "target"]);
    await checkSpace(target, "default", "source-default", "target-default");
    await checkSpace(target, "garden", "source-garden", "target-garden");

    const last = await preview(target, blob);
    await selectTable(last("garden"), "chats");
    await target.locator("#backup-replace").check();
    await restore(target);
    assert.equal(await target.evaluate(() => window.db.chats.get("other-chat")), undefined);
    await checkSpace(target, "garden", "source-garden", "target-garden");
    await checkSpace(target, "local", "target-local", "target-local");
    assert.deepEqual(await shared(), ["source", "target"]);
  } finally { await browser.close(); }
});
