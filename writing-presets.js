(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.EPhoneWritingPresets = api;
})(typeof window === "undefined" ? globalThis : window, function () {
  "use strict";

  function entries(preset) {
    const content = preset?.content;
    const rows = Array.isArray(content) ? content : [content];
    return rows.map(row => typeof row === "string" ? { content: row } : row)
      .filter(row => row && row.enabled !== false && typeof row.content === "string" && row.content.trim());
  }

  function resolve(presets, selectedId) {
    if (!Array.isArray(presets)) return null;
    if (Array.isArray(selectedId)) {
      // The original per-book picker stored several IDs in the user's chosen order.
      for (const id of selectedId) {
        if (typeof id !== "number" && typeof id !== "string") continue;
        const preset = resolve(presets, id);
        if (entries(preset).length) return preset;
      }
      return null;
    }
    // Older settings have no selection. Preserve one usable preset in library order.
    if (selectedId === undefined) {
      return presets.find(preset => preset?.id != null && entries(preset).length) || null;
    }
    if (selectedId === null || selectedId === "") return null;
    return presets.find(preset => preset?.id != null && String(preset.id) === String(selectedId)) || null;
  }

  async function load(table, selectedId) {
    if (Array.isArray(selectedId)) {
      return selectedId.length ? resolve(await table.toArray(), selectedId) : null;
    }
    if (selectedId === undefined) {
      return await table.filter(preset => entries(preset).length > 0).first() || null;
    }
    if (selectedId === null || selectedId === "") return null;
    // Select values are strings, while the library normally uses Dexie's numeric IDs.
    const key = String(selectedId);
    const numeric = Number(key);
    if (Number.isFinite(numeric) && String(numeric) === key) {
      const preset = await table.get(numeric);
      if (preset) return preset;
    }
    return await table.get(key) || null;
  }

  function bookSelection(settings = {}) {
    if (settings.writingPresetId !== undefined) return settings.writingPresetId;
    if (Array.isArray(settings.presetIds)) return settings.presetIds;
  }

  return { entries, resolve, load, bookSelection };
});
