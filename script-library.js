(function (root) {
  "use strict";
  const get = id => document.getElementById("script-library-" + id);
  const records = new Map(), runs = new Map(), logs = new Map();
  const maxSource = 10 * 1024 * 1024;
  const newKey = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  let editorVariables;
  let db, queue = Promise.resolve(), readContext = () => ({}), context = {}, editing = null, initialized;
  const currentContext = () => {
    const source = readContext();
    return { space: String(source.space || "default"), chatId: source.chatId == null ? null : String(source.chatId) };
  };
  const eligible = (record) => !record.scope ||
    (record.scope.space === context.space && (record.scope.chatId == null || record.scope.chatId === context.chatId));
  const buttonList = value => Array.isArray(value) ? value.slice(0, 24).flatMap(button => {
    if (typeof button?.name !== "string") return [];
    const name = button.name.trim().slice(0, 60);
    return name ? [{ name, visible: button.visible !== false }] : [];
  }) : [];
  function parseImport(text, filename) {
    const newRecord = (source, folder = "") => {
      if (!source || source.type !== "script" || typeof source.content !== "string" || !source.content.trim())
        throw new TypeError("文件缺少有效的脚本源码。");
      const key = newKey();
      return { key, scriptId: typeof source.id === "string" && source.id ? source.id : key,
        name: String(source.name || "未命名脚本").slice(0, 100), content: source.content,
        info: typeof source.info === "string" ? source.info : "", folder,
        enabled: false, scope: null, buttonEnabled: source.button?.enabled !== false, buttons: buttonList(source.button?.buttons),
        data: source.data && typeof source.data === "object" && !Array.isArray(source.data) ? source.data : {},
        exportWith: { data: source.export_with?.data !== false, button: source.export_with?.button !== false } };
    };
    if (/\.js$/i.test(filename)) return [newRecord({ type: "script", name: filename.slice(0, -3), content: text })];
    const data = JSON.parse(text.replace(/^\uFEFF/, ""));
    const nodes = Array.isArray(data) ? data : [data];
    const unpack = (node, folder) => node?.type === "folder" && Array.isArray(node.scripts)
      ? node.scripts.flatMap(child => unpack(child, String(node.name || "脚本分组").slice(0, 100)))
      : newRecord(node, folder);
    const found = nodes.flatMap(node => unpack(node, ""));
    if (!found.length) throw new Error("这个文件里没有脚本。");
    return found;
  }
  function openStorage() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("ephone-local-script-library", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("scripts", { keyPath: "key" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  function operation(mode, callback) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("scripts", mode);
      const request = callback(transaction.objectStore("scripts"));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onabort = () => reject(transaction.error || new Error("无法更新脚本库。"));
    });
  }
  function enqueue(work) {
    queue = queue.catch(() => {}).then(work);
    return queue;
  }
  function report(error) { get("status").textContent = error?.message || String(error); }
  function automate(work) { return (...args) => Promise.resolve().then(() => work(...args)).catch(report); }
  function setStatus(message) { get("status").textContent = message; }
  function button(label, action) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "settings-mini-btn";
    node.textContent = label;
    node.onclick = automate(action);
    return node;
  }
  function stop(key) {
    runs.get(key)?.sandbox?.close();
    runs.delete(key);
  }
  function appendLog(key, value) {
    if (typeof value !== "string") return;
    const entries = logs.get(key) || [];
    entries.push(new Date().toLocaleTimeString() + " " + value.slice(0, 1200));
    while (entries.length > 60) entries.shift();
    logs.set(key, entries);
    if (editing === key) get("logs").textContent = entries.join("\n");
  }
  function start(record) {
    const run = { phase: "启动中", buttons: record.buttons, rateAt: Date.now(), count: 0 };
    runs.set(record.key, run);
    const fail = text => {
      appendLog(record.key, text);
      run.phase = "运行失败";
      run.sandbox?.close();
      renderRun(record.key);
    };
    run.sandbox = root.EPhoneScriptSandbox.create({
      id: record.scriptId, variables: record.data, buttons: record.buttons, content: record.content, context
    }, data => {
      if (runs.get(record.key) !== run || run.phase === "运行失败") return;
      if (Date.now() - run.rateAt >= 1000) { run.rateAt = Date.now(); run.count = 0; }
      if (++run.count > 160) { fail("脚本更新过于频繁，已停止。"); return; }
      if (data.type === "ready") {
        run.phase = "运行中";
        renderRun(record.key);
      } else if (data.type === "error") {
        if (run.phase === "启动中" || data.fatal) fail(data.text);
        else appendLog(record.key, data.text);
      } else if (data.type === "log") appendLog(record.key, data.text);
      else if (data.type === "buttons") {
        run.buttons = buttonList(data.buttons);
        renderButtons();
      } else if (data.type === "variables" && typeof data.json === "string" && data.json.length <= 256000) {
        void enqueue(async () => {
          if (runs.get(record.key) !== run || !records.has(record.key)) return;
          const value = JSON.parse(data.json);
          if (!value || typeof value !== "object" || Array.isArray(value)) return;
          const next = { ...records.get(record.key), data: value };
          await operation("readwrite", store => store.put(next));
          records.set(record.key, next);
        }).catch(error => appendLog(record.key, "保存变量失败。 " + error.message));
      }
    });
  }
  function refreshContext() {
    if (!db) return;
    const next = currentContext();
    const changed = next.space !== context.space || next.chatId !== context.chatId;
    context = next;
    for (const record of records.values()) {
      if (!record.enabled || !eligible(record)) stop(record.key);
      else if (!runs.has(record.key)) start(record);
      else if (changed && runs.get(record.key).phase === "运行中") {
        runs.get(record.key).sandbox.emit("ephone:chat_changed", context, context);
      }
    }
    renderButtons();
  }
  function status(record) {
    if (!record.enabled) return "已停用";
    if (!eligible(record)) return "等待进入绑定范围";
    return runs.get(record.key)?.phase || "等待启动";
  }
  function renderRun(id) {
    const node = [...get("list").querySelectorAll("[data-script-status]")].find(element => element.dataset.scriptStatus === id);
    if (node) node.textContent = status(records.get(id));
    renderButtons();
  }
  function renderButtons() {
    for (const area of [get("tools"), get("chat-tools")]) {
      const entries = [];
      if (area !== get("chat-tools") || context.chatId) for (const record of records.values()) {
        const run = runs.get(record.key);
        if (run?.phase !== "运行中" || !record.buttonEnabled) continue;
        for (const item of run.buttons) if (item.visible) entries.push(button(item.name, () =>
          run.sandbox.emit("script:button:" + item.name, undefined, context)));
      }
      area.replaceChildren(...entries);
      area.hidden = !entries.length;
    }
  }
  const scopeLabel = scope => !scope ? "全局" : scope.chatId ? "指定聊天" : "指定空间";
  function renderList() {
    const list = get("list");
    list.replaceChildren();
    for (const record of records.values()) {
      const article = document.createElement("article"), line = document.createElement("div");
      const title = document.createElement("strong"), meta = document.createElement("small"), toggle = document.createElement("input"), state = document.createElement("span");
      title.textContent = record.name;
      meta.textContent = [record.folder, scopeLabel(record.scope)].filter(Boolean).join(" · ");
      state.dataset.scriptStatus = record.key;
      state.textContent = status(record);
      toggle.type = "checkbox";
      toggle.checked = record.enabled;
      toggle.setAttribute("aria-label", "启用 " + record.name);
      toggle.onchange = automate(async () => {
        const enabled = toggle.checked;
        try { await change(record.key, saved => ({ ...saved, enabled })); }
        finally { renderList(); }
      });
      line.className = "script-library-row";
      line.append(title, toggle);
      article.append(line, meta, state);
      const actions = document.createElement("div");
      actions.className = "script-library-actions";
      actions.append(button("编辑", () => edit(record.key)), button("导出", () => exportScript(record.key)));
      if (record.enabled && eligible(record)) actions.append(button("重启", () => {
        stop(record.key);
        refreshContext();
        renderList();
      }));
      article.append(actions);
      list.append(article);
    }
    if (!records.size) {
      const empty = document.createElement("p");
      empty.textContent = "还没有脚本，可导入文件或新建脚本。";
      list.append(empty);
    }
  }
  async function change(key, update) {
    await enqueue(async () => {
      const latest = records.get(key);
      if (!latest) return;
      const next = update(latest);
      await operation("readwrite", store => store.put(next));
      stop(key);
      records.set(key, next);
    });
    refreshContext();
  }
  function edit(key = null) {
    editing = key;
    const row = records.get(key);
    get("name").value = row?.name || "";
    get("description").value = row?.info || "";
    get("source").value = row?.content || 'eventOn(getButtonEvent("计数"), () => {\n  const options = { type: "script" };\n  const data = getVariables(options);\n  data.count = (data.count || 0) + 1;\n  replaceVariables(data, options);\n  console.log("已点击", data.count, "次");\n});';
    get("buttons").value = row ? row.buttons.map(item => item.name).join("\n") : "计数";
    get("buttons-enabled").checked = row?.buttonEnabled !== false;
    get("scope").value = "keep";
    get("scope").options[0].textContent = "保持范围（" + scopeLabel(row?.scope) + "）";
    editorVariables = JSON.stringify(row?.data || {}, null, 2);
    get("data").value = editorVariables;
    get("export-variables").checked = row?.exportWith?.data !== false;
    get("export-buttons").checked = row?.exportWith?.button !== false;
    get("scope").querySelector('[value="chat"]').disabled = !context.chatId;
    get("logs").textContent = (logs.get(key) || []).join("\n");
    get("delete").hidden = !row;
    get("editor").hidden = false;
    get("name").focus();
  }
  async function saveEditor(event) {
    event.preventDefault();
    const original = records.get(editing)?.content;
    const source = get("source").value;
    const content = original?.replace(/\r\n?/g, "\n") === source ? original : source;
    const fields = { name: get("name").value.trim(), info: get("description").value,
      content, buttons: buttonList(get("buttons").value.split(/\r?\n/).map(name => ({ name }))),
      buttonEnabled: get("buttons-enabled").checked };
    if (get("data").value !== editorVariables) {
      const json = get("data").value;
      const variables = JSON.parse(json);
      if (!variables || typeof variables !== "object" || Array.isArray(variables)) throw new Error("脚本变量必须是 JSON 对象。");
      if (json.length > 256000) throw new Error("脚本变量超过 25 万字符。");
      fields.data = variables;
    }
    fields.exportWith = { data: get("export-variables").checked, button: get("export-buttons").checked };
    if (!fields.name || !fields.content.trim()) throw new Error("请填写脚本名称和源码。");
    if (new Blob([fields.content]).size > maxSource) throw new Error("单个脚本最多 10 MB。");
    const value = get("scope").value, before = editing;
    const desired = value === "global" ? null : value === "space" ? { space: context.space, chatId: null } : { ...context };
    if (value === "chat" && !desired.chatId) throw new Error("没有打开聊天，无法绑定。");
    if (before) {
      await change(before, row => ({ ...row, ...fields, scope: value === "keep" ? row.scope : desired,
        buttons: fields.buttons.map(item => ({ ...item, visible: row.buttons.find(old => old.name === item.name)?.visible ?? true })) }));
    } else {
      const key = newKey(), row = { data: {}, ...fields, key, scriptId: key, enabled: false,
        scope: value === "keep" ? null : desired };
      await enqueue(async () => { await operation("readwrite", store => store.put(row)); records.set(key, row); });
    }
    get("editor").hidden = true;
    renderList();
    setStatus("脚本已保存。");
  }
  async function importFile(file) {
    if (!file) return;
    if (file.size > maxSource) throw new Error("单个导入文件最多 10 MB。");
    const found = parseImport(await file.text(), file.name);
    await enqueue(async () => {
      await operation("readwrite", store => { for (const row of found) store.put(row); });
      for (const row of found) records.set(row.key, row);
    });
    renderList();
    setStatus("已导入 " + found.length + " 个脚本，可在列表中启用。");
  }
  function exportScript(key) {
    const row = records.get(key);
    if (!row) return;
    const data = { type: "script", id: row.scriptId, name: row.name, enabled: row.enabled, content: row.content, info: row.info,
      button: row.exportWith.button ? { enabled: row.buttonEnabled, buttons: row.buttons } : { enabled: false, buttons: [] },
      data: row.exportWith.data ? row.data : {}, export_with: row.exportWith };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = row.name.replace(/[\\/:*?"<>|]/g, "_") + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function mount() {
    for (const id of ["open", "open-chat"]) get(id).onclick = automate(async () => {
      await initialized;
      refreshContext();
      renderList();
      get("dialog").showModal();
    });
    get("close").onclick = () => get("dialog").close();
    get("dialog").onclose = () => { get("editor").hidden = true; editing = null; };
    get("cancel").onclick = () => { get("editor").hidden = true; editing = null; };
    get("new").onclick = () => edit();
    get("file").onchange = automate(event => {
      const file = event.target.files[0];
      event.target.value = "";
      return importFile(file);
    });
    get("editor").onsubmit = automate(saveEditor);
    get("delete").onclick = automate(async () => {
      const key = editing, record = records.get(key);
      if (!record || !root.confirm("删除脚本「" + record.name + "」？")) return;
      await enqueue(async () => { await operation("readwrite", store => store.delete(key)); stop(key); records.delete(key); logs.delete(key); });
      get("cancel").click();
      renderList();
      renderButtons();
    });
    const observer = new MutationObserver(() => { refreshContext(); if (get("dialog").open) renderList(); });
    for (const id of ["chat-interface-screen", "chat-settings-screen"])
      observer.observe(document.getElementById(id), { attributes: true, attributeFilter: ["class"] });
  }
  function init(source) {
    if (initialized) return initialized;
    readContext = source;
    mount();
    initialized = (async () => {
      db = await openStorage();
      for (const row of await operation("readonly", store => store.getAll())) records.set(row.key, row);
      refreshContext();
      renderList();
    })();
    initialized.catch(error => { report(error); });
    return initialized;
  }
  root.EPhoneScripts = { init, refreshContext };
})(window);
