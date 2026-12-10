const version = new URL(self.location.href).search;
importScripts("./api-stream-http.js" + version);

function receive(port) {
  const controller = new AbortController();
  let started = false, response;
  port.onmessage = async ({ data }) => {
    if (data.type === "ping") { port.postMessage({ type: "pong" }); return; }
    if (data.type === "abort") { controller.abort(); return; }
    if (started || data.type !== "request") return;
    started = true;
    const { url, useXHR, options } = data;
    try {
      const init = { ...options, signal: controller.signal };
      response = useXHR && EPhoneStreamHTTP.canUse(url, init)
        ? await EPhoneStreamHTTP.request(url, init) : await fetch(url, init);
      port.postMessage({ type: "headers", status: response.status, statusText: response.statusText,
        headers: [...response.headers], url: response.url });
      const reader = response.body?.getReader();
      if (reader) {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            port.postMessage({ type: "chunk", value }, [value.buffer]);
          }
        } finally { reader.releaseLock(); }
      }
      port.postMessage({ type: "finish", diagnostics: response.ephoneReceiveDiagnostics });
    } catch (error) {
      port.postMessage({ type: "error", aborted: controller.signal.aborted,
        diagnostics: response?.ephoneReceiveDiagnostics });
    } finally { port.close(); }
  };
  port.postMessage({ type: "ready" });
}

if ("onconnect" in self) self.addEventListener("connect", ({ ports }) => receive(ports[0]));
else receive(self);
