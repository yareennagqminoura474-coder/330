(function (root) {
  "use strict";
  const geminiHost = "generativelanguage.googleapis.com";
  const openAI = { id: "openai", label: "OpenAI 官方", auth: "Bearer API Key" };
  const gemini = { id: "gemini", label: "Gemini 官方原生接口", auth: "x-goog-api-key" };
  const geminiChat = { id: "gemini-chat", label: "Gemini 官方兼容接口", auth: "Bearer API Key" };
  const vertex = { id: "vertex", label: "Vertex AI 官方", auth: "Bearer OAuth 访问令牌" };
  const compatible = { id: "compatible", label: "自定义兼容接口", auth: "沿用 API 配置" };
  const vertexPath = /^\/v1(?:beta1)?\/projects\/[a-zA-Z0-9_-]+\/locations\/([a-z0-9-]+)\/endpoints\/openapi$/;
  const vertexHost = /^(?:[a-z0-9-]+-)?aiplatform\.googleapis\.com$/;
  function classify(url) {
    if (url.protocol !== "https:" || url.username || url.password || url.port) return compatible;
    const path = url.pathname.replace(/\/+$/, "");
    const base = path.replace(/\/(?:chat\/completions|images\/generations|models)$/i, "");
    if (url.hostname === "api.openai.com" && /^(?:\/v1)?$/.test(base)) return openAI;
    if (url.hostname === geminiHost) {
      if (/^\/v1beta\/openai$/.test(base)) return geminiChat;
      if (/^(?:\/v1beta(?:\/models(?:\/[^/]+:(?:streamGenerateContent|generateContent))?)?)?$/.test(path)) return gemini;
    }
    const resource = vertexPath.exec(base);
    if (resource && vertexHost.test(url.hostname) &&
        (url.hostname === "aiplatform.googleapis.com" || url.hostname === resource[1] + "-aiplatform.googleapis.com")) return vertex;
    return compatible;
  }
  function describe(value) {
    try {
      const url = new URL(value || "https://api.openai.com");
      return classify(url);
    } catch { return compatible; }
  }
  function endpoint(value, operation) {
    let url;
    try { url = new URL(value); } catch { return; }
    const provider = classify(url);
    if (provider !== vertex && provider !== geminiChat) return;
    url.hash = "";
    url.pathname = url.pathname.replace(/\/+$/, "").replace(/\/(?:chat\/completions|models)$/i, "") + "/" + operation;
    return url.href;
  }
  function isNativeGemini(value) { return describe(value || "").id === gemini.id; }
  function isInvalidVertexBase(value) {
    try {
      const url = new URL(value);
      return vertexHost.test(url.hostname) && classify(url) !== vertex;
    } catch { return false; }
  }
  function prepare(url, originalHeaders, method) {
    const provider = classify(url);
    if (provider === compatible) return null;
    // Only documented official endpoints pass this boundary. Never send embedded credentials.
    if (url.hash || (provider !== gemini && [...url.searchParams.keys()].some(key => /^(?:key|api[_-]?key|access_token)$/i.test(key))))
      throw new Error("请把官方接口凭据填在 API Key 栏，地址中不要包含凭据。");
    const headers = new Headers(originalHeaders);
    if (provider === gemini) {
      const key = headers.get("x-goog-api-key") || url.searchParams.get("key");
      if (!key || url.searchParams.has("access_token")) throw new Error("Gemini 原生接口需要 Gemini API Key。");
      headers.set("x-goog-api-key", key);
      url.searchParams.delete("key");
    } else if (!/^Bearer [^\s,]+$/.test(headers.get("authorization") || "")) {
      throw new Error(provider === vertex ? "Vertex AI 需要 Google Cloud OAuth 访问令牌。" : "官方接口需要 Bearer API Key。");
    }
    if (provider === vertex && /\/projects\/PROJECT_ID\//.test(url.pathname)) throw new Error("请先把 Vertex AI 地址中的 PROJECT_ID 替换成你自己的项目 ID。");
    if (provider === vertex && method === "GET") throw new Error("Vertex AI 此端点不提供模型列表。请手动填写模型 ID，例如 google/gemini-3.8-flash。");
    return { provider, headers };
  }
  const controls = [];
  const providerTemplates = [
    ["", "选择接口地址模板"],
    ["https://api.openai.com/v1", "OpenAI 官方"],
    ["https://generativelanguage.googleapis.com/v1beta/models", "Gemini 官方原生"],
    ["https://generativelanguage.googleapis.com/v1beta/openai", "Gemini 官方兼容"],
    ["https://aiplatform.googleapis.com/v1/projects/PROJECT_ID/locations/global/endpoints/openapi", "Vertex AI 官方"]
  ];
  function refreshControls() {
    for (const { address, status, transport, models } of controls) {
      const provider = describe(address.value);
      const connection = transport.value === "relay" ? "已选择中转" : "直连";
      const model = models.value || "未选择模型";
      status.textContent = isInvalidVertexBase(address.value)
        ? "Vertex AI 地址不完整，请检查项目、地区与端点路径。"
        : model + " · " + provider.label + " · " + connection + " · " + provider.auth;
    }
  }
  function mount() {
    const doc = root.document;
    for (const slot of ["primary", "secondary"]) {
      const area = doc.getElementById(slot + "-provider-tools");
      if (!area) continue;
      const prefix = slot === "primary" ? "" : "secondary-";
      const address = doc.getElementById(prefix + "proxy-url");
      const transport = doc.getElementById(slot + "-transport");
      const models = doc.getElementById(prefix + "model-select");
      const select = doc.createElement("select");
      select.className = "settings-select";
      select.setAttribute("aria-label", "接口地址模板");
      for (const [value, label] of providerTemplates) select.add(new Option(label, value));
      const apply = doc.createElement("button");
      apply.type = "button"; apply.className = "settings-mini-btn"; apply.textContent = "填入地址";
      apply.disabled = true;
      select.onchange = () => { apply.disabled = !select.value; };
      apply.onclick = () => {
        address.value = select.value;
        // A template is a draft. Keep the current credential and model as-is.
        root.ephoneApiTransport?.render();
        refreshControls();
        address.focus();
      };
      const modelInput = doc.createElement("input");
      modelInput.placeholder = "模型 ID";
      modelInput.setAttribute("aria-label", "模型 ID");
      modelInput.autocomplete = "off";
      const useModel = doc.createElement("button");
      useModel.type = "button"; useModel.className = "settings-mini-btn"; useModel.textContent = "使用模型";
      useModel.onclick = () => {
        const model = modelInput.value.trim();
        if (!model) return modelInput.focus();
        if (![...models.options].some(option => option.value === model)) models.add(new Option(model, model));
        models.value = model;
        models.dispatchEvent(new Event("change", { bubbles: true }));
        refreshControls();
        modelInput.value = "";
      };
      const status = doc.createElement("p");
      status.className = "settings-desc";
      status.setAttribute("role", "status");
      const section = doc.createElement("details");
      section.className = "settings-desc";
      const summary = doc.createElement("summary");
      summary.textContent = "选择官方接口或手动填写模型";
      for (const [input, button] of [[select, apply], [modelInput, useModel]]) {
        const line = doc.createElement("div");
        line.className = "settings-item";
        line.append(input, button);
        section.append(line);
      }
      const help = doc.createElement("p");
      help.textContent = "Vertex AI 要填写自己的项目和地区，在 API Key 栏填 Google Cloud OAuth 访问令牌，并手动选择模型。直连受浏览器跨域权限限制。";
      section.prepend(summary);
      section.append(help);
      area.append(status, section);
      controls.push({ address, status, transport, models });
      for (const input of [address, models, transport]) {
        input.addEventListener("input", refreshControls);
        input.addEventListener("change", refreshControls);
      }
      new MutationObserver(refreshControls).observe(models, { childList: true });
    }
    refreshControls();
  }
  if (root.document) root.document.addEventListener("DOMContentLoaded", mount, { once: true });
  const api = { describe, endpoint, isNativeGemini, isInvalidVertexBase, prepare, refreshControls };
  root.EPhoneTwinTailProvider = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window === "undefined" ? globalThis : window);
