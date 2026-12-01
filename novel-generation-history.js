(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.EPhoneNovelGenerationHistory = api;
})(typeof window === "undefined" ? globalThis : window, function () {
  "use strict";

  const key = "grGenerationHistory";
  const modes = { new_chapter: "续写", rewrite: "重写", complete_chapter: "补完" };
  const results = { complete: "已完成", partial: "正文未完", interrupted: "接收中断", empty: "空回", invalid: "未识别出正文", paused: "手动暂停", error: "请求失败", save_error: "保存失败" };

  function hostOf(url) {
    try { return new URL(url).host; } catch { return ""; }
  }
  function identifier(value, secret, limit) {
    if (typeof value !== "string" || /[\u0000-\u001f]|:\/\/|[?&=]|\b(?:Bearer\s+|sk-|AIza)/i.test(value) ||
        secret && value.includes(secret)) return "";
    return value.trim().slice(0, limit);
  }
  function protocolCode(value, secret) {
    if (typeof value === "number") return Number.isSafeInteger(value) ? String(value) : "";
    return /^[a-z\d][a-z\d._:-]{0,63}$/i.test(value || "") ? identifier(value, secret, 64) : "";
  }

  function record({ endpoint, model, secret, mode, api, startedAt, generation, stopped, error, bodyCharacters, httpProviderError }) {
    const providerError = generation?.providerError || httpProviderError;
    const finish = protocolCode(generation?.finishReason, secret);
    const status = generation?.http?.status;
    const httpFailure = status >= 400;
    const transportFailure = generation?.stats?.completionSignal === "read_error" || generation?.stats?.idleProtection ||
      generation?.stats?.streamed && !finish && generation?.stats?.completionSignal === "eof_without_finish" ||
      generation?.stats?.completionSignal === "response.incomplete";
    const timedOut = /timeout|timed out|超时|上游.*没有吐出/i.test([providerError?.code, providerError?.message, generation?.transportError].join(" "));
    const count = Number.isSafeInteger(bodyCharacters) && bodyCharacters >= 0 ? bodyCharacters : 0;
    let outcome, problem = "";
    if (stopped) { outcome = "paused"; problem = "手动暂停"; }
    else if (providerError || httpFailure || transportFailure || generation?.transportError && !error) {
      outcome = count || transportFailure || timedOut ? "interrupted" : "error";
      problem = providerError ? [timedOut ? "接口超时" : "接口报错", protocolCode(providerError.type, secret), protocolCode(providerError.code, secret)].filter(Boolean).join(" · ") :
        httpFailure ? "接口请求失败" : generation?.stats?.idleProtection ? "等待数据超时" : "接收未完整结束";
    } else if (!count && finish && !/^(?:stop|end_turn|stop_sequence)$/i.test(finish)) {
      outcome = "interrupted";
    } else if (!count && (generation?.raw?.trim() || error?.code === "NOVEL_CONTENT_MISSING")) {
      outcome = generation?.raw?.trim() ? "invalid" : "empty";
    } else if (!count && (generation?.stats?.httpEOF || !error)) {
      outcome = "empty";
    } else if (error) {
      outcome = count ? "save_error" : "error";
      problem = count ? "章节未能保存" : "请求或连接失败";
    } else outcome = generation?.assessment?.partial ? "partial" : "complete";
    const tokens = generation?.usage?.outputTokens;
    return {
      time: startedAt, mode: Object.hasOwn(modes, mode) ? mode : "new_chapter",
      api: api === "secondary" ? "副 API" : "主 API",
      provider: identifier(hostOf(endpoint), secret, 260), requestedModel: identifier(model, secret, 180),
      returnedModel: identifier(generation?.stats?.responseModel, secret, 180),
      outputTokens: Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : null, bodyCharacters: count,
      outcome, reason: finish, problem, httpStatus: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null
    };
  }
  async function read(table) {
    const rows = (await table.get(key))?.entries;
    return Array.isArray(rows) ? rows : [];
  }
  async function append(table, entry) {
    await table.db.transaction("rw", table, async () => {
      const entries = [entry, ...await read(table)].sort((a, b) => b.time - a.time).slice(0, 50);
      await table.put({ id: key, entries });
    });
  }
  function mount(doc, getTable) {
    const modal = doc.getElementById("gr-history-modal"), provider = doc.getElementById("gr-history-provider"),
      model = doc.getElementById("gr-history-model"), list = doc.getElementById("gr-history-list");
    let rows = [], revision = 0;
    function options(select, values, all) {
      const selected = select.value;
      select.replaceChildren(new Option(all, ""));
      for (const value of new Set(values.filter(Boolean))) select.add(new Option(value, value));
      if ([...select.options].some(option => option.value === selected)) select.value = selected;
    }
    function filter() {
      const candidates = rows.filter(row => !provider.value || provider.value === row.provider);
      options(model, candidates.map(row => row.returnedModel || row.requestedModel), "全部模型");
      list.replaceChildren();
      for (const row of candidates.filter(row => !model.value || model.value === (row.returnedModel || row.requestedModel))) {
        const item = doc.createElement("li"), title = doc.createElement("strong"), source = doc.createElement("div"), data = doc.createElement("div"), reason = doc.createElement("div");
        title.textContent = new Date(row.time).toLocaleString() + " · " + modes[row.mode] + " · " + results[row.outcome];
        source.textContent = [row.api, row.provider || "服务商未知", row.returnedModel || row.requestedModel || "模型未知"].join(" · ") +
          (row.returnedModel && row.requestedModel && row.returnedModel !== row.requestedModel ? "（请求模型 " + row.requestedModel + "）" : "");
        data.textContent = "接口输出 " + (row.outputTokens === null ? "未知" : row.outputTokens.toLocaleString() + " tokens") + " · 实收正文 " + row.bodyCharacters.toLocaleString() + " 字";
        reason.textContent = ["结束原因 " + (row.reason || "接口未提供"), row.problem, row.httpStatus && "HTTP " + row.httpStatus].filter(Boolean).join(" · ");
        item.append(title, source, data, reason); list.append(item);
      }
      if (!list.childElementCount) list.textContent = rows.length ? "没有符合条件的记录。" : "还没有生成记录。";
    }
    async function refresh() {
      const current = ++revision;
      try {
        const records = await read(getTable());
        if (current !== revision) return;
        rows = records; options(provider, rows.map(row => row.provider), "全部服务商"); filter();
      } catch { if (current === revision) list.textContent = "无法读取本机生成记录。"; }
    }
    for (const button of doc.querySelectorAll("[data-gr-history-open]")) button.addEventListener("click", () => {
      modal.showModal(); refresh();
    });
    modal.querySelector("button").addEventListener("click", () => modal.close());
    provider.addEventListener("change", filter); model.addEventListener("change", filter);
    doc.addEventListener("gr-generation-history-updated", () => { if (modal.open) refresh(); });
  }
  return { record, append, read, mount };
});
