(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.EPhoneNovelStream = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";
  // One already-open response is consumed once. This module never fetches,
  // retries, changes models, evaluates output, or imposes a prose length limit.
  const text = (value) => typeof value === "string" ? value : "";
  const hidden = (part) => part?.thought === true || /^(thinking|reasoning|thought_chain|analysis|reasoning_text|reasoning_summary_text)$/.test(part?.type || "");
  const partsText = (parts) => typeof parts === "string" ? parts : Array.isArray(parts)
    ? parts.filter((part) => !hidden(part) && (!part?.type || ["text", "output_text", "text_delta"].includes(part.type))).map((part) => text(part.text ?? part.content)).join("") : "";
  const reasoning = (value) => Boolean(value?.reasoning_content || value?.reasoning || value?.thinking ||
    Array.isArray(value?.content) && value.content.some(hidden) || Array.isArray(value?.parts) && value.parts.some(hidden));
  const abortError = () => Object.assign(new Error("生成已停止"), { name: "AbortError" });
  const number = (value) => Number.isFinite(value) && value >= 0 ? value : null;
  function extract(payload, supplied) {
    const data = payload?.data && (payload.data.choices || payload.data.candidates || payload.data.output || payload.data.output_text) ? payload.data : payload;
    if (typeof data === "string") return data;
    if (data && typeof data === "object" && (data.title || data.novel_title) && (typeof data.content === "string" || typeof data.body === "string")) return JSON.stringify(data);
    if (typeof supplied === "function") { const result = supplied(data); if (typeof result === "string") return result; }
    const choice = data?.choices?.find((item) => item.index === 0) || data?.choices?.[0];
    if (choice) return partsText(choice.message?.content ?? choice.delta?.content ?? choice.text);
    if (data?.candidates) return partsText((data.candidates.find((item) => item.index === 0) || data.candidates[0])?.content?.parts);
    if (typeof data?.output_text === "string") return data.output_text;
    if (Array.isArray(data?.output)) return data.output.filter((item) => item.type === "message").map((item) => partsText(item.content)).join("");
    if (Array.isArray(data?.content)) return partsText(data.content);
    if (data?.type === "message" || data?.message?.content != null) return partsText(data.content ?? data.message.content);
    // A provider may return the chapter object itself rather than an API
    // envelope. Keep its title/body/summary for the chapter parser.
    return data == null ? "" : JSON.stringify(data);
  }
  function usageFrom(payload, usage) {
    if (payload?.data && (payload.data.choices || payload.data.candidates || payload.data.output)) payload = payload.data;
    const value = payload?.usage || payload?.usageMetadata || payload?.message?.usage || payload?.response?.usage;
    if (!value) return;
    const entries = {
      inputTokens: value.prompt_tokens ?? value.input_tokens ?? value.promptTokenCount,
      outputTokens: value.completion_tokens ?? value.output_tokens ?? value.candidatesTokenCount,
      reasoningTokens: value.completion_tokens_details?.reasoning_tokens ?? value.output_tokens_details?.reasoning_tokens ?? value.thoughtsTokenCount,
      cachedInputTokens: value.prompt_tokens_details?.cached_tokens ?? value.input_tokens_details?.cached_tokens ?? value.cachedContentTokenCount ?? value.cache_read_input_tokens
    };
    for (const [key, candidate] of Object.entries(entries)) if (number(candidate) !== null) usage[key] = candidate;
  }
  function readChunk(reader, signal, idleMs, idlePage, idleLimit) {
    if (!signal && idleMs == null) return reader.read();
    if (signal?.aborted) return Promise.reject(abortError());
    return new Promise((resolve, reject) => {
      let settled = false, timer;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", stopped);
        idlePage?.removeEventListener("visibilitychange", resetIdle);
        fn(value);
      };
      const stopped = () => { Promise.resolve(reader.cancel()).catch(() => {}); finish(reject, abortError()); };
      const timeout = () => {
        if (idlePage?.hidden) return;
        const error = new Error("达到你设置的断流保护时间，已保留收到的正文。");
        error.code = "EPHONE_STREAM_IDLE";
        finish(reject, error);
      };
      const resetIdle = () => {
        clearTimeout(timer);
        if (!idlePage.hidden) timer = setTimeout(timeout, idleLimit);
      };
      if (idleMs != null) {
        if (!idlePage?.hidden) timer = setTimeout(timeout, Math.max(0, idleMs));
        idlePage?.addEventListener("visibilitychange", resetIdle);
      }
      signal?.addEventListener("abort", stopped, { once: true });
      reader.read().then((value) => finish(resolve, value), (error) => finish(reject, error));
      if (signal?.aborted) stopped();
    });
  }
  // Only readers whose protocol has ALREADY ended enter this set. Active
  // generations, including arbitrarily long pauses, are never registered here.
  const completedReaders = new Set();
  function releaseCompleted() {
    const count = completedReaders.size;
    for (const entry of [...completedReaders]) entry.close();
    return count;
  }
  function drainCompleted(reader, requestSignal) {
    releaseCompleted();
    let timer, closed = false;
    const entry = { close() {
      if (closed) return;
      closed = true; clearTimeout(timer); completedReaders.delete(entry);
      try { Promise.resolve(reader.cancel()).catch(() => {}); } catch {}
    } };
    completedReaders.add(entry);
    const stopped = () => entry.close();
    requestSignal?.addEventListener("abort", stopped, { once: true });
    // A grace period lets the server close naturally. This deadline applies
    // solely AFTER [DONE]/the protocol terminator, never to receiving prose.
    timer = setTimeout(stopped, 5000);
    if (requestSignal?.aborted) stopped();
    // Keep this outside read() so a stuck completed connection cannot retain
    // the entire chapter, decoder buffers, preview callbacks and draft queue.
    void (async () => {
      try { while (!(await reader.read()).done) {} }
      catch { /* The protocol already ended; received prose is unaffected. */ }
      finally { entry.close(); requestSignal?.removeEventListener("abort", stopped); try { reader.releaseLock(); } catch {} }
    })();
  }
  function recoverPacket(source) {
    // Read only actually received JSON string prefixes. A cut escape/unicode
    // sequence is not invented or completed. Never turn reasoning into prose.
    let at = 0;
    const closed = new WeakSet(), skip = () => { while (/\s/.test(source[at] || "") && at < source.length) at++; };
    function value(depth = 0) {
      skip(); if (depth > 128 || at >= source.length) return {};
      const first = source[at++];
      if (first === '"') {
        let out = "";
        while (at < source.length) {
          let char = source[at++];
          if (char === '"') return { value: out, complete: true };
          if (char !== "\\") { out += char; continue; }
          if (at >= source.length) break;
          char = source[at++];
          if (char === "u") {
            const hex = source.slice(at, at + 4); if (!/^[a-f\d]{4}$/i.test(hex)) break;
            out += String.fromCharCode(parseInt(hex, 16)); at += 4;
          } else {
            const escapes = { '"': '"', "\\": "\\", "/": "/", n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
            out += Object.hasOwn(escapes, char) ? escapes[char] : "\\" + char;
          }
        }
        return { value: out.replace(/[\uD800-\uDBFF]$/, ""), complete: false };
      }
      if (first === "{" || first === "[") {
        const object = first === "{", out = object ? Object.create(null) : [], end = object ? "}" : "]";
        while (at < source.length) {
          skip(); if (source[at] === end) { at++; closed.add(out); return { value: out, complete: true }; }
          let key;
          if (object) { if (source[at] !== '"') break; const field = value(depth + 1); if (!field.complete) break; key = field.value; skip(); if (source[at++] !== ":") break; }
          const child = value(depth + 1);
          if (child.value !== undefined) { if (object) out[key] = child.value; else out.push(child.value); }
          if (!child.complete) break;
          skip(); if (source[at] === end) { at++; closed.add(out); return { value: out, complete: true }; }
          if (source[at++] !== ",") break;
        }
        return { value: out, complete: false };
      }
      at--;
      const token = /^(?:-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null)(?=\s*[,}\]])/i.exec(source.slice(at));
      if (!token) return {};
      at += token[0].length;
      try { return { value: JSON.parse(token[0]), complete: true }; } catch { return {}; }
    }
    const root = value().value, data = root?.data || root;
    const visible = (parts) => typeof parts === "string" ? parts : Array.isArray(parts)
      ? partsText(parts.filter(part => part && typeof part === "object" && closed.has(part))) : "";
    const choice = data?.choices?.find(item => item?.index === 0) || data?.choices?.find(item => item && item.index == null);
    if (choice) {
      const content = visible(choice.delta?.content ?? choice.message?.content ?? choice.text);
      if (!content) return null;
      return { choices: [{ index: 0, ...(choice.delta ? { delta: { content } } : { message: { content } }) }] };
    }
    const candidate = data?.candidates?.find(item => item?.index === 0) || data?.candidates?.find(item => item && item.index == null);
    if (candidate) {
      const content = visible(candidate.content?.parts);
      return content ? { candidates: [{ index: 0, content: { parts: [{ text: content }] } }] } : null;
    }
    if (data?.type === "content_block_delta" && data.delta?.type === "text_delta" && data.delta.text)
      return { type: data.type, index: data.index, delta: { type: "text_delta", text: data.delta.text } };
    if (/^response\.output_text\.(delta|done)$/.test(data?.type || "")) {
      const content = data.delta ?? data.text;
      return typeof content === "string" && content ? { type: data.type, output_index: data.output_index, content_index: data.content_index, ...(data.type.endsWith("delta") ? { delta: content } : { text: content }) } : null;
    }
    return null;
  }
  async function read(response, { signal, onProgress, onActivity, extractText, waitForEOF = false, arrayDecoder, idleBeforeMs = 0, idleDuringMs = 0, idlePage } = {}) {
    releaseCompleted();
    const started = Date.now(), usage = { inputTokens: null, outputTokens: null, reasoningTokens: null, cachedInputTokens: null };
    const stats = { firstTextMs: null, firstByteMs: null, receiveMs: 0, visibleChars: 0, eventCount: 0, bytesReceived: 0, malformedEvents: 0, reasoningSeen: false, streamed: false,
      maxByteGapMs: 0, completionSignal: "", abortSignalReceived: false, readerCancelled: false, recoveredEvents: 0, recoveredChars: 0 };
    let lastByteAt = null, wireTail = "", wireChars = 0;
    // A bounded LOCAL copy before parsing. `raw` below is extracted text, not
    // the transport response; comparing it with the reader alone proves little.
    const wireTailLimit = 65536;
    function capture(value) {
      wireChars += value.length;
      wireTail = (wireTail + value).slice(-wireTailLimit);
    }
    const wireEvidence = () => ({ tail: wireTail, totalChars: wireChars, truncated: wireChars > wireTail.length });
    const unparsedEvents = [];
    let raw = "", complete = false, ended = false, terminal = false, broken = false, aborted = false, failure = "", finishReason = "", finishMessage = "", providerFailure = null;
    const state = { blocks: new Map(), responseParts: new Map() };
    function snapshot() {
      const receiveMs = Date.now() - started, duration = stats.firstTextMs == null ? 0 : receiveMs - stats.firstTextMs;
      return { ...stats, maxByteGapMs: Math.max(stats.maxByteGapMs, lastByteAt == null ? 0 : Date.now() - lastByteAt), receiveMs, visibleChars: raw.length, charactersPerSecond: duration > 0 ? raw.length * 1000 / duration : null };
    }
    function activity(bytes) {
      const at = Date.now();
      if (stats.firstByteMs == null) stats.firstByteMs = at - started;
      if (lastByteAt != null) stats.maxByteGapMs = Math.max(stats.maxByteGapMs, at - lastByteAt);
      lastByteAt = at; stats.bytesReceived += bytes;
      try { onActivity?.({ bytesReceived: stats.bytesReceived, eventCount: stats.eventCount }); } catch {}
    }
    function emit() {
      if (!onProgress) return;
      const progress = { raw, visibleChars: raw.length, phase: raw ? "writing" : stats.reasoningSeen ? "thinking" : "waiting", stats: snapshot() };
      try { Promise.resolve(onProgress(progress)).catch(() => {}); } catch { /* UI errors cannot discard received prose. */ }
    }
    function update(value, replace = false) {
      if (typeof value !== "string" || !value) return;
      if (replace && raw.startsWith(value)) return; // Ignore an older cumulative snapshot.
      if (replace && value.length < raw.length) {
        // A gateway may append a stale/shortened message snapshot with slightly
        // different punctuation. It cannot erase already delivered delta text.
        stats.ignoredShortSnapshots = (stats.ignoredShortSnapshots || 0) + 1;
        broken = true;
        return;
      }
      const next = replace ? value : raw + value;
      if (next === raw) return;
      raw = next;
      if (stats.firstTextMs === null) stats.firstTextMs = Date.now() - started;
      emit();
    }
    // OpenAI finish_reason and Anthropic message_delta are metadata, not the
    // transport terminator: a later chunk may contain text or final usage.
    function markFinish(reason, final = false) {
      if (typeof reason === "string" && reason) { finishReason = reason; complete = true; }
      if (final) { terminal = true; stats.completionSignal = "protocol_end:" + (reason || "stop"); }
    }
    function finishMetadata(value) {
      const responseId = value?.id || value?.responseId || value?.response?.id;
      const responseModel = value?.model || value?.modelVersion || value?.response?.model;
      if (typeof responseId === "string") stats.responseId = responseId;
      if (typeof responseModel === "string") stats.responseModel = responseModel;
      const choice = value?.choices?.find(item => item.index === 0) || value?.choices?.find(item => item.index == null);
      const candidate = value?.candidates?.find(item => item.index === 0) || value?.candidates?.find(item => item.index == null);
      markFinish(choice?.finish_reason || choice?.finishReason || candidate?.finishReason || candidate?.finish_reason ||
        value?.finish_reason || value?.finishReason || value?.stop_reason || value?.promptFeedback?.blockReason || value?.prompt_feedback?.block_reason);
      finishMessage = text(candidate?.finishMessage || candidate?.finish_message || choice?.finish_message || value?.finishMessage || value?.finish_message ||
        value?.promptFeedback?.blockReasonMessage || value?.prompt_feedback?.block_reason_message) || finishMessage;
    }
    function providerError(data, force = false) {
      if (data?.data?.error) data = data.data;
      if (!force && !data?.error && data?.type !== "error" && data?.type !== "response.failed") return;
      const value = data?.error || data?.response?.error || data;
      const details = { message: text(value?.message) || text(value) || text(data?.message) || "流式响应失败",
        type: text(value?.type) || text(value?.status) || text(data?.type) || "api_error", code: value?.code ?? value?.status_code ?? null };
      const prefix = details.type === "upstream_error" ? "上游服务返回错误" : "API 返回错误";
      const error = new Error(prefix + (details.code != null ? "（" + details.code + "）" : "") + "：" + details.message);
      error.code = "API_PROVIDER_ERROR"; error.providerError = details; throw error;
    }
    function event(data, eventName = "") {
      if (/^(?:ping|heartbeat)$/i.test(eventName) || /^(?:ping|heartbeat)$/i.test(data?.type)) return;
      stats.eventCount++;
      if (typeof data === "string") { update(data); return; }
      if (!data || typeof data !== "object") return;
      const value = data.data && (data.data.choices || data.data.candidates || data.data.output) ? data.data : data;
      if (eventName === "error") providerError(value, true);
      providerError(value); usageFrom(value, usage); finishMetadata(value);
      const previousReasoning = stats.reasoningSeen;
      if (usage.reasoningTokens > 0) stats.reasoningSeen = true;
      const type = value.type || eventName;
      if (/thinking|reasoning/.test(type || "")) stats.reasoningSeen = true;
      if (type === "content_block_start") {
        const block = value.content_block;
        if (hidden(block)) stats.reasoningSeen = true;
        else if (block?.type === "text") { state.blocks.set(value.index ?? 0, text(block.text)); update([...state.blocks.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v).join(""), true); }
      } else if (type === "content_block_delta") {
        if (value.delta?.type === "thinking_delta" || value.delta?.type === "signature_delta") stats.reasoningSeen = true;
        else if (value.delta?.type === "text_delta") {
          const index = value.index ?? 0; state.blocks.set(index, (state.blocks.get(index) || "") + text(value.delta.text));
          update([...state.blocks.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v).join(""), true);
        }
      } else if (type === "message_delta") markFinish(value.delta?.stop_reason);
      else if (type === "message_stop") { complete = true; terminal = true; stats.completionSignal = "message_stop"; }
      else if (type === "response.output_text.delta" || type === "response.output_text.done") {
        const key = String(value.output_index ?? 0) + ":" + String(value.content_index ?? 0);
        if (type.endsWith(".delta")) state.responseParts.set(key, (state.responseParts.get(key) || "") + text(value.delta));
        else if (typeof value.text === "string") state.responseParts.set(key, value.text);
        update([...state.responseParts.entries()].sort(([a], [b]) => { const x = a.split(":").map(Number), y = b.split(":").map(Number); return x[0] - y[0] || x[1] - y[1]; }).map(([, v]) => v).join(""), true);
      } else if (type === "response.completed" || type === "response.incomplete") {
        if (value.response) {
          usageFrom(value.response, usage);
          const body = value.response;
          if (typeof body.output_text === "string" || Array.isArray(body.output) || body.choices || body.candidates) {
            const content = extract(body, extractText); if (content) update(content, true);
          }
        }
        markFinish(type === "response.completed" ? "stop" : value.response?.incomplete_details?.reason || "incomplete", true);
        stats.completionSignal = type;
      } else if (Array.isArray(value.choices)) {
        const choice = value.choices.find((item) => item.index === 0) || value.choices.find((item) => item.index == null);
        if (choice) {
          if (reasoning(choice.delta) || reasoning(choice.message)) stats.reasoningSeen = true;
          const deltaText = partsText(choice.delta?.content);
          if (deltaText) update(deltaText);
          // Several compatible envelopes include delta:{} alongside message.
          // Read that final snapshot too, including a tail absent from deltas.
          if (choice.message) update(partsText(choice.message.content), true);
          else if (!deltaText && typeof choice.text === "string") update(choice.text);
          markFinish(choice.finish_reason);
        }
      } else if (Array.isArray(value.candidates)) {
        const candidate = value.candidates.find((item) => item.index === 0) || value.candidates.find((item) => item.index == null);
        if (candidate) {
          if (reasoning(candidate.content)) stats.reasoningSeen = true;
          update(partsText(candidate.content?.parts), value.cumulative === true || candidate.cumulative === true);
          if (candidate.finishReason) markFinish(candidate.finishReason, true);
        }
      } else if (type === "message_start") {
        if (reasoning(value.message)) stats.reasoningSeen = true;
        if (value.message?.content?.length) update(partsText(value.message.content), true);
      } else if (typeof value.output_text === "string" || value.message?.content != null || type === "message") {
        update(extract(value, extractText), true);
      } else if (typeof value.delta?.text === "string") update(value.delta.text);
      if (previousReasoning !== stats.reasoningSeen && !raw) emit();
    }
    let lineBuffer = "", eventName = "", dataLines = [];
    function joinedPackets(source) {
      // Some compatible endpoints concatenate data frames without blank lines.
      // Split at balanced JSON boundaries, never at data: inside quoted prose.
      const packets = []; let at = 0;
      const unfinished = start => packets.length ? [...packets, { unparsed: source.slice(start) }] : null;
      while (at < source.length) {
        while (/\s/.test(source[at] || "") && at < source.length) at++;
        if (source.startsWith("data:", at)) { at += 5; while (/\s/.test(source[at] || "") && at < source.length) at++; }
        if (at === source.length) break;
        if (source.startsWith("[DONE]", at)) { packets.push({ done: true }); at += 6; continue; }
        if (source[at] !== "{" && source[at] !== "[") return unfinished(at);
        const start = at, stack = []; let quoted = false, escaped = false;
        for (; at < source.length; at++) {
          const char = source[at];
          if (quoted) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === '"') quoted = false; continue; }
          if (char === '"') { quoted = true; continue; }
          if (char === "{" || char === "[") stack.push(char);
          else if (char === "}" || char === "]") {
            if (stack.pop() !== (char === "}" ? "{" : "[")) return unfinished(start);
            if (!stack.length) { at++; break; }
          }
        }
        if (quoted || stack.length) return unfinished(start);
        try { packets.push({ value: JSON.parse(source.slice(start, at)) }); } catch { return unfinished(start); }
      }
      return packets.length ? packets : null;
    }
    function unparsed(source) {
      broken = true; stats.malformedEvents++; unparsedEvents.push(source);
      // A syntactically broken packet can still contain a received text prefix.
      // Preserve it on normal EOF/DONE too, not only on a network exception.
      const recovered = recoverPacket(source);
      if (recovered) {
        const before = raw.length; event(recovered);
        if (raw.length > before) { stats.recoveredEvents++; stats.recoveredChars += raw.length - before; }
      }
    }
    function dispatch() {
      if (!dataLines.length) { eventName = ""; return; }
      const data = dataLines.join("\n"), name = eventName;
      dataLines = []; eventName = "";
      if (data.trim() === "[DONE]") { ended = !waitForEOF; complete = true; stats.completionSignal = "done_marker"; return; }
      let packets;
      try { packets = [{ value: JSON.parse(data) }]; }
      catch {
        packets = joinedPackets(data);
        if (!packets) {
          if (name === "error") providerError({ message: data, type: "error" }, true);
          if (/^[\s]*[{\[]/.test(data)) { unparsed(data); return; }
          event(data, name);
          return;
        }
      }
      for (const packet of packets) {
        if (packet.done) { ended = !waitForEOF; complete = true; stats.completionSignal = "done_marker"; if (ended) break; else continue; }
        if (packet.unparsed) { unparsed(packet.unparsed); continue; }
        event(packet.value, name);
      }
    }
    function line(value) {
      if (!value) { dispatch(); return; }
      if (value[0] === ":") return;
      const colon = value.indexOf(":"), field = colon < 0 ? value : value.slice(0, colon);
      let content = colon < 0 ? "" : value.slice(colon + 1); if (content[0] === " ") content = content.slice(1);
      if (field === "data") dataLines.push(content); else if (field === "event") eventName = content;
    }
    function feed(value, flush = false) {
      lineBuffer += value;
      let start = 0;
      for (let i = 0; i < lineBuffer.length; i++) {
        if (lineBuffer[i] !== "\r" && lineBuffer[i] !== "\n") continue;
        if (lineBuffer[i] === "\r" && i + 1 === lineBuffer.length && !flush) break;
        line(lineBuffer.slice(start, i));
        if (lineBuffer[i] === "\r" && lineBuffer[i + 1] === "\n") i++;
        start = i + 1; if (ended) break;
      }
      lineBuffer = ended ? "" : lineBuffer.slice(start);
      if (flush && !ended) { if (lineBuffer) line(lineBuffer); lineBuffer = ""; dispatch(); }
      else if (!ended && dataLines.length) {
        // Standard multiline SSE JSON still waits until balanced. For gateways
        // omitting blank separators, a complete API envelope is unambiguous and
        // can be delivered now rather than buffering minutes of paid output.
        const packets = joinedPackets(dataLines.join("\n"));
        if (packets?.every(packet => packet.done || packet.value && typeof packet.value === "object" &&
          (envelope(packet.value) || packet.value.type || packet.value.usage || packet.value.usageMetadata))) dispatch();
      }
    }
    emit();
    const reader = response.body?.getReader?.(), decoder = new TextDecoder();
    // Some compatible endpoints ignore stream:true or mislabel a JSON body as
    // event-stream. Sniff the first actual field so neither case requires retry.
    let wire = "", mode = "unknown";
    const json = { at: 0, root: -1, stack: [], quote: false, escape: false, stopped: false };
    const envelope = (value) => Array.isArray(value) ? value.some(envelope) : !!(value && typeof value === "object" &&
      (Array.isArray(value.choices) || Array.isArray(value.candidates) || Array.isArray(value.output) || typeof value.output_text === "string" ||
        value.type === "message" && Array.isArray(value.content) || value.error || value.data && envelope(value.data)));
    function completeJson() {
      if (json.stopped) return false;
      for (; json.at < wire.length; json.at++) {
        const c = wire[json.at];
        if (json.root < 0) {
          if (/\s|\uFEFF/.test(c)) continue;
          if (c !== "{" && c !== "[") { json.stopped = true; return false; }
          json.root = json.at;
        }
        if (json.quote) {
          if (json.escape) json.escape = false;
          else if (c === "\\") json.escape = true;
          else if (c === '"') json.quote = false;
          continue;
        }
        if (c === '"') { json.quote = true; continue; }
        if (c === "{" || c === "[") json.stack.push(c);
        else if (c === "}" || c === "]") {
          if (json.stack.pop() !== (c === "}" ? "{" : "[")) { json.stopped = true; return false; }
          if (!json.stack.length) {
            json.stopped = true;
            try {
              const value = JSON.parse(wire.slice(json.root, json.at + 1));
              if (envelope(value)) { wire = wire.slice(json.root, json.at + 1); return true; }
            } catch {}
            return false;
          }
        }
      }
      return false;
    }
    let array = null, tryArray = Boolean(arrayDecoder);
    function feedArray(chunk) {
      if (array.feed(chunk)) return true;
      if (array.supported) throw new Error("接口返回的流式数组格式不完整。");
      array = null; tryArray = false; return false;
    }
    try {
      if (reader) {
        let lastDataAt = Date.now();
        while (!ended) {
          const idleLimit = raw ? idleDuringMs : idleBeforeMs;
          const chunk = await readChunk(reader, signal, idleLimit ? idleLimit - (Date.now() - lastDataAt) : null, idlePage, idleLimit);
          const packetCount = stats.eventCount;
          if (chunk.done) { stats.httpEOF = true; stats.completionSignal ||= complete ? "eof_after_finish" : "eof_without_finish"; break; }
          activity(chunk.value.byteLength);
          const decoded = decoder.decode(chunk.value, { stream: true }); capture(decoded);
          if (mode === "array") feedArray(decoded);
          else if (mode === "sse") { feed(decoded); if (terminal && !waitForEOF) ended = true; }
          else {
            wire += decoded;
            if (tryArray && /^\s*\[/.test(wire)) {
              let part = decoded;
              if (!array) {
                array = arrayDecoder(packet => packet && (packet.candidates || packet.choices || packet.error || packet.usageMetadata), packet => {
                  mode = "array"; stats.streamed = true; wire = ""; event(packet);
                });
                part = wire;
              }
              feedArray(part);
            }
            else if (/^\s*(?:data:|event:|:|id:|retry:)/.test(wire)) { mode = "sse"; stats.streamed = true; feed(wire.replace(/^\uFEFF/, "")); wire = ""; }
            else if (!waitForEOF && completeJson()) { ended = true; stats.completionSignal = "complete_json"; }
            if (terminal && !waitForEOF) ended = true;
          }
          if (mode !== "sse" || stats.eventCount !== packetCount) lastDataAt = Date.now();
        }
        const tail = decoder.decode(); capture(tail);
        if (mode === "sse") feed(tail, true);
        else if (mode === "array") {
          feedArray(tail);
          if (array.closed) { complete = true; stats.completionSignal ||= "complete_json"; }
          else { broken = true; if (array.remainder) unparsed(array.remainder); }
        } else wire += tail;
      } else {
        if (signal?.aborted) throw abortError();
        wire = await response.text(); capture(wire); activity(new TextEncoder().encode(wire).byteLength);
        if (/^\s*(?:data:|event:|:|id:|retry:)/.test(wire)) { mode = "sse"; stats.streamed = true; feed(wire.replace(/^\uFEFF/, ""), true); wire = ""; }
      }
      if (mode !== "sse" && mode !== "array") {
        let payload;
        try { payload = JSON.parse(wire); }
        catch {
          const recovered = recoverPacket(wire);
          if (recovered) { unparsed(wire); }
          else { update(wire); broken = /^[\s]*[{\[]/.test(wire); }
          complete = !broken;
        }
        if (payload !== undefined) {
          if (Array.isArray(payload) && payload.some((part) => part?.choices || part?.candidates)) payload.forEach((part) => event(part));
          else { providerError(payload); usageFrom(payload, usage); update(extract(payload, extractText), true); }
          const unwrapped = payload?.data || payload;
          if (reasoning(unwrapped) || unwrapped?.choices?.[0]?.message && reasoning(unwrapped.choices[0].message) || unwrapped?.candidates?.[0]?.content && reasoning(unwrapped.candidates[0].content)) stats.reasoningSeen = true;
          if (usage.reasoningTokens > 0) stats.reasoningSeen = true;
          finishMetadata(unwrapped);
          complete = true; stats.completionSignal ||= "complete_json";
        }
      }
    } catch (error) {
      aborted = signal?.aborted || error.name === "AbortError";
      providerFailure = error.providerError || null;
      if (!providerFailure) {
        // A pause can land after text bytes arrive but before the SSE separator.
        const pending = mode === "array" ? array.remainder : mode === "sse" ? [...dataLines, ...lineBuffer.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).replace(/^ /, ""))].join("\n") : wire;
        if (pending) {
          try {
            let packets;
            try { packets = [{ value: JSON.parse(pending) }]; }
            catch { const partial = recoverPacket(pending); packets = joinedPackets(pending) || (partial ? [{ value: partial }] : []); }
            for (const { value: packet } of packets) {
              if (packet && (mode === "sse" || packet.choices || packet.candidates || packet.type || packet.data)) {
                const before = raw.length; event(packet);
                if (raw.length > before) { stats.recoveredEvents++; stats.recoveredChars += raw.length - before; }
              }
            }
          } catch (recoveredError) {
            if (recoveredError.providerError) {
              stats.transportErrorAlongsideProviderError = error.message || String(error);
              providerFailure = recoveredError.providerError; error = recoveredError;
            }
          }
        }
      }
      const unfinished = providerFailure ? "" : mode === "sse"
        ? (dataLines.length || /(?:^|\n)data:/.test(lineBuffer) ? [...dataLines, lineBuffer].filter(Boolean).join("\n") : "")
        : /^API 返回错误：/.test(error.message || "") ? "" : wire;
      if (unfinished) { unparsedEvents.push(unfinished); stats.malformedEvents++; }
      stats.abortSignalReceived = Boolean(signal?.aborted);
      stats.readerCancelled = Boolean(signal?.aborted);
      if (providerFailure) { ended = true; stats.completionSignal = "provider_error"; }
      else stats.completionSignal ||= aborted ? "aborted" : "read_error";
      if (error.code === "EPHONE_STREAM_IDLE") { stats.idleProtection = true; stats.completionSignal = "idle_protection"; }
      broken = true; failure = aborted ? "生成已停止" : error.message || String(error);
      if (!raw && !aborted) { error.partialRaw = raw; error.wireEvidence = wireEvidence(); error.unparsedEvents = unparsedEvents; error.stats = snapshot(); error.finishReason = finishReason; error.finishMessage = finishMessage; error.usage = usage; throw error; }
    } finally {
      if (reader && stats.httpEOF) {
        // Novel requests consume the entire HTTP body, even when a compatible
        // provider sends an early protocol marker. Never cancel a live paid
        // response on a marker or output length. Idle protection is opt-in.
        try { reader.releaseLock(); } catch {}
      } else if (reader && ended && !aborted) {
        drainCompleted(reader, signal);
      } else if (reader) {
        if (aborted || broken) { stats.readerCancelled = true; Promise.resolve(reader.cancel()).catch(() => {}); }
        try { reader.releaseLock(); } catch {}
      }
    }
    stats.reasoningSeen ||= usage.reasoningTokens > 0;
    emit();
    return { raw, partial: broken || !complete || !!finishReason && !/^(?:stop|end_turn|stop_sequence)$/i.test(finishReason),
      aborted, finishReason, finishMessage, usage, unparsedEvents, wireEvidence: wireEvidence(), providerError: providerFailure, stats: snapshot(), ...(failure ? { error: failure } : unparsedEvents.length ? { error: "收到" + unparsedEvents.length + "个格式异常的数据包，原始片段已保留，正文可能不完整。" } : {}) };
  }
  return Object.freeze({ read, releaseCompleted });
});
