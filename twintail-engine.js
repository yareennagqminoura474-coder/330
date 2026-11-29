// Request controls for the text endpoints used by EPhone. Keep response bodies
// untouched so the normal stream reader and its cancellation signal stay intact.
(function (root) {
  "use strict";
  const settingsKey = "ephone.twintail.levels.v1";
  const logKey = "ephone.twintail.requests.v1";
  const labels = { auto: "沿用接口预设", minimal: "最少", low: "低", medium: "中", high: "高", xhigh: "极高", follow: "跟随 QQ" };
  const timeoutChoices = { before: [0, 120, 180, 300, 600, 900], during: [0, 60, 90, 120, 180, 300] };
  const defaultSwitches = { enabled: true, chatStream: false, advanced: false };
  const defaults = { ...defaultSwitches, qq: "auto", novel: "auto", aux: "auto", before: 0, during: 0, recovery: false, vertexPass: true, clean: false };
  const tasks = ["qq", "novel", "aux"];
  const responseEntries = new WeakMap();
  const recoveryEpoch = new Map();
  const space = () => String(root.EPHONE_SPACE_ID || "default");
  const taskFor = label => label === "绿江小说" ? "novel" : label?.startsWith("QQ") ? "qq" : "aux";
  function stored(key, fallback) {
    try { return JSON.parse(root.localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  }
  function valid(data) {
    return data && tasks.every(key => typeof data[key] === "string" && Object.hasOwn(labels, data[key]) && (key !== "qq" || data[key] !== "follow")) &&
      [...Object.keys(defaultSwitches), "recovery", "vertexPass", "clean"].every(key => data[key] === undefined || typeof data[key] === "boolean") &&
      Object.keys(timeoutChoices).every(key => data[key] === undefined || timeoutChoices[key].includes(data[key]));
  }
  const previous = stored(settingsKey, null);
  const legacy = stored("ephone.twintail.v5", {});
  const oldSwitches = Object.fromEntries(Object.keys(defaultSwitches).filter(key => typeof legacy[key] === "boolean").map(key => [key, legacy[key]]));
  let levels = { ...defaults, ...oldSwitches, ...(valid(previous) ? Object.fromEntries(Object.keys(defaults).filter(key => Object.hasOwn(previous, key)).map(key => [key, previous[key]])) : {}) };
  let history = stored(logKey, []);
  history = Array.isArray(history) ? history.filter(row => row && typeof row.result === "string") : [];
  for (const row of history) {
    if (row.result === "等待响应" || row.result.endsWith(" · 正在接收")) row.result = "上次接收未记录结尾";
  }
  function displayHistory() {
    const node = root.document?.getElementById("twintail-history");
    if (node) node.textContent = history.filter(row => (row.space || "default") === space()).map(row => {
      const when = new Date(row.time).toLocaleString();
      const elapsed = row.elapsed == null ? "" : " · " + (row.elapsed / 1000).toFixed(1) + " 秒";
      const route = row.provider ? " · " + row.provider + " · " + row.host : "";
      const policy = row.vertexPass ? "请求直通" : labels[row.level];
      return when + " · " + row.label + route + " · " + row.model + " · " + policy + " · " + row.result + elapsed;
    }).join("\n") || "暂无请求";
  }
  function saveSettings(data) {
    const next = Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, data[key] ?? (Object.hasOwn(defaultSwitches, key) ? levels[key] : value)]));
    root.localStorage.setItem(settingsKey, JSON.stringify(next));
    levels = next;
    root.EPhoneTwinTail?.syncSettings?.();
  }
  function saveHistory() {
    try { root.localStorage.setItem(logKey, JSON.stringify(history)); } catch {}
    displayHistory();
  }
  function cleanMessages(messages) {
    const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
    const clean = value => typeof value === "string" ? value.replace(controls, "") : value;
    for (const message of messages) {
      if (!message || typeof message !== "object") continue;
      if (typeof message.content === "string") message.content = clean(message.content);
      for (const parts of [message.parts, message.content]) {
        if (Array.isArray(parts)) for (const part of parts) {
          if (typeof part?.text === "string") part.text = clean(part.text);
        }
      }
    }
  }
  function prepareRequest(url, options, label = "辅助文字任务") {
    if (options.method?.toUpperCase() !== "POST" || typeof options.body !== "string") return null;
    const target = new URL(url, root.location?.href), path = target.pathname;
    const native = /:(?:streamGenerateContent|generateContent)$/.test(path);
    if (!native && !/\/chat\/completions\/?$/.test(path)) return null;
    let body;
    try { body = JSON.parse(options.body); } catch { return null; }
    if (!Array.isArray(native ? body?.contents : body?.messages)) return null;
    const task = taskFor(label);
    if (task === "aux" && (body.contents || body.messages).some(message => {
      const parts = message?.parts || message?.content;
      return Array.isArray(parts) && parts.some(part => part?.inline_data || part?.inlineData || part?.fileData || /^(?:image|audio|video)/.test(part?.type));
    })) return null;
    const level = levels[task] === "follow" ? levels.qq : levels[task];
    const provider = root.EPhoneTwinTailProvider?.describe(target.href);
    const vertexPass = levels.vertexPass && provider?.id === "vertex";
    if (levels.clean && !vertexPass) cleanMessages(body.messages || [...body.contents, body.systemInstruction, body.system_instruction]);
    if (level !== "auto" && !vertexPass) {
      if (native) {
        const config = body.generationConfig ||= {};
        const thinking = config.thinkingConfig ||= {};
        delete thinking.thinkingBudget;
        thinking.thinkingLevel = level.toUpperCase();
      } else body.reasoning_effort = level;
    }
    if (!vertexPass && (level !== "auto" || levels.clean)) options = { ...options, body: JSON.stringify(body) };
    const model = native ? path.split("/").pop().split(":")[0] : body.model;
    return { options, task, model: String(model || "默认模型").slice(0, 140), level, provider: provider?.label, host: target.host, vertexPass };
  }
  async function send(forward, url, options, label = "辅助文字任务") {
    const prepared = prepareRequest(url, options, label);
    if (!prepared) return forward(url, options);
    const { options: request, task, ...diagnostics } = prepared;
    const entry = { ...diagnostics, time: Date.now(), space: space(), label, result: "等待响应" };
    history.unshift(entry);
    history.length = Math.min(history.length, 30);
    saveHistory();
    try {
      const response = await forward(url, request);
      entry.result = "HTTP " + response.status;
      entry.elapsed = Date.now() - entry.time;
      if (task !== "aux" && response.ok) {
        entry.result += " · 正在接收";
        responseEntries.set(response, entry);
      }
      return response;
    } catch (error) {
      entry.result = options.signal?.aborted ? "已取消" : "请求失败";
      entry.elapsed = Date.now() - entry.time;
      throw error;
    } finally { saveHistory(); }
  }
  function finish(response, phase, outcome = {}) {
    const entry = responseEntries.get(response);
    if (!entry) return;
    responseEntries.delete(response);
    const parts = [phase];
    if (outcome.finishReason) parts.push(String(outcome.finishReason).slice(0, 80));
    const chars = outcome.raw?.length ?? outcome.stats?.visibleChars;
    if (chars != null) parts.push(chars.toLocaleString() + " 字符");
    if (outcome.usage?.outputTokens != null) parts.push(outcome.usage.outputTokens + " tokens");
    entry.result = parts.join(" · ");
    entry.elapsed = Date.now() - entry.time;
    saveHistory();
  }
  let database;
  function recoveryDb() {
    if (!database) database = new Promise((resolve, reject) => {
      const request = root.indexedDB.open("ephone-twintail-recovery", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("replies");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => { database = undefined; throw error; });
    return database;
  }
  async function recoveryOperation(mode, action) {
    const db = await recoveryDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("replies", mode);
      const request = action(transaction.objectStore("replies"));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onabort = () => reject(transaction.error);
    });
  }
  function checkpoint(label) {
    const task = taskFor(label);
    if (!levels.recovery || !root.indexedDB || task === "aux") return;
    const owner = space(), key = owner + ":" + task, epoch = recoveryEpoch.get(owner), started = Date.now();
    let lastSaved = 0;
    return (raw, final = false) => {
      if (!raw || !levels.recovery || (!final && Date.now() - lastSaved < 5000)) return;
      lastSaved = Date.now();
      void recoveryOperation("readwrite", store => {
        if (recoveryEpoch.get(owner) !== epoch) return;
        const read = store.get(key);
        read.onsuccess = () => {
          if (recoveryEpoch.get(owner) !== epoch || read.result?.started > started ||
              (read.result?.started === started && read.result.raw.length > raw.length)) return;
          store.put({ started, raw }, key);
        };
      }).catch(() => {});
    };
  }
  function openPanel() {
    const get = id => root.document.getElementById("twintail-" + id);
    const dialog = get("panel");
    const feedback = get("feedback");
    function sync() {
      for (const key of tasks) {
        const select = get(key + "-level");
        if (!select.options.length) {
          for (const [value, name] of Object.entries(labels))
            if (value !== "follow" || key !== "qq") select.add(new Option(name, value));
        }
        select.value = levels[key];
        select.onchange = () => {
          try { saveSettings({ ...levels, [key]: select.value }); syncExtras(); feedback.textContent = "设置已保存"; }
          catch { select.value = levels[key]; feedback.textContent = "保存失败，请检查浏览器存储空间"; }
        };
      }
    }
    for (const [key, choices] of Object.entries(timeoutChoices)) {
      const select = get(key);
      if (!select.options.length) for (const seconds of choices) select.add(new Option(seconds ? seconds + " 秒" : "关闭", seconds));
      select.onchange = () => update(key, Number(select.value));
    }
    for (const [id, key] of [["recovery-enabled", "recovery"], ["vertex-pass", "vertexPass"], ["clean", "clean"]]) get(id).onchange = event => update(key, event.target.checked);
    get("profile").onchange = event => {
      const value = event.target.value;
      if (!value) return;
      try { saveSettings({ ...levels, qq: value, novel: value, aux: value }); sync(); syncExtras(); feedback.textContent = "预设已保存"; }
      catch { syncExtras(); feedback.textContent = "保存失败，请检查浏览器存储空间"; }
    };
    function syncExtras() {
      for (const key of Object.keys(timeoutChoices)) get(key).value = levels[key];
      get("recovery-enabled").checked = levels.recovery;
      get("vertex-pass").checked = levels.vertexPass;
      get("clean").checked = levels.clean;
      get("profile").value = ["auto", "low"].find(value => tasks.every(key => levels[key] === value)) || "";
    }
    function update(key, value) {
      try { saveSettings({ ...levels, [key]: value }); feedback.textContent = "设置已保存"; }
      catch { syncExtras(); feedback.textContent = "保存失败，请检查浏览器存储空间"; }
    }
    for (const task of ["qq", "novel"]) get("recover-" + task).onclick = async () => {
      const key = space() + ":" + task;
      try {
        const entry = await recoveryOperation("readonly", store => store.get(key));
        if (key !== space() + ":" + task || !dialog.open) return;
        if (entry?.raw) root.EPhoneTwinTail.showRecovered(entry.raw);
        else feedback.textContent = "本空间没有这类正文备份";
      } catch { feedback.textContent = "读取本机正文备份失败"; }
    };
    get("recovery-clear").onclick = async () => {
      const owner = space();
      recoveryEpoch.set(owner, (recoveryEpoch.get(owner) || 0) + 1);
      try {
        await recoveryOperation("readwrite", store => {
          store.delete(owner + ":qq");
          store.delete(owner + ":novel");
        });
        feedback.textContent = "本空间正文备份已清除";
      } catch { feedback.textContent = "清除正文备份失败"; }
    };
    get("reset").onclick = () => {
      try { saveSettings(defaults); sync(); syncExtras(); feedback.textContent = "默认设置已恢复"; }
      catch { feedback.textContent = "保存失败，请检查浏览器存储空间"; }
    };
    get("export").onclick = () => { get("backup").value = JSON.stringify(levels, null, 2); get("backup").select(); };
    get("import").onclick = () => {
      let data;
      try { data = JSON.parse(get("backup").value); } catch {}
      if (!valid(data)) { feedback.textContent = "备份格式有误，请粘贴此处导出的设置文本"; return; }
      try { saveSettings(data); sync(); syncExtras(); feedback.textContent = "备份已应用"; }
      catch { feedback.textContent = "保存失败，请检查浏览器存储空间"; }
    };
    get("clear").onclick = () => { history = history.filter(row => (row.space || "default") !== space()); saveHistory(); };
    get("update").onclick = async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const registration = await root.navigator.serviceWorker?.getRegistration();
        if (!registration) { feedback.textContent = "当前页面暂无可检查的更新"; return; }
        await registration.update();
        feedback.textContent = registration.installing || registration.waiting ? "发现新版本，安装后重新打开页面即可更新" : "已检查，当前是最新版本";
      } catch { feedback.textContent = "检查更新失败，请稍后再试"; }
      finally { button.disabled = false; }
    };
    get("close").onclick = () => dialog.close();
    feedback.textContent = "";
    sync();
    syncExtras();
    displayHistory();
    if (!dialog.open) dialog.showModal();
  }
  root.EPhoneTwinTailControls = { send, prepareRequest, openPanel, finish, checkpoint,
    getSettings: () => ({ ...levels }),
    updateSettings(data) {
      if (!valid(data)) throw new Error("双马尾设置格式无效");
      saveSettings(data);
    },
    get idleOptions() { return { idleBeforeMs: levels.before * 1000, idleDuringMs: levels.during * 1000 }; } };
})(typeof window === "undefined" ? globalThis : window);
