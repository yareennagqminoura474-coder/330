(() => {
  "use strict";

  // SillyTavern World Info uses a UID-indexed object and gets the book name
  // from the filename. Never include the EPhone backup wrapper or private IDs.
  function toWorldInfo(book) {
    const source = typeof book.content === "string"
      ? (book.content.trim() ? [book.content] : [])
      : book.content;
    if (!Array.isArray(source)) throw new Error("这本世界书的条目格式无法识别。");
    const entries = {};
    source.forEach((item, uid) => {
      const entry = typeof item === "string" ? { content: item } : item;
      if (typeof entry?.content !== "string") throw new Error("第 " + (uid + 1) + " 条缺少正文。");
      const keys = typeof entry.keys === "string" ? entry.keys.split(",") : entry.keys || [];
      const key = keys.filter(k => typeof k === "string" && k.trim());
      // Match the editor's default for older entries without an enabled flag.
      entries[uid] = {
        uid, displayIndex: uid, key, keysecondary: [],
        comment: typeof entry.comment === "string" ? entry.comment : "",
        content: entry.content, disable: entry.enabled === false,
        constant: key.length === 0, vectorized: false, selective: true, selectiveLogic: 0,
        addMemo: false, order: 100, position: 0, ignoreBudget: false,
        excludeRecursion: false, preventRecursion: false, delayUntilRecursion: 0,
        matchPersonaDescription: false, matchCharacterDescription: false,
        matchCharacterPersonality: false, matchCharacterDepthPrompt: false,
        matchScenario: false, matchCreatorNotes: false,
        probability: 100, useProbability: true, depth: 4, outletName: "",
        group: "", groupOverride: false, groupWeight: 100, scanDepth: null,
        caseSensitive: null, matchWholeWords: null, useGroupScoring: null,
        automationId: "", role: 0, sticky: null, cooldown: null, delay: null, triggers: [],
      };
    });
    return { entries };
  }

  function filename(name) {
    const safe = String(name || "").trim().replace(/\.json$/i, "")
      .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, "_").replace(/^[.\s]+/, "");
    // Leave space for .json on both Android and UTF-8 filesystems.
    const stem = Array.from(safe).slice(0, 60).join("").replace(/[.\s]+$/, "") || "世界书";
    const reserved = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(stem);
    return (reserved ? "_" : "") + stem + ".json";
  }

  async function saveBook(book) {
    const name = filename(book.name);
    const blob = new Blob([JSON.stringify(toWorldInfo(book), null, 2)], { type: "application/json" });
    const android = window.EPhoneAndroidDownloads;
    if (android?.connected) {
      await blob.stream().pipeTo(android.createWriteStream(name));
      return;
    }

    const link = document.createElement("a");
    link.download = name;
    link.href = URL.createObjectURL(blob);
    link.hidden = true;
    document.body.appendChild(link);
    try { link.click(); }
    finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    }
  }

  function createButton(book) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "world-book-export-single";
    button.title = "另存为 SillyTavern 世界书 JSON 文件";
    button.setAttribute("aria-label", "导出《" + book.name + "》为酒馆世界书 JSON");
    button.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>导出酒馆版';
    // A long press on the surrounding card deletes the book.
    button.addEventListener("mousedown", event => event.stopPropagation());
    button.addEventListener("touchstart", event => event.stopPropagation(), { passive: true });
    button.addEventListener("click", async event => {
      event.stopPropagation();
      button.disabled = true;
      try { await saveBook(book); }
      catch (error) {
        if (error.message !== "已取消保存") alert("世界书导出失败。" + error.message);
      } finally { button.disabled = false; }
    });
    return button;
  }

  window.EPhoneWorldBookExport = Object.freeze({ createButton, toWorldInfo, filename });
})();
