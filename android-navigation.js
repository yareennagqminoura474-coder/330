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
  refresh.onclick = () => {
    if (window.confirm("重新加载 Ephone 会结束当前页面中的操作。")) window.location.reload();
  };
})();
