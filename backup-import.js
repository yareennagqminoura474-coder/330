(() => {
  "use strict";

  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function addSlice(backup, data, supportedTables) {
    if (backup?.type !== "slice" || !isObject(backup.data)) throw new Error("不是有效的 Ephone 备份分片。");
    for (const [table, rows] of Object.entries(backup.data)) {
      if (!supportedTables.has(table)) continue;
      if (!Array.isArray(rows)) throw new Error("备份分片的数据格式有误。");
      if (!data[table]) data[table] = rows;
      else for (const row of rows) data[table].push(row);
    }
  }

  async function read(file, supportedTables) {
    const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    const zip = /\.zip$/i.test(file.name) || (signature[0] === 0x50 && signature[1] === 0x4b);
    if (!zip) {
      const backup = JSON.parse(await file.text());
      if (backup?.type !== "slice") return { backup };
      const data = Object.create(null);
      addSlice(backup, data, supportedTables);
      if (!Object.keys(data).length) throw new Error("分片里没有此版本可导入的数据。");
      return { backup: { data }, mergeOnly: true };
    }

    if (!window.JSZip) throw new Error("ZIP 读取组件暂未加载，请联网刷新后重试。");
    const archive = await window.JSZip.loadAsync(await file.arrayBuffer());
    const manifest = archive.file("manifest.json");
    if (manifest) return { backup: JSON.parse(await manifest.async("string")), manifest: archive };
    const parts = Object.values(archive.files).flatMap(entry => {
      const match = !entry.dir && /(?:^|\/)slice_([1-9]\d*)\.json$/i.exec(entry.name);
      return match ? [{ entry, index: Number(match[1]) }] : [];
    }).sort((left, right) => left.index - right.index);
    if (!parts.length) throw new Error("ZIP 内未找到 Ephone 的 slice_数字.json 备份分片。");
    if (parts.some((part, position) => part.index !== position + 1)) throw new Error("ZIP 内的备份分片缺失或重复。");

    const data = Object.create(null);
    for (const { entry, index } of parts) {
      try {
        addSlice(JSON.parse(await entry.async("string")), data, supportedTables);
      } catch (error) {
        throw new Error("无法读取备份分片 " + index + "。请重新导出备份。", { cause: error });
      }
    }
    if (!Object.keys(data).length) throw new Error("ZIP 里没有此版本可导入的数据。");
    return { backup: { data }, archive: true };
  }

  window.EPhoneBackupImport = Object.freeze({ read });
})();
