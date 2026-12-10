(function (root) {
  "use strict";
  const script = new URL(document.currentScript.src);
  const workerURL = new URL("./novel-background-worker.js" + script.search, script);
  const activeWorkers = new Set();

  const useDedicatedWorker = () => typeof root.SharedWorker !== "function" &&
    root.navigator.userAgent.includes(" EphoneAndroid/") && typeof root.Worker === "function";

  function canUse(input, options) {
    if ((!root.navigator.serviceWorker?.controller || typeof root.SharedWorker !== "function") && !useDedicatedWorker() ||
        typeof root.TransformStream !== "function" || options.targetAddressSpace ||
        typeof input !== "string" && !(input instanceof URL) ||
        options.mode === "no-cors" || typeof options.body !== "string" ||
        String(options.method || "").toUpperCase() !== "POST") return false;
    try {
      const url = new URL(input, location.href);
      return url.protocol === "https:" && !url.username && !url.password &&
        url.hostname.includes(".") && !/(?:\.localhost|\.local|\.internal)$|^\d+(?:\.\d+){3}$/i.test(url.hostname);
    } catch { return false; }
  }

  // The ordinary transport is used only if the worker never accepted a POST.
  function request(url, options, fallback) {
    const { signal, ephoneReceiveMode, ...transport } = options;
    const useXHR = ephoneReceiveMode === "xhr" && root.EPhoneStreamHTTP?.canUse(url, transport);
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(signal.reason); return; }
      let worker;
      const dedicated = useDedicatedWorker();
      try { worker = dedicated ? new Worker(workerURL) : new SharedWorker(workerURL); }
      catch { resolve(Promise.resolve().then(fallback)); return; }
      activeWorkers.add(worker);
      const port = dedicated ? worker : worker.port;
      const diagnostics = { transport: "background worker", end: "receiving", cancelledBy: "" };
      let sent = false, finished = false, response, writer, probe;
      let writes = Promise.resolve();
      const checkWorker = () => {
        clearTimeout(probe);
        if (document.hidden || !sent || finished) return;
        port.postMessage({ type: "ping" });
        probe = setTimeout(() => finish(new TypeError("后台接收已停止")), 10000);
      };
      const closed = () => {
        clearTimeout(startup);
        clearTimeout(probe);
        clearInterval(watchdog);
        document.removeEventListener("visibilitychange", checkWorker);
        signal?.removeEventListener("abort", stop);
        if (dedicated) worker.terminate();
        else port.close();
        activeWorkers.delete(worker);
      };
      function finish(error, received = {}) {
        if (finished) return;
        finished = true;
        Object.assign(diagnostics, received, { transport: "background worker",
          end: received.end || (error ? error.name === "AbortError" ? "aborted" : "network_error" : "http_eof") });
        closed();
        if (!response) {
          const failure = error || new TypeError("后台接收未返回 HTTP 响应");
          if (failure instanceof TypeError) failure.ephoneTransport = "background worker";
          reject(failure);
          return;
        }
        if (writer) void writes.then(() => error ? writer.abort(error) : writer.close()).catch(() => {});
      }
      function stop() {
        diagnostics.cancelledBy = "signal";
        if (sent) port.postMessage({ type: "abort" });
        finish(signal.reason || new DOMException("已停止", "AbortError"));
      }
      function unavailable() {
        if (finished) return;
        if (sent) { finish(new TypeError("后台接收异常中断")); return; }
        finished = true;
        closed();
        resolve(Promise.resolve().then(fallback));
      }
      const startup = setTimeout(unavailable, 1500);
      const watchdog = setInterval(checkWorker, 30000);
      worker.onerror = event => { event.preventDefault(); unavailable(); };
      document.addEventListener("visibilitychange", checkWorker);
      signal?.addEventListener("abort", stop, { once: true });
      port.onmessage = ({ data }) => {
        if (finished) return;
        if (data.type === "ready" && !sent) {
          try {
            const headers = [...new Headers(transport.headers)];
            const input = new URL(url, location.href).href;
            port.postMessage({ type: "request", url: input, useXHR,
              options: { method: transport.method, headers, body: transport.body, credentials: transport.credentials,
                redirect: transport.redirect, mode: transport.mode, referrerPolicy: transport.referrerPolicy, cache: transport.cache } });
            sent = true;
            clearTimeout(startup);
          } catch { unavailable(); }
        } else if (data.type === "headers") {
          const stream = [204, 205, 304].includes(data.status) ? null : new TransformStream();
          writer = stream?.writable.getWriter();
          response = new Response(stream?.readable || null, data);
          Object.defineProperties(response, {
            url: { value: data.url },
            ephoneTransport: { value: "background worker" },
            ephoneReceiveDiagnostics: { value: diagnostics },
          });
          writer?.closed.catch(() => { if (!finished) port.postMessage({ type: "abort" }); });
          resolve(response);
        } else if (data.type === "chunk" && writer) {
          writes = writes.then(() => writer.write(data.value)).catch(() => {});
        } else if (data.type === "finish") finish(null, data.diagnostics);
        else if (data.type === "error") finish(data.aborted ? new DOMException("已停止", "AbortError") : new TypeError("network error"), data.diagnostics);
        else if (data.type === "pong") clearTimeout(probe);
      };
    });
  }
  root.EPhoneNovelBackgroundHTTP = { canUse, request };
})(window);
