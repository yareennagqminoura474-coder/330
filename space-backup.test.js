const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs"), vm = require("node:vm");
require("fake-indexeddb/auto");
const Dexie = require("dexie"), JSZip = require("jszip");

async function fixture(t) {
  const base = "space-backup-" + crypto.randomUUID();
  const db = new Dexie(base);
  db.version(1).stores({ chats: "&id", characterWallets: "&key", memories: "++id", grStories: "++id", globalSettings: "&id" });
  await db.open();
  t.after(async () => {
    db.close();
    for (const name of await Dexie.getDatabaseNames()) if (name.startsWith(base)) await Dexie.delete(name);
  });
  const registry = "ephone-persona-spaces-v1";
  const storage = new Map();
  const localStorage = {
    get length() { return storage.size; }, key: i => [...storage.keys()][i],
    getItem: k => storage.get(k) ?? null, removeItem: k => storage.delete(k),
    setItem(k, v) { if (this.block === k) throw new Error("quota"); storage.set(k, v); }
  };
  const window = { Dexie, JSZip, EPHONE_DB_BASE_NAME: base };
  const context = vm.createContext({ window, structuredClone, console, localStorage, TextEncoder, ArrayBuffer, Uint8Array, document: { addEventListener() {} } });
  for (const name of ["persona-spaces", "group-reading", "backup-import", "space-backup"])
    vm.runInContext(fs.readFileSync(name + ".js", "utf8"), context);
  window.EPhoneSpaces.bindDatabases(db, db, "default");
  const read = data => window.EPhoneSpaceBackup.read(new File([JSON.stringify(data)], "test.json"));
  const restore = (groups, replace = false) => window.EPhoneSpaceBackup.restore(groups, replace, () => {});
  return { window, db, registry, localStorage, read, restore, base };
}

function sample() {
  return { type: "ephone-spaces", version: 5, activeSpaceId: "default",
    spaces: [
      { id: "default", name: "默认空间", tables: { chats: [{ id: "same", name: "import" }] } },
      { id: "garden", name: "花园", tables: { chats: [{ id: "same", name: "garden" }] } }
    ], shared: { grStories: [{ id: 10, title: "book" }] } };
}

test("bad directories or records cannot overwrite an earlier valid space", async t => {
  const { db, read, restore, localStorage, registry } = await fixture(t);
  await db.chats.put({ id: "same", name: "local" });
  for (const corrupt of [
    data => { data.spaces[1].id = "default"; },
    data => { data.spaces[1].id = "../garden"; },
    data => { data.shared.chats = []; },
    data => { data.spaces[1].tables.globalSettings = []; },
    data => { data.spaces[1].tables.chats.push({ id: "same" }); },
    data => { data.shared.grStories = [{ title: "missing ID" }]; },
    data => { data.spaces[1].tables.characterWallets = [{ id: 1 }]; }
  ]) {
    const data = sample();
    corrupt(data);
    await assert.rejects(async () => restore((await read(data)).groups, true), /备份目录/);
    assert.equal((await db.chats.get("same")).name, "local");
    assert.equal(localStorage.getItem(registry), null);
  }
});

test("ZIP checks every listed part and validates selected counts before writing", async t => {
  const { db, window, restore } = await fixture(t);
  const data = sample();
  const zip = new JSZip();
  data.spaces[0].tables.chats = [1];
  data.spaces[1].tables.chats = [2];
  data.shared = {};
  zip.file("manifest.json", JSON.stringify(data));
  zip.file("spaces/default/chats/0.json", '[{"id":"first"}]');
  const load = async () => window.EPhoneSpaceBackup.read(new File([await zip.generateAsync({ type: "uint8array" })], "test.zip"));
  await assert.rejects(load, /备份目录/);
  zip.file("spaces/garden/chats/0.json", '[{"id":"short"}]');
  const backup = await load();
  await assert.rejects(() => restore(backup.groups, true), /备份目录/);
  assert.equal(await db.chats.count(), 0);
  await restore([backup.groups[0]]);
  assert.equal(await db.chats.count(), 1);
});

test("failed registration rolls back database writes and does not change the current space", async t => {
  const { db, read, restore, window, localStorage, registry } = await fixture(t);
  const { groups } = await read(sample());
  localStorage.block = registry;
  await assert.rejects(() => restore([groups[1]]), /未能恢复/);
  assert.equal(localStorage.getItem(registry), null);
  await window.EPhoneSpaces.backup.withDatabase("garden", false, async dst => assert.equal(await dst.chats.count(), 0));
  assert.equal(window.EPHONE_SPACE_ID, "default");
  assert.equal(await db.chats.count(), 0);
  localStorage.block = null;
  await restore([groups[1]]);
  assert.equal(JSON.parse(localStorage.getItem(registry))[1].name, "花园");
});

test("legacy JSON and shared settings respect actual database boundaries", async t => {
  const { db, read, restore, window, base, localStorage, registry } = await fixture(t);
  const other = new Dexie(base + "__space_other");
  other.version(1).stores({ chats: "&id", grStories: "++id", globalSettings: "&id" });
  await other.open();
  t.after(() => other.close());
  localStorage.setItem(registry, JSON.stringify([{ id: "other", name: "另一空间" }]));
  window.EPHONE_SPACE_ID = "other";
  window.EPhoneSpaces.bindDatabases(other, db, "other");
  await db.chats.put({ id: "same", name: "keep" });
  const legacy = await read({ chats: [{ id: "same", name: "restored" }], globalSettings: { flag: true }, grStories: [{ id: 10 }] });
  await restore(legacy.groups, true);
  assert.equal((await other.chats.get("same")).name, "restored");
  assert.equal((await db.chats.get("same")).name, "keep");
  assert.equal((await db.globalSettings.get("main")).flag, true);
  assert.equal(await db.grStories.count(), 1);
  assert.equal(await other.grStories.count(), 0);
  const flat = await read({ version: 3, data: { grStories: [{ id: 11 }] } });
  await restore(flat.groups);
  assert.equal(await db.grStories.count(), 2);
  other.close();
});

test("empty spaces survive and group reading positions never cross between spaces", async t => {
  const { read, restore, window, base, localStorage, registry } = await fixture(t);
  const bookmarks = window.EPhoneGroupReading;
  bookmarks.write(base, 1, { offset: 10 });
  bookmarks.write(base + "__space_garden", 1, { offset: 20 });
  const data = sample();
  data.spaces[0].tables = { groupReading: [{ id: "new", position: { offset: 31 } }] };
  data.spaces[1].tables = {};
  await restore((await read(data)).groups, true);
  assert.equal(bookmarks.read(base, 1), null);
  assert.equal(bookmarks.read(base, "new").offset, 31);
  assert.equal(bookmarks.read(base + "__space_garden", 1).offset, 20);
  assert.equal(JSON.parse(localStorage.getItem(registry)).length, 2);
});
