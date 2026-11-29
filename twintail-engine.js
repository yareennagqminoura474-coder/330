// Request controls for the text endpoints used by EPhone. Keep response bodies
// untouched so the normal stream reader and its cancellation signal stay intact.
(function (root) {
  "use strict";
  const settingsKey = "ephone.twintail.levels.v1";
  const logKey = "ephone.twintail.requests.v1";
  const labels = { auto: "沿用接口预设", low: "低", medium: "中", high: "高", follow: "跟随 QQ" };
  const defaults = { qq: "auto", novel: "auto", aux: "auto" };
  function stored(key, fallback) {
    try { return JSON.parse(root.localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  }
  function valid(data) {
    return data && Object.keys(defaults).every(key => Object.hasOwn(labels, data[key]) && (key !== "qq" || data[key] !== "follow"));
  }
  const previous = stored(settingsKey, null);
  let levels = valid(previous) ? previous : { ...defaults };
  let history = stored(logKey, []);
  if (!Array.isArray(history)) history = [];
  function displayHistory() {
    const node = root.document?.getElementById("twintail-history");
    if (node) node.textContent = history.map(row => new Date(row.time).toLocaleTimeString() + " · " + row.label + " · " + row.model + " · " + labels[row.level] + " · " + row.result).join("\n") || "暂无请求";
  }
  function saveSettings(data) {
    const next = { qq: data.qq, novel: data.novel, aux: data.aux };
    root.localStorage.setItem(settingsKey, JSON.stringify(next));
    levels = next;
  }
  function saveHistory() {
    try { root.localStorage.setItem(logKey, JSON.stringify(history)); } catch {}
    displayHistory();
  }
  async function send(forward, url, options, label = "辅助文字任务") {
    if (options.method?.toUpperCase() !== "POST" || typeof options.body !== "string") return forward(url, options);
    const path = new URL(url, root.location?.href).pathname;
    const native = /:(?:streamGenerateContent|generateContent)$/.test(path);
    if (!native && !/\/chat\/completions\/?$/.test(path)) return forward(url, options);
    let body;
    try { body = JSON.parse(options.body); } catch { return forward(url, options); }
    if (!Array.isArray(native ? body?.contents : body?.messages)) return forward(url, options);
    const task = label === "绿江小说" ? "novel" : label.startsWith("QQ") ? "qq" : "aux";
    if (task === "aux" && (body.contents || body.messages).some(message => {
      const parts = message?.parts || message?.content;
      return Array.isArray(parts) && parts.some(part => part?.inline_data || part?.inlineData || part?.fileData || /^(?:image|audio|video)/.test(part?.type));
    })) return forward(url, options);
    const level = levels[task] === "follow" ? levels.qq : levels[task];
    if (level !== "auto") {
      if (native) {
        const config = body.generationConfig ||= {};
        const thinking = config.thinkingConfig ||= {};
        delete thinking.thinkingBudget;
        thinking.thinkingLevel = level.toUpperCase();
      } else body.reasoning_effort = level;
      options = { ...options, body: JSON.stringify(body) };
    }
    const model = native ? path.split("/").pop().split(":")[0] : body.model;
    const entry = { time: Date.now(), label, model: String(model || "默认模型").slice(0, 140), level, result: "等待响应" };
    history.unshift(entry);
    history.length = Math.min(history.length, 30);
    saveHistory();
    try {
      const response = await forward(url, options);
      entry.result = "响应头 HTTP " + response.status;
      return response;
    } catch (error) {
      entry.result = options.signal?.aborted ? "已取消" : "请求失败";
      throw error;
    } finally { saveHistory(); }
  }
  function openPanel() {
    const get = id => root.document.getElementById("twintail-" + id);
    const dialog = get("panel");
    const feedback = get("feedback");
    function sync() {
      for (const key of Object.keys(defaults)) {
        const select = get(key + "-level");
        if (!select.options.length) {
          for (const [value, name] of Object.entries(labels))
            if (value !== "follow" || key !== "qq") select.add(new Option(name, value));
        }
        select.value = levels[key];
        select.onchange = () => {
          try { saveSettings({ ...levels, [key]: select.value }); feedback.textContent = "设置已保存"; }
          catch { select.value = levels[key]; feedback.textContent = "保存失败，请检查浏览器存储空间"; }
        };
      }
    }
    get("export").onclick = () => { get("backup").value = JSON.stringify(levels, null, 2); get("backup").select(); };
    get("import").onclick = () => {
      let data;
      try { data = JSON.parse(get("backup").value); } catch {}
      if (!valid(data)) { feedback.textContent = "备份格式有误，请粘贴此处导出的设置文本"; return; }
      try { saveSettings(data); sync(); feedback.textContent = "备份已应用"; }
      catch { feedback.textContent = "保存失败，请检查浏览器存储空间"; }
    };
    get("clear").onclick = () => { history = []; saveHistory(); };
    get("close").onclick = () => dialog.close();
    feedback.textContent = "";
    sync();
    displayHistory();
    if (!dialog.open) dialog.showModal();
  }
  root.EPhoneTwinTailControls = { send, openPanel };
})(typeof window === "undefined" ? globalThis : window);
