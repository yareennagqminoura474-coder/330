(function () {
  "use strict";
  const visible = message => message && !message.isHidden && message.timestamp != null;
  const idOf = row => (row?.matches("[data-timestamp]") ? row : row?.querySelector("[data-timestamp]"))?.dataset.timestamp;
  const prefix = space => "ephone.groupReading.[" + JSON.stringify(space) + ",";
  const key = (space, chat) => prefix(space) + JSON.stringify(String(chat)) + "]";
  function read(space, chat) {
    try { return JSON.parse(localStorage.getItem(key(space, chat))); } catch { return null; }
  }
  function write(space, chat, record) {
    try { localStorage.setItem(key(space, chat), JSON.stringify(record)); } catch { /* The open chat still supports navigation when storage is full. */ }
  }
  // Only group reading coordinates participate in a space restore. Construct
  // each key here, never accept an arbitrary storage key from a backup.
  function restore(space, rows, replace) {
    const changes = new Map();
    if (replace) {
      const scope = prefix(space);
      for (let i = 0; i < localStorage.length; i++) {
        const existing = localStorage.key(i);
        if (existing?.startsWith(scope)) changes.set(existing, null);
      }
    }
    for (const row of rows) changes.set(key(space, row.id), JSON.stringify(row.position));
    const previous = new Map();
    function undo() {
      for (const [id, value] of [...previous].reverse()) {
        if (value === null) localStorage.removeItem(id);
        else localStorage.setItem(id, value);
      }
    }
    try {
      for (const [id, value] of changes) {
        previous.set(id, localStorage.getItem(id));
        if (value === null) localStorage.removeItem(id);
        else localStorage.setItem(id, value);
      }
    } catch (error) { undo(); throw error; }
    return undo;
  }
  function reference(history, timestamp) {
    const index = history.findIndex(message => visible(message) && String(message.timestamp) === timestamp);
    if (index < 0) return null;
    const nearby = [];
    for (const step of [1, -1]) {
      for (let at = index + step, count = 0; at >= 0 && at < history.length && count < 2; at += step) {
        if (visible(history[at])) { nearby.push(String(history[at].timestamp)); count++; }
      }
    }
    return { timestamp, nearby, index };
  }
  function locate(history, ref, fallback = true) {
    if (!ref) return -1;
    for (const timestamp of [ref.timestamp, ...(ref.nearby || [])]) {
      const found = history.findIndex(message => visible(message) && String(message.timestamp) === timestamp);
      if (found >= 0) return found;
    }
    if (!fallback) return -1;
    const start = Math.min(Math.max(0, Number(ref.index) || 0), history.length - 1);
    for (let i = start; i < history.length && i >= 0; i++) if (visible(history[i])) return i;
    for (let i = start - 1; i >= 0; i--) if (visible(history[i])) return i;
    return -1;
  }
  function firstUnread(history, boundary) {
    if (!boundary) return -1;
    const end = locate(history, boundary, false);
    if (end < 0 && !boundary.empty) return -1;
    return history.findIndex((message, i) => i > end && visible(message));
  }
  function capture(scroller, history, boundary) {
    const rows = scroller.querySelectorAll(":scope > .message-wrapper");
    const top = scroller.getBoundingClientRect().top;
    let anchor, last, offset;
    for (const row of rows) {
      const id = idOf(row);
      if (id == null) continue;
      last = id;
      if (anchor != null || row.getBoundingClientRect().bottom <= top + 1) continue;
      anchor = id;
      offset = row.getBoundingClientRect().top - top;
    }
    if (anchor == null && history.some(visible)) return null;
    return { anchor: reference(history, anchor), offset, atEnd: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 3,
      boundary: boundary || reference(history, last) || { empty: true } };
  }
  window.EPhoneGroupReading = { read, write, restore, locate, firstUnread, capture };
})();
