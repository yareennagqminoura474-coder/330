(() => {
  "use strict";

  const labels = {
    chats: "角色与聊天（含群聊）", npcs: "NPC", npcGroups: "NPC 分组", memories: "回忆",
    callRecords: "通话记录", qzonePosts: "动态", spaceProfiles: "角色绑定与身份", spaceClock: "空间时间",
    groupReading: "群聊阅读进度",
    userWallet: "我的钱包", userTransactions: "我的账单", marketState: "逛逛商品与购物车", marketOrders: "逛逛订单",
    characterWallets: "角色资产与收支计划", characterTransactions: "角色收支明细", characterRelations: "人物关系",
    characterLives: "角色生活", relationshipEvents: "关系变化", lifeSimulation: "生活记录与角色私聊",
    grStories: "绿江小说", grAuthors: "绿江作者", readingLibrary: "阅读书架", worldBooks: "世界书",
    worldBookCategories: "世界书分类", presets: "离线预设", presetCategories: "预设分类",
    personaPresets: "人设预设", appearancePresets: "外观预设", naiPresets: "绘图预设",
    apiConfig: "API 配置", apiPresets: "API 预设", globalSettings: "全局设置与写作偏好", renderingRules: "渲染规则",
    qzoneSettings: "动态设置", qzoneAlbums: "相册", qzonePhotos: "照片", qzoneGroups: "动态分组",
    quickReplies: "快捷回复", quickReplyCategories: "快捷回复分类", userStickers: "表情包",
    stickerCategories: "表情分类", customAvatarFrames: "头像框", favorites: "收藏", musicLibrary: "音乐",
    shoppingProducts: "商品", shoppingCategories: "商品分类", doubanPosts: "豆瓣帖子", funds: "基金",
    auctions: "拍卖", inventory: "物品", emails: "邮件",
  };
  const byId = id => document.getElementById(id);
  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  function escape(text) { return node("span", String(text)).innerHTML; }
  function checkbox(label, className) {
    const input = node("input", null, className);
    input.type = "checkbox";
    input.setAttribute("aria-label", label);
    input.checked = true;
    return input;
  }
  function checkState(box, count, total) {
    box.checked = count === total;
    box.indeterminate = count > 0 && count < total;
  }
  let busy = false;
  function init({ choose, confirm, notify }) {
    const model = window.EPhoneSpaceBackup;
    const exportBtn = byId("export-data-btn"), importBtn = byId("import-btn");
    const fileInput = byId("import-data-input"), status = byId("backup-import-status");
    const legacy = byId("import-options-modal"), picker = byId("selective-import-modal");
    const list = byId("selective-import-list"), all = byId("select-all-import-types");
    const replace = byId("backup-replace"), submit = byId("confirm-merge-import-btn");
    let pending, sections = [];
    function progress(message) {
      status.textContent = message;
      status.hidden = !message;
    }
    async function run(task, failure) {
      if (busy) return;
      if (window.isPersonaSpaceBusy?.()) {
        await notify("请稍候", "请等当前回复或数据操作完成后再试。");
        return;
      }
      busy = exportBtn.disabled = importBtn.disabled = true;
      try { await task(); }
      catch (error) {
        const detail = error instanceof SyntaxError ? "备份 JSON 格式不正确。" : error.message;
        await notify(failure, escape(detail || "请检查备份文件和本机剩余空间。"));
      } finally {
        busy = exportBtn.disabled = importBtn.disabled = false;
        progress("");
      }
    }

    exportBtn.onclick = async () => {
      const format = await choose("导出全部人设空间和公共数据", [
        { text: "分片导出 · ZIP（推荐）", value: "slice" },
        { text: "智能导出 · 流式 JSON", value: "stream" },
        { text: "传统导出 · 单个 JSON", value: "blob" }
      ]);
      if (!format) return;
      if (!await confirm("导出所有空间", "将把所有人设空间和公共数据存入一个文件，其中可能包含聊天记录和 API 密钥。请妥善保管，保存期间不要关闭应用。", { confirmText: "开始导出" })) return;
      await run(async () => {
        progress("准备导出…");
        const count = await model.download(format, progress);
        await notify("备份已生成", "已打包 " + count + " 个空间和公共数据。恢复时直接选择这个文件，即可按空间和类别导入。");
      }, "导出失败");
    };

    function close() {
      pending = null;
      sections = [];
      legacy.classList.remove("visible");
      picker.classList.remove("visible");
      list.replaceChildren();
      byId("import-preview-list").replaceChildren();
    }
    function selection() {
      return sections.flatMap(({ group, checks, master }) => {
        const items = checks.filter(({ input }) => input.checked).map(({ item }) => item);
        return items.length || (!checks.length && master.checked) ? [{ space: group.space, items }] : [];
      });
    }
    function update() {
      let total = 0, selected = 0;
      for (const { master, checks, badge } of sections) {
        const count = checks.filter(({ input }) => input.checked).length;
        if (checks.length) checkState(master, count, checks.length);
        badge.textContent = checks.length ? "已选 " + count + " / " + checks.length : "空空间";
        total += checks.length || 1;
        selected += checks.length ? count : Number(master.checked);
      }
      checkState(all, selected, total);
      const chosen = selection();
      const spaces = chosen.filter(group => group.space).length;
      const common = chosen.some(group => !group.space);
      byId("backup-summary").textContent = !chosen.length ? "请勾选空间或展开选择数据类别" :
        "已选 " + spaces + " 个空间" + (common ? "和公共数据" : "") +
        " · " + chosen.reduce((n, group) => n + group.items.length, 0) + " 类数据";
      byId("backup-policy-text").textContent = replace.checked
        ? "先清空勾选的类别再写入。未选内容保留。"
        : "默认合并，同 ID 更新，其余记录保留。";
      submit.textContent = replace.checked ? "确认覆盖" : "确认合并";
      submit.disabled = !chosen.length;
      submit.classList.toggle("btn-danger", replace.checked);
    }
    function showPicker() {
      legacy.classList.remove("visible");
      const existing = new Map(window.EPhoneSpaces.backup.list().map(s => [s.id, s.name]));
      replace.checked = false;
      byId("backup-replace-label").hidden = !!pending.mergeOnly;
      list.replaceChildren();
      sections = [];
      for (const group of pending.groups) {
        const { space } = group;
        const items = group.items.filter(item => item.count);
        if (!items.length && (!space || pending.legacy)) continue;
        const section = node("section");
        section.dataset.backupSpace = space?.id ?? "shared";
        const title = space?.name ?? "公共数据";
        const master = checkbox(title, "backup-group-check"), header = node("label", null, "backup-group");
        const body = node("span"), badge = node("span", "", "backup-count");
        body.append(node("strong", title));
        let subtitle = "所有空间共用";
        if (space) {
          const name = existing.get(space.id);
          if (!name) subtitle = "将新建空间";
          else if (name !== title) subtitle = "导入本机的「" + name + "」";
          else subtitle = space.id === window.EPHONE_SPACE_ID ? "本机当前空间" : "本机已有";
          if (!pending.legacy && pending.activeSpaceId === space.id) subtitle += " · 导出时使用";
        }
        body.append(node("small", subtitle));
        header.append(master, body, badge);
        section.append(header);
        const details = node("details");
        details.open = !!pending.legacy;
        details.append(node("summary", "选择类别"));
        const checks = items.map(item => {
          const label = labels[item.name] || item.name;
          const input = checkbox(label);
          input.dataset.table = item.name;
          const row = node("label", null, "backup-row");
          row.append(input, node("span", label), node("small", item.count.toLocaleString() + " 条"));
          input.onchange = update;
          details.append(row);
          return { item, input };
        });
        master.onchange = () => {
          for (const { input } of checks) input.checked = master.checked;
          update();
        };
        if (checks.length) section.append(details);
        list.append(section);
        sections.push({ group, master, checks, badge });
      }
      all.onchange = () => {
        for (const { master, checks } of sections) {
          master.checked = all.checked;
          for (const { input } of checks) input.checked = all.checked;
        }
        update();
      };
      replace.onchange = update;
      update();
      picker.classList.add("visible");
      list.scrollTop = 0;
    }

    function showLegacy() {
      byId("backup-legacy-target").textContent = "旧备份没有空间信息。空间数据导入当前的「" + window.EPHONE_SPACE_NAME + "」，公共数据由所有空间共用。";
      const preview = byId("import-preview-list");
      preview.replaceChildren();
      for (const group of pending.groups)
        for (const item of group.items)
          if (item.count || !pending.mergeOnly) preview.append(node("li", (labels[item.name] || item.name) + " · " + item.count + " 条"));
      byId("confirm-full-import-btn").style.display = pending.mergeOnly ? "none" : "";
      legacy.classList.add("visible");
    }
    async function apply(chosen, overwrite) {
      if (busy || !pending || !chosen.length || (overwrite && pending.mergeOnly)) return;
      const previous = legacy.classList.contains("visible") ? legacy : picker;
      const snapshot = pending;
      previous.classList.remove("visible");
      const count = chosen.reduce((n, group) => n + group.items.length, 0);
      const summary = chosen.slice(0, 4).map(group => group.space?.name || "公共数据").join("、");
      const emptyWarning = overwrite && chosen.some(group => group.items.some(item => !item.count))
        ? "备份中为 0 条的类别也会清空。" : "";
      const accepted = await confirm(overwrite ? "确认覆盖所选数据？" : "确认合并所选数据？",
        escape(summary.slice(0, 80)) + (chosen.length > 4 || summary.length > 80 ? "等" : "") + "，共 " + count + " 类。<br>" +
        (overwrite ? "将清空这些类别再写入备份，无法撤销。" : "将新增记录并更新同 ID 的记录。") +
        emptyWarning + "其他空间及未选的类别保留。", { confirmText: overwrite ? "确认覆盖" : "确认合并", confirmButtonClass: overwrite ? "btn-danger" : "" });
      if (snapshot !== pending) return;
      if (!accepted) { previous.classList.add("visible"); return; }
      if (snapshot.legacy && snapshot.activeSpaceId !== window.EPHONE_SPACE_ID) {
        close();
        await notify("空间已切换", "请在要恢复的空间重新选择文件。");
        return;
      }
      if (snapshot.legacy) await notify("准备导入", "导入期间请勿关闭应用。");
      await run(async () => {
        close();
        const result = await model.restore(chosen, overwrite, progress);
        await notify("导入成功", "已恢复 " + escape(result.done.slice(0, 4).join("、").slice(0, 80)) +
          (result.done.length > 4 ? "等" : "") + "。当前空间保持不变。" +
          (result.cacheWarning ? "部分设置缓存未同步，请检查存储空间。" : "") + "点击确定刷新页面。");
        location.reload();
      }, "导入失败");
      if (pending) previous.classList.add("visible");
    }
    byId("confirm-selective-import-btn").onclick = showPicker;
    byId("confirm-full-import-btn").onclick = () => apply(pending.groups, true);
    byId("cancel-import-options-btn").onclick = byId("cancel-selective-import-btn").onclick = close;
    submit.onclick = () => apply(selection(), replace.checked);
    importBtn.onclick = () => fileInput.click();
    fileInput.onchange = () => {
      const file = fileInput.files[0];
      fileInput.value = "";
      if (!file || busy) return;
      close();
      void run(async () => {
        progress("正在读取备份文件…");
        pending = await model.read(file);
        if (pending.legacy) showLegacy();
        else showPicker();
      }, "导入失败");
    };
  }
  window.EPhoneBackupUI = Object.freeze({ init, get busy() { return busy; } });
})();
