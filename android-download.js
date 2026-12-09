(() => {
  "use strict";
  let port, transfer, pending;
  window.addEventListener("message", event => {
    if (event.source !== null || event.data !== "ephone.android.download" || event.ports.length !== 1 || port) return;
    port = event.ports[0];
    port.onmessage = ({ data }) => {
      const operation = pending;
      pending = null;
      if (!operation) return;
      if (data === "ok") operation.resolve();
      else operation.reject(new Error(String(data)));
    };
  });

  function send(type, details) {
    return new Promise((resolve, reject) => {
      pending = { resolve, reject };
      try { port.postMessage(JSON.stringify({ type, ...details })); }
      catch (error) { pending = null; reject(error); }
    });
  }

  function createWriteStream(name) {
    if (!port) return window.streamSaver.createWriteStream(name);
    if (transfer) return new WritableStream({ start() { throw new Error("已有文件正在保存"); } });
    transfer = true;
    return new WritableStream({
      async start() {
        try { await send("open", { name }); }
        catch (error) { transfer = false; throw error; }
      },
      async write(value) {
        try {
          const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
          for (let offset = 0; offset < bytes.length; offset += 49152) {
            const data = bytes.subarray(offset, offset + 49152);
            await send("chunk", { content: btoa(String.fromCharCode(...data)) });
          }
        } catch (error) {
          try { await send("abort"); } catch {}
          transfer = false;
          throw error;
        }
      },
      async close() {
        try { await send("close"); } finally { transfer = false; }
      },
      async abort() {
        try { await send("abort"); } finally { transfer = false; }
      },
    });
  }

  async function saveBlob(url, name) {
    try {
      if (!port || !url.startsWith("blob:" + location.origin + "/")) throw new Error("文件链接已失效");
      const response = await fetch(url);
      if (!response.ok || !response.body) throw new Error("无法读取文件");
      await response.body.pipeTo(createWriteStream(name));
    } catch (error) { alert("文件未保存。" + error.message); }
  }

  window.EPhoneAndroidDownloads = Object.freeze({ get connected() { return Boolean(port); }, createWriteStream, saveBlob });
})();
