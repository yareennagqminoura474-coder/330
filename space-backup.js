(() => {
  "use strict";

  const TYPE = "ephone-spaces";
  const VERSION = 5;
  const spaces = () => window.EPhoneSpaces.backup;
  const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const encoder = new TextEncoder();
  const tableNames = personal => spaces().tables(personal).map(t => t.name);
  const partPath = (space, table, part) =>
    (space ? "spaces/" + space.id : "shared") + "/" + table + "/" + part + ".json";

  // Keep the registry separate from the records. Names are display text only,
  // never paths or database names. A missing, empty space still has an entry.
  function header() {
    return { type: TYPE, version: VERSION, timestamp: Date.now(), activeSpaceId: window.EPHONE_SPACE_ID };
  }

  async function eachBatch(db, name, accept) {
    if (!db) return;
    const table = db.table(name);
    let last;
    for (;;) {
      const page = await (last === undefined ? table.orderBy(":id") : table.where(":id").above(last))
        .limit(64).toArray();
      if (!page.length) return;
      last = page.at(-1)[table.schema.primKey.keyPath];
      await accept(page);
      if (page.length < 64) return;
    }
  }

  // ZIP chunks are separate files so the reader can inspect counts, then only
  // decompress the categories a person actually selected. JSON can be streamed
  // with the same traversal, without serializing every space into one string.
  async function serialize(zip, write, progress) {
    const registry = spaces().list();
    const info = header();
    const manifest = { ...info, spaces: [], shared: {} };
    async function group(space) {
      const tables = space ? {} : manifest.shared;
      const label = space?.name || "公共数据";
      progress("正在打包 · " + label);
      if (space) manifest.spaces.push({ ...space, tables });
      if (!zip) await write(space ? '{"id":' + JSON.stringify(space.id) + ',"name":' + JSON.stringify(space.name) + ',"tables":{' : '{');
      await spaces().withDatabase(space?.id ?? "default", false, async db => {
        let first = true;
        const bookmarks = [];
        const names = tableNames(Boolean(space));
        if (space) names.push("groupReading");
        for (const name of names) {
          const counts = tables[name] = [];
          if (!zip) await write((first ? "" : ",") + JSON.stringify(name) + ":[");
          first = false;
          const append = async rows => {
            if (name === "chats") for (const chat of rows) {
              if (!chat.isGroup) continue;
              const position = window.EPhoneGroupReading.read(db.name, chat.id);
              if (plain(position)) bookmarks.push({ id: String(chat.id), position });
            }
            if (zip) zip.file(partPath(space, name, counts.length), encoder.encode(JSON.stringify(rows)), { createFolders: false });
            else await write((counts.length ? "," : "") + JSON.stringify(rows).slice(1, -1));
            counts.push(rows.length);
          };
          if (name === "groupReading") {
            if (bookmarks.length) await append(bookmarks);
          } else await eachBatch(db, name, append);
          if (!zip) await write("]");
        }
      });
      if (!zip) await write(space ? "}}" : "}");
    }
    if (!zip) await write(JSON.stringify(info).slice(0, -1) + ',"spaces":[');
    for (const [i, space] of registry.entries()) {
      if (!zip && i) await write(",");
      await group(space);
    }
    if (!zip) await write('],"shared":');
    await group(null);
    if (JSON.stringify(registry) !== JSON.stringify(spaces().list()))
      throw new Error("空间列表发生变化，请重新导出。");
    if (zip) zip.file("manifest.json", JSON.stringify(manifest));
    else await write("}");
    return registry.length;
  }

  function streamZip(zip, writer) {
    return new Promise((resolve, reject) => {
      const stream = zip.generateInternalStream({ type: "uint8array", streamFiles: true });
      let lastWrite = Promise.resolve();
      stream.on("data", bytes => {
        stream.pause();
        lastWrite = lastWrite.then(() => writer.write(bytes));
        lastWrite.then(() => stream.resume(), reject);
      }).on("end", () => lastWrite.then(resolve, reject)).on("error", reject).resume();
    });
  }

  async function download(format, progress) {
    if (format === "slice" && !window.JSZip) throw new Error("ZIP 组件未加载，请联网刷新或改用 JSON。");
    const zip = format === "slice" ? new window.JSZip() : null;
    const name = "EPhone-All-Spaces-" + new Date().toISOString().slice(0, 10) + (zip ? ".zip" : ".json");
    const native = window.EPhoneAndroidDownloads;
    const stream = native.connected || (format !== "blob" && window.streamSaver);
    const writer = stream ? native.createWriteStream(name).getWriter() : null;
    const parts = [];
    try {
      if (writer) await writer.ready;
      const count = await serialize(zip, chunk => {
        if (writer) return writer.write(encoder.encode(chunk));
        parts.push(chunk);
      }, progress);
      progress("正在保存备份…");
      if (writer) {
        if (zip) await streamZip(zip, writer);
        await writer.close();
      } else {
        const blob = zip ? await zip.generateAsync({ type: "blob", streamFiles: true })
          : new Blob(parts, { type: "application/json" });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      }
      return count;
    } catch (error) {
      if (writer) await writer.abort().catch(() => {});
      throw error;
    } finally { writer?.releaseLock(); }
  }

  function invalid() {
    throw new Error("备份目录不完整、空间重复或数据类型与所属空间不符。请检查原文件。");
  }

  // A group holds only counts and loaders until selection is confirmed.
  function unpack(raw, zip) {
    if (raw.version !== VERSION || raw.type !== TYPE || !Array.isArray(raw.spaces) || !plain(raw.shared)) invalid();
    const ids = new Set();
    function group(space, data) {
      if (!plain(data)) invalid();
      const supported = new Set(tableNames(Boolean(space)));
      if (space) supported.add("groupReading");
      const items = Object.entries(data).map(([name, value]) => {
        if (!supported.has(name) || !Array.isArray(value)) invalid();
        if (!zip) return { name, count: value.length, load: () => value };
        const files = value.map((count, i) => {
          const file = zip.file(partPath(space, name, i));
          if (!file || !Number.isSafeInteger(count) || count <= 0) invalid();
          return file;
        });
        return { name, count: value.reduce((a, b) => a + b, 0), async load() {
          const rows = [];
          for (const [part, file] of files.entries()) {
            const batch = JSON.parse(await file.async("string"));
            if (!Array.isArray(batch) || batch.length !== value[part]) invalid();
            for (const row of batch) rows.push(row);
          }
          return rows;
        } };
      });
      return { space, items };
    }
    const groups = raw.spaces.map(item => {
      if (!plain(item) || typeof item.id !== "string" || !/^[a-zA-Z0-9_-]+$/.test(item.id) ||
          ids.has(item.id) || typeof item.name !== "string" || !item.name.trim()) invalid();
      ids.add(item.id);
      return group({ id: item.id, name: item.name }, item.tables);
    });
    if (!ids.has("default") || !ids.has(raw.activeSpaceId)) invalid();
    groups.push(group(null, raw.shared));
    return { groups, activeSpaceId: raw.activeSpaceId };
  }

  function legacy(backup, mergeOnly) {
    const data = backup?.data ?? backup;
    if (!plain(data)) invalid();
    const current = spaces().list().find(s => s.id === window.EPHONE_SPACE_ID);
    const groups = [current, null].map(space => {
      const items = [];
      for (const name of tableNames(Boolean(space))) {
        if (!Object.hasOwn(data, name) || data[name] == null) continue;
        let rows = data[name];
        if (!Array.isArray(rows)) {
          if (!plain(rows) || !["globalSettings", "apiConfig", "musicLibrary", "qzoneSettings"].includes(name)) invalid();
          rows = [{ ...rows, id: rows.id ?? "main" }];
          if (name === "globalSettings") {
            for (const [alias, id] of [["ephoneImageApiSettings", "image-api"], ["ephoneApiTransportSettings", "api-transport"]]) {
              if (plain(rows[0][alias])) rows.push({ ...rows[0][alias], id });
              delete rows[0][alias];
            }
          }
        }
        items.push({ name, count: rows.length, load: () => rows, legacy: true });
      }
      return { space, items };
    }).filter(group => group.items.length);
    if (!groups.some(group => group.items.some(item => item.count))) throw new Error("未找到此版本可以导入的数据。");
    return { groups, legacy: true, mergeOnly, activeSpaceId: current.id };
  }

  async function read(file) {
    const supported = new Set([...tableNames(true), ...tableNames(false)]);
    const result = await window.EPhoneBackupImport.read(file, supported);
    if (result.backup?.type === TYPE || result.manifest) return unpack(result.backup, result.manifest);
    return legacy(result.backup, result.mergeOnly);
  }

  function syncApiCache(row) {
    for (const [id, field] of [["imgbb-api-key", "imgbbApiKey"], ["imgbb-enabled", "imgbbEnable"],
      ["minimax-group-id", "minimaxGroupId"], ["minimax-api-key", "minimaxApiKey"],
      ["minimax-model", "minimaxModel"], ["catbox-userhash", "catboxUserHash"], ["catbox-enabled", "catboxEnable"]]) {
      if (row?.[field] == null) localStorage.removeItem(id);
      else localStorage.setItem(id, row[field]);
    }
  }

  async function restore(selection, replace, progress) {
    if (!selection.length) throw new Error("请先选择要导入的数据。");
    const jobs = new Map();
    // Finish validation of ALL selected files before the first write. Group
    // shared tables with default since they are in one physical database.
    for (const { space, items } of selection) {
      const id = space?.id ?? "default";
      const schema = new Map(spaces().tables(Boolean(space)).map(t => [t.name, t.schema.primKey]));
      if (space) schema.set("groupReading", { keyPath: "id" });
      if (!jobs.has(id)) jobs.set(id, { space, tables: new Map(), labels: [] });
      const job = jobs.get(id);
      job.labels.push(space?.name || "公共数据");
      progress("正在核对 · " + job.labels.at(-1));
      for (const item of items) {
        const primary = schema.get(item.name);
        if (!primary || job.tables.has(item.name)) invalid();
        const rows = await item.load();
        if (!Array.isArray(rows) || rows.length !== item.count) invalid();
        const ids = new Set();
        for (const row of rows) {
          if (!plain(row)) invalid();
          const key = row[primary.keyPath];
          if (item.legacy && primary.auto && !Object.hasOwn(row, primary.keyPath)) continue;
          if (item.name === "groupReading" && (typeof key !== "string" || !plain(row.position))) invalid();
          if ((typeof key !== "string" && !Number.isFinite(key)) || ids.has(key)) invalid();
          ids.add(key);
        }
        // Keep only a loader for each ZIP entry after validation. Re-open
        // just one space at a time, especially on memory-constrained phones.
        job.tables.set(item.name, item.load);
      }
    }
    const done = [];
    let cacheWarning = false;
    for (const [id, job] of jobs) {
      try {
        progress("正在恢复 · " + job.labels.join("、"));
        const data = new Map();
        for (const [name, load] of job.tables) data.set(name, await load());
        await spaces().withDatabase(id, true, async db => {
          const tables = [...data.keys()].filter(name => name !== "groupReading").map(name => db.table(name));
          let undoRegistration, undoReading;
          const commit = async () => {
            for (const table of tables) {
              if (replace) await table.clear();
              const rows = data.get(table.name);
              if (rows.length) await table.bulkPut(rows);
            }
            if (job.space) undoRegistration = spaces().register(job.space);
            if (data.has("groupReading"))
              undoReading = window.EPhoneGroupReading.restore(db.name, data.get("groupReading"), replace);
          };
          try {
            if (tables.length) await db.transaction("rw", tables, commit);
            else await commit();
          } catch (error) {
            undoReading?.();
            undoRegistration?.();
            throw error;
          }
          done.push(...job.labels);
          if (job.tables.has("apiConfig")) {
            try { syncApiCache(await db.table("apiConfig").get("main")); }
            catch { cacheWarning = true; }
          }
        });
      } catch (error) {
        const partial = done.length ? "已完成 " + done.join("、") + "。其余项目未完成，刷新后请只重试未完成的部分。" : "";
        throw new Error(partial + "未能恢复 " + job.labels.join("、") + "，请检查文件和本机可用空间。", { cause: error });
      }
    }
    return { done, cacheWarning };
  }
  window.EPhoneSpaceBackup = Object.freeze({ download, read, restore });
})();
