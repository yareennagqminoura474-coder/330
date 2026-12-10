(() => {
  "use strict";
  if (!navigator.userAgent.includes(" EphoneAndroid/")) return;

  const screens = ["home-screen"];
  const backControls = '[data-android-back], .back-btn, [aria-label="返回"], [title="返回"]';
  const dismissControls = '[data-android-dismiss], button.cancel, button.close, button[data-lang-key="cancel"], [aria-label="关闭"], [title="关闭"]';

  function isVisible(element) {
    return !element.disabled && element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible";
  }

  function clickVisible(container, selector) {
    const control = [...container.querySelectorAll(selector)].find(isVisible);
    if (!control) return false;
    control.click();
    return true;
  }

  function recordScreen(screen) {
    const previous = screens.lastIndexOf(screen);
    if (previous >= 0) screens.length = previous + 1;
    else screens.push(screen);
  }

  function goBack() {
    const dialog = [...document.querySelectorAll("dialog[open]")].reverse().find(isVisible);
    if (dialog) {
      if (typeof dialog.requestClose === "function") dialog.requestClose();
      else if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
      return true;
    }
    const modals = [...document.querySelectorAll(".modal.visible, #custom-modal-overlay.visible, #update-notice-modal.visible")].filter(isVisible);
    if (modals.length) {
      const top = modals.reduce((current, candidate) =>
        (Number(getComputedStyle(candidate).zIndex) || 0) >= (Number(getComputedStyle(current).zIndex) || 0) ? candidate : current);
      clickVisible(top, dismissControls);
      return true;
    }
    const screen = document.querySelector(".screen.active");
    if (!screen) return true;
    if (screen.id === "home-screen") return false;
    if (clickVisible(screen, "#gr-sidebar-overlay.visible, #gr-preview-exit:not([hidden]), #selection-cancel-btn")) return true;
    const nested = screen.querySelector(".char-screen.active, .chat-list-view.active");
    if ((nested && clickVisible(nested, backControls)) || clickVisible(screen, backControls)) return true;
    if (typeof window.showScreen === "function") {
      const previous = screens[screens.lastIndexOf(screen.id) - 1];
      window.showScreen(previous && document.getElementById(previous) ? previous : "home-screen");
    }
    return true;
  }

  window.EPhoneAndroidNavigation = Object.freeze({ goBack, recordScreen });
  const refresh = document.getElementById("android-refresh");
  refresh.hidden = false;
  const status = document.getElementById("android-update-status");
  const current = document.getElementById("app-version-badge").textContent.trim();
  refresh.onclick = async () => {
    refresh.disabled = true;
    status.hidden = false;
    status.textContent = "正在检查线上版本…";
    try {
      const probe = new URL("./sw.js", location.href);
      probe.searchParams.set("check", Date.now());
      const response = await fetch(probe, { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error();
      const version = (await response.text()).match(/^const CACHE_VERSION = "(v[\d.]+)";/m)?.[1];
      if (!version) throw new Error();
      if (current.localeCompare(version, "en", { numeric: true }) >= 0) {
        status.textContent = "当前已是最新版本 " + current;
        return;
      }
      status.textContent = "发现新版本 " + version;
      if (window.isPersonaSpaceBusy?.()) {
        status.textContent += "。请等当前任务完成后再更新。";
        return;
      }
      if (window.confirm("更新到 " + version + "？页面将重新打开，请先保存正在编辑的内容。")) {
        const url = new URL(location.href);
        url.searchParams.set("appVersion", version);
        location.replace(url.href);
      }
    } catch {
      status.textContent = "暂时无法检查更新，请联网后重试。当前版本 " + current;
    } finally {
      refresh.disabled = false;
    }
  };
})();
