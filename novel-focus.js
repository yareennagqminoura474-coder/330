(function (root) {
  "use strict";
  const key = "ephone_novel_reading_style_v1";
  const defaults = { size: 17, leading: 1.8, pace: 4, paper: "auto" };

  // Pin a visible character across reflow. Whole-chapter percentages drift
  // when a chapter also contains fixed-size cards, equations and headings.
  function lineAnchor(host, body) {
    if (!body || !host.scrollTop) return null;
    const y = host.getBoundingClientRect().top + 4;
    if (body.getBoundingClientRect().top >= y) return null;
    const range = document.createRange();
    const nodes = Array.from(body.childNodes);
    let lo = 0, hi = nodes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      range.selectNode(nodes[mid]);
      if (range.getBoundingClientRect().bottom > y) hi = mid;
      else lo = mid + 1;
    }
    const node = nodes[lo];
    if (!node) return null;
    if (node.nodeType === Node.TEXT_NODE && node.length) {
      lo = 0; hi = node.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        range.setStart(node, mid); range.setEnd(node, mid + 1);
        if (range.getBoundingClientRect().bottom > y) hi = mid;
        else lo = mid + 1;
      }
      range.setStart(node, lo); range.setEnd(node, lo + 1);
    } else range.selectNode(node);
    const before = range.getBoundingClientRect().top;
    return () => { host.scrollTop += range.getBoundingClientRect().top - before; };
  }

  function create(reading) {
    const screen = document.getElementById("gr-reader-screen");
    const host = document.getElementById("gr-reader-content");
    const get = name => document.getElementById("gr-focus-" + name);
    const panel = get("panel"), play = get("play"), position = get("position");
    const papers = Array.from(get("papers").querySelectorAll("button"));
    const prefs = { ...defaults };
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (papers.some(button => button.dataset.paper === saved?.paper)) prefs.paper = saved.paper;
      for (const name of ["size", "leading", "pace"]) {
        if (!Number.isFinite(saved?.[name])) continue;
        get(name).value = saved[name];
        prefs[name] = get(name).valueAsNumber;
      }
    } catch { /* Use in-memory preferences if storage isn't available. */ }

    let active = false, frame = 0, wakeLock = null, run = 0;
    const body = () => host.querySelector(".gr-chapter-text, #gr-live-preview-content");
    const distance = () => Math.max(0, host.scrollHeight - host.clientHeight);
    function progress() {
      if (!active) return;
      const max = distance();
      const fraction = max ? Math.min(1, Math.max(0, host.scrollTop / max)) : 1;
      const percent = max - host.scrollTop > 1 ? Math.min(99, Math.round(100 * fraction))
        : max || body()?.firstChild ? 100 : 0;
      const label = percent + "%";
      get("line").style.transform = "scaleX(" + (max ? fraction : percent / 100) + ")";
      if (get("percent").textContent !== label) get("percent").textContent = label;
      if (!frame) play.disabled = max - host.scrollTop <= 1;
      position.disabled = !max;
      if (!panel.open || document.activeElement !== position) position.value = percent;
      position.nextElementSibling.value = position.value + "%";
    }
    function applyStyle(save) {
      const restore = save && lineAnchor(host, body());
      screen.style.setProperty("--gr-read-size", prefs.size + "px");
      screen.style.setProperty("--gr-read-leading", prefs.leading);
      screen.dataset.paper = prefs.paper;
      for (const button of papers) button.setAttribute("aria-pressed", button.dataset.paper === prefs.paper);
      for (const name of ["size", "leading", "pace"]) {
        const input = get(name);
        input.value = prefs[name];
        input.nextElementSibling.value = prefs[name] + (name === "pace" ? " 档" : "");
      }
      if (restore) restore();
      if (save) {
        try { localStorage.setItem(key, JSON.stringify(prefs)); } catch {}
        progress();
      }
    }
    applyStyle(false);
    for (const name of ["size", "leading", "pace"]) {
      get(name).oninput = event => { prefs[name] = event.target.valueAsNumber; applyStyle(true); };
    }
    for (const button of papers) button.onclick = () => { prefs.paper = button.dataset.paper; applyStyle(true); };
    get("reset").onclick = () => { Object.assign(prefs, defaults); applyStyle(true); };
    position.oninput = () => {
      host.scrollTop = distance() * position.valueAsNumber / 100;
      position.nextElementSibling.value = position.value + "%";
    };
    get("settings").onclick = get("percent").onclick = () => {
      pause();
      progress();
      panel.showModal();
    };
    get("done").onclick = () => panel.close();
    panel.addEventListener("close", () => { if (active) void reading.flush(); });
    panel.addEventListener("click", event => {
      if (event.target === panel && event.clientY < panel.getBoundingClientRect().top) panel.close();
    });

    function pause() {
      if (!frame) return;
      cancelAnimationFrame(frame);
      frame = 0;
      run++;
      reading.autoScroll(false);
      if (wakeLock) void wakeLock.release().catch(() => {});
      wakeLock = null;
      play.textContent = "自动滚屏";
      play.setAttribute("aria-pressed", "false");
      progress();
    }
    play.onclick = () => {
      if (frame) return pause();
      if (!active || document.hidden || distance() - host.scrollTop <= 1) return;
      const token = ++run;
      // Only this explicit reading session may hold the screen awake.
      if (navigator.wakeLock) navigator.wakeLock.request("screen").then(lock => {
        if (token !== run) return lock.release();
        wakeLock = lock;
      }).catch(() => {});
      reading.autoScroll(true);
      play.textContent = "暂停滚屏";
      play.setAttribute("aria-pressed", "true");
      let last = performance.now(), remainder = 0;
      const speed = [0, 4, 7, 10, 14, 18, 23, 29, 36, 45, 56][prefs.pace];
      function tick(now) {
        if (token !== run) return;
        if (document.hidden || !screen.classList.contains("active")) return pause();
        remainder += Math.min(100, Math.max(0, now - last)) * speed / 1000;
        last = now;
        if (remainder >= 1) {
          host.scrollTop += Math.floor(remainder);
          remainder %= 1;
          if (distance() - host.scrollTop <= 1) return pause();
        }
        frame = requestAnimationFrame(tick);
      }
      frame = requestAnimationFrame(tick);
    };
    host.addEventListener("scroll", progress, { passive: true });
    for (const event of ["pointerdown", "touchstart", "wheel"]) host.addEventListener(event, pause, { passive: true });
    document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
    root.addEventListener("pagehide", pause);
    root.addEventListener("blur", pause);
    document.addEventListener("keydown", event => {
      if (!active) return;
      pause();
      if (event.key === "Escape" && !document.querySelector("dialog[open], .modal.visible, #gr-chapter-sidebar.visible")) exit();
    });
    const observer = new ResizeObserver(progress);
    function observe() {
      observer.disconnect();
      if (!active) return;
      observer.observe(host);
      if (body()) observer.observe(body());
      progress();
    }
    function toggle(enabled) {
      if (enabled === active) return;
      pause();
      if (panel.open) panel.close();
      active = enabled;
      screen.classList.toggle("gr-focused", active);
      get("head").hidden = get("nav").hidden = !active;
      observe();
    }
    function exit() { toggle(false); }
    get("enter").onclick = () => toggle(true);
    get("exit").onclick = exit;
    for (const [name, id] of [["menu", "gr-menu-btn"], ["prev", "gr-prev-chapter-btn"], ["next", "gr-next-chapter-btn"]]) {
      get(name).onclick = () => {
        pause();
        document.getElementById(id).click();
      };
    }
    function chapter(index, current, following) {
      if (!current) return exit();
      const number = "第 " + (index + 1) + " 章";
      const title = current.generating ? "生成中" : current.title;
      get("title").textContent = !title ? number : /^第\s*[一二三四五六七八九十百千万零〇两\d]+\s*章/.test(title) ? title : number + " · " + title;
      get("prev").disabled = index === 0;
      get("next").disabled = !following;
      if (active) requestAnimationFrame(observe);
    }
    new MutationObserver(() => { if (active) observe(); }).observe(host, { childList: true });
    return { exit, chapter, pause };
  }
  root.EPhoneNovelFocus = Object.freeze({ create });
})(window);
