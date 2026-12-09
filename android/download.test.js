const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const code = fs.readFileSync(require.resolve("../android-download.js"), "utf8");

function setup(onMessage = () => "ok") {
  const sent = [];
  const fallback = Symbol("browser download");
  const port = {
    postMessage(data) {
      const message = JSON.parse(data);
      sent.push(message);
      queueMicrotask(() => this.onmessage({ data: onMessage(message) }));
    },
  };
  let listener;
  const window = {
    addEventListener(event, callback) { listener = callback; },
    streamSaver: { createWriteStream: () => fallback },
  };
  vm.runInNewContext(code, { window, WritableStream, Uint8Array, btoa });
  const connect = (source = null) => listener({ source, data: "ephone.android.download", ports: [port] });
  return { downloads: window.EPhoneAndroidDownloads, sent, connect, fallback };
}

test("browser downloads retain StreamSaver and ignore page messages", () => {
  const { downloads, connect, fallback } = setup();
  connect({});
  assert.equal(downloads.connected, false);
  assert.equal(downloads.createWriteStream("backup.zip"), fallback);
});

test("Android backup streams all bytes in bounded chunks before closing", async () => {
  const { downloads, sent, connect } = setup();
  connect();
  const data = Uint8Array.from({ length: 140000 }, (_, index) => index % 256);
  const writer = downloads.createWriteStream("备份.zip").getWriter();
  await writer.write(data);
  await writer.close();
  assert.deepEqual(sent.map(message => message.type), ["open", "chunk", "chunk", "chunk", "close"]);
  assert.equal(sent[0].name, "备份.zip");
  const chunks = sent.filter(message => message.type === "chunk");
  assert.ok(chunks.every(message => message.content.length <= 65536));
  assert.deepEqual(Buffer.concat(chunks.map(message => Buffer.from(message.content, "base64"))), Buffer.from(data));
});

test("cancelled file picker permits a fresh save", async () => {
  let cancel = true;
  const { downloads, connect } = setup(message => {
    if (!cancel || message.type !== "open") return "ok";
    cancel = false;
    return "已取消保存";
  });
  connect();
  const cancelled = downloads.createWriteStream("cancelled.zip").getWriter();
  await assert.rejects(cancelled.closed, /已取消保存/);
  const retry = downloads.createWriteStream("retry.zip").getWriter();
  await retry.write(new Uint8Array([1]));
  await retry.close();
});
