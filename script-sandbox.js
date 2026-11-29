// The iframe has an opaque origin. Its blob worker inherits its CSP, including
// connect-src 'none'. Scripts never execute on the UI thread or receive a host object.
(function (root) {
  "use strict";
  function workerRuntime() {
    const send = self.postMessage.bind(self);
    let started = false, id, variables, buttons, context;
    const listeners = new Map();
    const report = e => send({ type: "error", text: String(e?.message || e).slice(0, 1200) });
    function ownVariables(options) {
      if (options?.type !== "script" || options.script_id && options.script_id !== id)
        throw new Error("小手机只开放本脚本的变量。");
    }
    const getVariables = options => { ownVariables(options); return structuredClone(variables); };
    function replaceVariables(next, options) {
      ownVariables(options);
      if (!next || typeof next !== "object" || Array.isArray(next)) throw new TypeError("变量应是 JSON 对象。");
      const json = JSON.stringify(next);
      if (json.length > 256000) throw new RangeError("脚本变量超过 25 万字符。");
      variables = JSON.parse(json);
      send({ type: "variables", json });
    }
    function eventOn(name, handler) {
      if (typeof handler !== "function") throw new TypeError("事件需要回调函数。");
      let set = listeners.get(name);
      if (!set) listeners.set(name, set = new Set());
      set.add(handler);
      return { stop: () => set.delete(handler) };
    }
    function eventOnce(name, handler) {
      const event = eventOn(name, async (...args) => { event.stop(); await handler(...args); });
      return event;
    }
    const getButtonEvent = name => "script:button:" + String(name);
    function replaceScriptButtons(next) {
      if (!Array.isArray(next) || next.length > 24) throw new TypeError("脚本最多可注册 24 个按钮。");
      buttons = next.map(button => ({ name: String(button.name).trim().slice(0, 60), visible: button.visible !== false })).filter(button => button.name);
      send({ type: "buttons", buttons });
    }
    async function emit(name, payload) {
      for (const fn of [...listeners.get(name) || []]) await fn(structuredClone(payload));
    }
    const logger = {};
    for (const level of ["log", "info", "warn", "error"]) logger[level] = (...args) => {
      const text = args.map(value => {
        if (typeof value === "string") return value;
        try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
      }).join(" ");
      send({ type: "log", level, text: text.slice(0, 1200) });
    };
    self.addEventListener("unhandledrejection", event => { event.preventDefault(); report(event.reason); });
    self.addEventListener("message", async ({ data }) => {
      try {
        if (data.type === "start" && !started) {
          started = true;
          ({ id, variables, buttons, context } = data);
          const api = { getScriptId: () => id, getVariables, replaceVariables, eventOn, eventOnce,
            getButtonEvent, eventOnButton: (name, handler) => eventOn(getButtonEvent(name), handler),
            getScriptButtons: () => structuredClone(buttons), replaceScriptButtons,
            getContext: () => structuredClone(context) };
          Object.assign(self, api, { TavernHelper: Object.freeze(api), console: logger });
          const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
          await new AsyncFunction("TavernHelper", "console", data.content)(self.TavernHelper, logger);
          send({ type: "ready" });
        } else if (started && data.type === "event") {
          if (data.context) context = data.context;
          try { await emit(data.name, data.payload); }
          finally { send({ type: "eventDone", id: data.id }); }
        }
      } catch (error) { report(error); }
    });
  }
  function iframeRuntime(source) {
    window.addEventListener("message", event => {
      if (event.source !== parent || event.data !== "ephone-local-script" || !event.ports.length) return;
      const port = event.ports[0];
      try {
        const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
        const worker = new Worker(url);
        addEventListener("pagehide", () => worker.terminate(), { once: true });
        URL.revokeObjectURL(url);
        port.onmessage = e => worker.postMessage(e.data);
        worker.onmessage = e => port.postMessage(e.data);
        worker.onerror = e => port.postMessage({ type: "error", text: e.message || "脚本运行环境发生错误。", fatal: true });
        port.postMessage({ type: "connected" });
      } catch (e) { port.postMessage({ type: "error", text: e.message }); }
    }, { once: true });
  }
  const csp = "default-src 'none'; connect-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; base-uri 'none'; form-action 'none'";
  const srcdoc = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
    "<script>(" + iframeRuntime.toString() + ")(" + JSON.stringify("(" + workerRuntime.toString() + ")()").replace(/</g, "\\u003c") + ")</" + "script>";
  function create(payload, notify) {
    const frame = root.document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.title = "脚本运行环境";
    frame.hidden = true;
    frame.srcdoc = srcdoc;
    const channel = new MessageChannel(), timers = new Map();
    let disposed = false, ready = false, counter = 0, sentStart = false;
    const fail = text => { notify({ type: "error", text, fatal: true }); close(); };
    const startup = root.setTimeout(() => fail("脚本启动超时，已停止。"), 6000);
    function close() {
      if (disposed) return;
      disposed = true;
      root.clearTimeout(startup);
      for (const timer of timers.values()) root.clearTimeout(timer);
      timers.clear();
      channel.port1.close();
      frame.remove();
    }
    channel.port1.onmessage = ({ data }) => {
      if (disposed || !data || typeof data !== "object") return;
      if (data.type === "connected" && !sentStart) {
        sentStart = true;
        channel.port1.postMessage({ ...payload, type: "start" });
        return;
      }
      if (data.type === "ready") {
        ready = true;
        root.clearTimeout(startup);
      } else if (data.type === "eventDone") {
        root.clearTimeout(timers.get(data.id));
        timers.delete(data.id);
        return;
      }
      notify(data);
      if (data.type === "error" && !ready) close();
    };
    frame.addEventListener("load", () => {
      if (!disposed) frame.contentWindow.postMessage("ephone-local-script", "*", [channel.port2]);
    }, { once: true });
    root.document.body.append(frame);
    return {
      close,
      emit(name, payload, context) {
        if (disposed) return;
        const id = ++counter;
        timers.set(id, root.setTimeout(() => fail("脚本事件处理超时，已停止。"), 6000));
        channel.port1.postMessage({ type: "event", id, name, payload, context });
      },
    };
  }
  root.EPhoneScriptSandbox = { create };
})(window);
