// 双马尾 v5.0.23，小手机接收适配。沿用原插件的 JSON 数组逐元素扫描及 90 秒静默提示。
(function (root) {
  "use strict";
  const storageKey = "ephone.twintail.v5";
  let settings = { enabled: true, chatStream: false, advanced: false };
  try { Object.assign(settings, JSON.parse(root.localStorage.getItem(storageKey))); } catch {}
  const switches = () => root.EPhoneTwinTailControls?.getSettings() || settings;
  let syncSettings = () => {};
  const active = new Set();
  let last = null, clock;

  function send(forward, url, options, label) {
    if (!switches().enabled || !switches().advanced || !root.EPhoneTwinTailControls) return forward(url, options);
    return root.EPhoneTwinTailControls.send(forward, url, options, label);
  }

  // Parse at the end of each balanced object, even if the final array bracket
  // never arrives. Quoted brackets and escaped quotes may span network chunks.
  function arrayDecoder(accept, emit) {
    let buffer = "", cursor = 0, depth = 0, quoted = false, escaped = false;
    let state = "open", supported = false;
    return {
      get supported() { return supported; },
      get closed() { return state === "closed"; },
      get remainder() { return buffer.trim(); },
      feed(chunk) {
        buffer += chunk;
        while (cursor < buffer.length) {
          const char = buffer[cursor++];
          if (depth) {
            if (quoted) {
              if (escaped) escaped = false;
              else if (char === "\\") escaped = true;
              else if (char === '"') quoted = false;
            } else if (char === '"') quoted = true;
            else if (char === "{" || char === "[") depth++;
            else if ((char === "}" || char === "]") && --depth === 0) {
              let packet;
              try { packet = JSON.parse(buffer.slice(0, cursor)); } catch { return false; }
              if (!supported && !accept(packet)) return false;
              supported = true; state = "comma";
              buffer = buffer.slice(cursor); cursor = 0;
              emit(packet);
            }
          } else if (/\s/.test(char)) continue;
          else if (state === "open" && char === "[") state = "first";
          else if ((state === "comma" || state === "first") && char === "]") state = "closed";
          else if (state === "comma" && char === ",") state = "item";
          else if ((state === "item" || state === "first") && char === "{") {
            buffer = buffer.slice(cursor - 1); cursor = 1; depth = 1;
          } else return false;
        }
        if (!depth) { buffer = ""; cursor = 0; }
        return true;
      }
    };
  }

  function show() {
    const node = root.document?.getElementById("twintail-status");
    if (!node) return;
    const rows = [...active].filter(run => run.space === root.EPHONE_SPACE_ID);
    const currentLast = last?.space === root.EPHONE_SPACE_ID ? last : null;
    if (currentLast) rows.push(currentLast);
    node.textContent = rows.map(run => {
      const quiet = Math.floor((Date.now() - run.activity) / 1000);
      const phase = !run.done && quiet >= 90 ? "已等待新数据 " + quiet + " 秒" : run.phase;
      return run.label + " · " + phase + " · 已收正文 " + run.raw.length.toLocaleString() + " 字符";
    }).join("\n") || "暂无接收记录";
    node.hidden = !rows.length;
    root.document.getElementById("twintail-view").hidden = !currentLast?.raw;
  }
  function streamSettings() {
    return switches().advanced ? root.EPhoneTwinTailControls?.idleOptions : undefined;
  }
  async function read(response, options, label) {
    if (!switches().enabled) return root.EPhoneNovelStream.read(response, options);
    const run = { label, space: root.EPHONE_SPACE_ID, activity: Date.now(), phase: "等待正文", raw: "", done: false };
    const controls = root.EPhoneTwinTailControls;
    const save = switches().advanced ? controls?.checkpoint(label) : undefined;
    active.add(run); show();
    clock ??= root.setInterval(show, 1000);
    try {
      const out = await root.EPhoneNovelStream.read(response, { ...options, ...streamSettings(), arrayDecoder,
        onActivity(update) { run.activity = Date.now(); options.onActivity?.(update); },
        onProgress(update) {
          run.raw = update.raw; run.phase = update.raw ? "接收正文" : update.phase === "thinking" ? "收到思考，等待正文" : "等待正文";
          save?.(run.raw);
          return options.onProgress?.(update);
        }
      });
      run.raw = out.raw; run.phase = out.stats?.idleProtection ? "断流保护结束" : out.aborted ? "已停止" : out.partial || out.error ? "返回未完整" : out.raw ? "接收结束" : "没有正文";
      controls?.finish(response, run.phase, out);
      return out;
    } catch (error) {
      run.phase = options.signal?.aborted ? "已停止" : error.stats?.idleProtection ? "断流保护结束" : "接收出错";
      controls?.finish(response, run.phase, error);
      throw error;
    } finally {
      save?.(run.raw, true);
      run.done = true; active.delete(run); last = run;
      if (!active.size) { root.clearInterval(clock); clock = undefined; }
      show();
    }
  }
  function nativeUrl(url, streaming) {
    if (!streaming) return url;
    const target = new URL(url);
    target.pathname = target.pathname.replace(/:generateContent$/, ":streamGenerateContent");
    target.searchParams.set("alt", "sse");
    return target.href;
  }
  async function chat(response, signal, label, streaming) {
    if (!streaming && !(switches().enabled && response.headers?.get("content-type")?.toLowerCase().includes("text/event-stream"))) {
      const controls = switches().enabled && switches().advanced && root.EPhoneTwinTailControls;
      if (!controls) return response.json();
      const save = controls.checkpoint(label);
      try {
        const data = await response.json();
        const raw = root.ephoneChatResponse.extractText(data);
        save?.(raw, true);
        controls.finish(response, data.error ? "接口返回错误" : raw ? "接收结束" : "没有正文", { raw, finishReason: data.choices?.[0]?.finish_reason || data.candidates?.[0]?.finishReason });
        return data;
      } catch (error) {
        controls.finish(response, signal?.aborted ? "已停止" : "接收出错");
        throw error;
      }
    }
    const out = await read(response, { signal, waitForEOF: true, extractText: root.ephoneChatResponse.extractText }, label);
    signal?.throwIfAborted();
    return asChatResponse(out);
  }
  function asChatResponse(out) {
    if (out.providerError) throw new Error(out.error || out.providerError.message);
    const usage = out.usage;
    return { choices: [{ message: { content: out.raw }, finish_reason: out.finishReason }],
      usage: { prompt_tokens: usage.inputTokens, completion_tokens: usage.outputTokens, completion_tokens_details: { reasoning_tokens: usage.reasoningTokens } } };
  }
  function mount() {
    const doc = root.document;
    const enabled = doc.getElementById("twintail-enabled"), stream = doc.getElementById("twintail-chat");
    const advanced = doc.getElementById("twintail-advanced"), open = doc.getElementById("twintail-open");
    if (!enabled || !stream) return;
    const panelEnabled = doc.getElementById("twintail-panel-enabled"), panelAdvanced = doc.getElementById("twintail-panel-advanced");
    const sync = syncSettings = () => {
      const settings = switches();
      enabled.checked = !!settings.enabled;
      stream.checked = !!settings.chatStream; stream.disabled = !enabled.checked;
      advanced.checked = !!settings.advanced; advanced.disabled = !enabled.checked;
      panelEnabled.checked = enabled.checked;
      panelAdvanced.checked = advanced.checked; panelAdvanced.disabled = advanced.disabled;
    };
    sync();
    for (const [element, field] of [[enabled, "enabled"], [stream, "chatStream"], [advanced, "advanced"], [panelEnabled, "enabled"], [panelAdvanced, "advanced"]]) element.onchange = () => {
      try { root.EPhoneTwinTailControls.updateSettings({ ...switches(), [field]: element.checked }); }
      catch { sync(); root.alert("保存失败，请检查浏览器存储空间。"); }
    };
    for (const button of [open, doc.getElementById("twintail-chat-open"), doc.getElementById("twintail-novel-open")]) {
      if (button) button.onclick = () => { sync(); root.EPhoneTwinTailControls.openPanel(); };
    }
    const dialog = doc.getElementById("twintail-dialog");
    doc.getElementById("twintail-view").onclick = () => {
      if (last?.space === root.EPHONE_SPACE_ID) showRecovered(last?.raw || "");
    };
    dialog.querySelector("button").onclick = () => dialog.close();
    dialog.onclose = () => { dialog.querySelector("textarea").value = ""; };
    show();
  }
  function showRecovered(text) {
    const dialog = root.document.getElementById("twintail-dialog");
    dialog.querySelector("textarea").value = text;
    if (!dialog.open) dialog.showModal();
    return { ok: true, chars: text.length };
  }
  root.EPhoneTwinTail = { arrayDecoder, read, chat, nativeUrl, send, showRecovered, syncSettings: () => syncSettings(),
    get advanced() { const settings = switches(); return !!(settings.enabled && settings.advanced); },
    get chatStream() { const settings = switches(); return !!(settings.enabled && settings.chatStream); } };
  if (root.document) mount();
})(typeof window === "undefined" ? globalThis : window);
