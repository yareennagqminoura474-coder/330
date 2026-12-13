(function (root) {
  "use strict";
  const types = { "消息": "message", "账单": "bill", "便签": "note", "通知": "notice", "票根": "ticket" };
  const marker = /【(消息|账单|便签|通知|票根)[｜|]|\x60{3}\s*html\b|<!doctype\s+html\b|<html\b|<div\s+class=["']phone-widget["']/ig;
  function guidance(enabled) {
    return "正文内禁止输出网页源码、HTML、CSS、脚本和代码围栏。" + (enabled
      ? "当人物实际查看消息、账单、便签、通知或票根时，可在段落间独立一行写【类型｜标题或发件人｜内容｜可选的其他明细】。每章最多两张，不重复叙述，不为插卡强加情节。按场景选格式，缺失字段省略，金额和时间须符合情节，不编造余额、卡号、流水号。\n" +
        "【账单｜账户名｜余额 ¥金额｜交易对象 / 带正负号的金额 / 时间 / 备注】每笔用｜分隔。单笔用【账单｜商户或对方｜带正负号的金额｜交易时间：…｜支付方式：…｜备注：…】。\n" +
        "【消息｜联系人或群名｜时间｜姓名：原话｜我：回复】我指看手机的人。【票根｜车次或片名｜出发站 → 到达站或影院｜日期时间｜座位】【便签｜称呼｜正文｜署名】【通知｜应用名｜时间｜标题｜内容】。"
      : "只写普通小说段落，不插入小卡片。");
  }

  // Use a disconnected template. Only strings ever leave it, never markup,
  // event attributes, CSS, remote resources or any of the original nodes.
  function readWidget(html) {
    const tpl = root.document.createElement("template");
    tpl.innerHTML = html;
    const tree = tpl.content;
    for (const node of tree.querySelectorAll("script,style,title,template,iframe,object,svg,noscript,canvas,.status-bar,[hidden]")) node.remove();
    const bill = tree.querySelector(".balance,.bill-list,.bill-card,.bill-amount");
    const kind = bill ? "账单" : tree.querySelector(".message,.chat,.bubble") ? "消息" : "通知";
    if (bill) {
      for (const item of tree.querySelectorAll(".bill-card")) {
        const title = item.querySelector(".bill-title");
        const amount = item.querySelector(".bill-amount");
        if (!title || !amount) continue;
        // Retain all additional fields from each legacy transaction together.
        const fields = [title.textContent, amount.textContent];
        title.remove();
        amount.remove();
        const rest = root.document.createTreeWalker(item, 4);
        while (rest.nextNode()) fields.push(rest.currentNode.data);
        item.textContent = fields.map(value => value.trim()).filter(Boolean).join(" / ");
      }
    }
    const rows = [];
    let line = "";
    function flush() {
      const value = line.replace(/\s+/g, " ").trim();
      if (value) rows.push(value);
      line = "";
    }
    const blocks = /^(DIV|P|SECTION|ARTICLE|HEADER|FOOTER|LI|BR|H[1-6]|TR|HR|BUTTON)$/;
    const walker = root.document.createTreeWalker(tree, 5);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.nodeType === 3) {
        if (node.data.trim()) line += " " + node.data;
      } else if (blocks.test(node.tagName)) flush();
    }
    flush();
    return { kind, rows };
  }

  // Scan successive independent blocks so a partial last card doesn't affect
  // earlier prose. Keep the exact source length for the reader's insert action.
  function parts(source) {
    const output = [], scan = new RegExp(marker);
    let start = 0, match;
    while ((match = scan.exec(source))) {
      let card, end;
      if (match[1]) {
        const body = /^[^\n\r【】]*(?:】|$)/.exec(source.slice(scan.lastIndex));
        if (!body) continue;
        end = scan.lastIndex + body[0].length;
        const complete = body[0].endsWith("】");
        const rows = (complete ? body[0].slice(0, -1) : body[0]).split(/[｜|]/).map(s => s.trim()).filter(Boolean);
        if (complete && rows.length < 2) continue;
        card = { kind: match[1], rows };
      } else {
        const fenced = match[0].startsWith("\x60");
        const widget = /^<div/i.test(match[0]);
        const close = /<\/html\s*>|\x60{3}/ig;
        close.lastIndex = scan.lastIndex;
        let stop = close.exec(source);
        if (widget) {
          const tags = /<\/?div\b[^>]*>/ig;
          tags.lastIndex = scan.lastIndex;
          let depth = 1, tag;
          while ((tag = tags.exec(source)) && (!stop || tag.index < stop.index)) {
            depth += tag[0][1] === "/" ? -1 : 1;
            if (!depth) { stop = tag; break; }
          }
        }
        const markupEnd = stop ? stop.index : source.length;
        card = readWidget(source.slice(fenced ? scan.lastIndex : match.index, markupEnd));
        end = stop ? stop.index + stop[0].length : source.length;
        if (fenced && stop && /^<\/html/i.test(stop[0])) {
          end += /^\s*\x60{3}/.exec(source.slice(end))?.[0].length || 0;
        }
      }
      if (start < match.index) output.push(source.slice(start, match.index));
      output.push({ ...card, length: end - match.index });
      start = scan.lastIndex = end;
    }
    if (start < source.length) output.push(source.slice(start));
    return output;
  }
  function has(value) { return typeof value === "string" && value.search(marker) !== -1; }
  function plain(value, withKind = false) {
    if (!value || !has(value)) return value;
    return parts(value).map(part => typeof part === "string" ? part :
      (withKind ? part.kind + " · " : "") + part.rows.join("\n")).join("");
  }
  // Draw only local symbols. All story values remain text nodes.
  const symbols = {
    bank: "M2 9h20L12 3 2 9Zm2 10h16M2 22h20M6 12v4m4-4v4m4-4v4m4-4v4",
    eye: "M2 12Q12-3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    hidden: "M3 3l18 18M6 6q-2 2-4 6 5 8 13 6m-6-13q8-2 13 7l-3 4",
    in: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
    out: "M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5",
    shop: "M4 9h16l1 12H3L4 9ZM8 11V7a4 4 0 0 1 8 0v4",
    food: "M4 3v5q0 4 4 4t4-4V3M8 3v18M20 21V3q-5 3-4 11h4",
    rail: "M5 15V6q0-4 7-4t7 4v9q0 3-3 3H8q-3 0-3-3ZM5 11h14M8 6h8M9 18l-3 4m9-4 3 4M8 14h1m6 0h1",
    film: "M3 4h18v16H3ZM7 4v16M17 4v16M3 9h4m10 0h4M3 15h4m10 0h4M7 12h10",
    bell: "M4 17h16l-2-4V9a6 6 0 0 0-12 0v4l-2 4ZM10 20q2 3 4 0M12 2v1",
    bubble: "M21 11a9 8 0 1 0-15 6l-1 4 5-2q11 1 11-8ZM8 11h.1m4 0h.1m4 0h.1"
  };
  function put(parent, cls, text, tag = "div") {
    const el = parent.ownerDocument.createElement(tag);
    el.className = "grc-" + cls;
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }
  function icon(parent, name) {
    const svg = tag => parent.ownerDocument.createElementNS("http://www.w3.org/2000/svg", tag);
    const node = svg("svg"), path = svg("path");
    node.setAttribute("viewBox", "0 0 24 24");
    node.setAttribute("aria-hidden", "true");
    path.setAttribute("d", symbols[name]);
    node.append(path);
    parent.append(node);
    return path;
  }
  const money = /(?:(?<!\d)[+＋\-−－]\s*(?:[¥￥$€£]\s*)?|[¥￥$€£]\s*[+＋\-−－]?\s*)\d[\d,，]*(?:\.\d+)?(?:万?元|万)?|\d[\d,，]*(?:\.\d+)?万?元/;
  const justNumber = /^\d[\d,，]*(?:\.\d+)?$/;
  const time = /^(?:(?:今天|昨天|明天|周[一二三四五六日]|星期[一二三四五六日]|上午|下午|晚上|\d{1,4}[-/.年月]\d{1,2}(?:[-/.月]\d{1,2}日?)?)\s*)?\d{1,2}[:：]\d\d(?::\d\d)?$/;
  const direction = amount => /[+＋]/.test(amount) ? "in" : /[-−－]/.test(amount) ? "out" : "neutral";
  function transaction(line) {
    const fields = line.split(/\s*／\s*|\s+\/\s+|\/(?=[+＋\-−－¥￥$€£])/);
    if (fields.length >= 2 && (money.test(fields[1]) || justNumber.test(fields[1]))) {
      return { name: fields[0], amount: fields[1], extra: fields.slice(2) };
    }
    // A date or a card suffix alone is never an amount.
    const match = money.exec(line);
    if (!match) return null;
    const before = line.slice(0, match.index).trim(), after = line.slice(match.index + match[0].length).trim();
    return { name: before || after, amount: match[0], extra: before && after ? [after] : [] };
  }
  function field(parent, value) {
    const pair = /^([^：:]{1,10})[：:]\s*(.+)$/.exec(value);
    const row = put(parent, "field");
    const key = time.test(value) ? "交易时间" : pair?.[1];
    if (key) put(row, "key", key, "span");
    put(row, "value", time.test(value) ? value : pair?.[2] || value, "span");
  }
  function badge(parent, name, dir) {
    const type = /餐|饭|茶|咖啡|外卖|食堂/.test(name) ? "food" : /铁路|车票|地铁/.test(name) ? "rail" :
      /购物|超市|商店|商城|书店/.test(name) || dir === "neutral" ? "shop" : dir;
    icon(put(parent, "badge grc-" + type), type);
  }
  function billCard(card, rows) {
    const lines = rows.slice();
    let title = lines.shift();
    if (/^(?:.*余额\s*[：:]?\s*)?[¥￥$€£]\s*[\d,.]+$/.test(title)) {
      lines.unshift(title);
      title = "账单";
    }
    const first = lines[0] || "";
    const explicit = /^(.*?(?:余额|可用资金|总资产))\s*[：:]?\s*(.+)$/.exec(first);
    const main = explicit ? { name: explicit[1], amount: explicit[2], extra: [] } : transaction(first);
    const account = explicit || /账户|钱包|银行卡|银行|明细|账单/.test(title) && direction(first) === "neutral" && !main?.name;
    const ledger = lines.slice(1).some(line => transaction(line)?.name && !/^(备注|说明|优惠|手续费)[：:]/.test(line));
    if (!account && !ledger && (main || justNumber.test(first))) {
      card.classList.add("grc-receipt");
      const amount = main?.amount || first;
      badge(card, title, direction(amount));
      put(card, "merchant", title);
      put(card, "total", amount);
      const details = [main?.name, ...(main?.extra || []), ...lines.slice(1)].filter(Boolean);
      if (details.length) {
        const list = put(card, "info");
        for (const value of details) field(list, value);
      }
      return;
    }
    const head = put(card, "account");
    const bank = put(head, "bank");
    icon(bank, "bank");
    put(bank, "bank-name", title);
    if ((account || ledger && !main?.name && direction(first) === "neutral") && (main || justNumber.test(first))) {
      const label = put(head, "balance-label", main?.name?.replace(/[：:]$/, "") || "账户余额");
      const eye = put(label, "eye", "", "button");
      eye.type = "button";
      eye.setAttribute("aria-label", "隐藏余额");
      const eyePath = icon(eye, "eye");
      const amount = main?.amount || first;
      const total = put(head, "total", amount);
      eye.addEventListener("click", () => {
        const hide = total.textContent === amount;
        total.textContent = hide ? "••••••" : amount;
        eye.setAttribute("aria-label", hide ? "显示余额" : "隐藏余额");
        eyePath.setAttribute("d", hide ? symbols.hidden : symbols.eye);
      });
      lines.shift();
      if (main?.extra.length) lines.unshift(...main.extra);
    }
    if (!lines.length) return;
    const list = put(card, "ledger");
    const entries = [];
    for (const line of lines) {
      const tx = transaction(line);
      if (tx) entries.push(tx);
      else if (entries.length) entries.at(-1).extra.push(line);
      else field(list, line);
    }
    if (entries.length) put(list, "ledger-title", "交易明细");
    for (const { name, amount, extra } of entries) {
      const dir = direction(amount);
      const when = extra.find(v => time.test(v) || /^(?:交易)?时间[：:]/.test(v));
      const fields = extra.filter(v => v !== when);
      const entry = put(list, "entry", "", fields.length ? "details" : "div");
      const row = put(entry, "transfer", "", fields.length ? "summary" : "div");
      badge(row, name, dir);
      const desc = put(row, "desc");
      put(desc, "payee", name || ({ in: "收入", out: "支出", neutral: "交易" })[dir]);
      if (when) put(desc, "when", when.replace(/^(?:交易)?时间[：:]\s*/, ""));
      put(row, "amount grc-" + dir, amount);
      if (fields.length) {
        const info = put(entry, "info");
        for (const value of fields) field(info, value);
      }
    }
  }
  function chatCard(card, [name, ...lines]) {
    const head = put(card, "chat-title");
    icon(head, "bubble");
    const [contact, stamp] = name.split(/\s*·\s*(?=\d{1,2}:\d\d$)/);
    put(head, "contact", contact);
    if (stamp) lines.unshift(stamp);
    for (const line of lines) {
      if (time.test(line)) { put(card, "stamp", line); continue; }
      const match = /^([^：:，。！？]{1,12})[：:]\s*(.+)$/.exec(line);
      const sender = match?.[1] || contact, mine = sender === "我";
      const row = put(card, mine ? "chat-row grc-mine" : "chat-row");
      const avatar = put(row, "avatar");
      avatar.setAttribute("aria-hidden", "true");
      avatar.style.setProperty("--shade", (sender.codePointAt(0) * 37 % 360) + "deg");
      const stack = put(row, "chat-stack");
      if (match && sender !== contact && !mine) put(stack, "sender", sender);
      put(stack, "bubble", match?.[2] || line);
    }
  }
  function ticketCard(card, [title, ...lines]) {
    const trip = lines.find(v => /→|->|至/.test(v)) || title;
    const route = /^(.{1,20}?)\s*(?:→|->|至)\s*(.{1,20})$/.exec(trip);
    const film = !route && /电影|影城|影院|影厅/.test([title, ...lines].join(""));
    const strip = put(card, "strip");
    icon(strip, film ? "film" : "rail");
    put(strip, "ticket-title", route && trip === title ? "乘车凭证" : title);
    if (route) {
      const stations = put(card, "stations");
      put(stations, "station", route[1]);
      put(stations, "journey", "→");
      put(stations, "station", route[2]);
    }
    for (const line of lines) if (!route || line !== trip) put(card, "ticket-line", line);
    const stub = put(card, "stub", film ? "电影票" : "票根");
    put(stub, "bars");
  }
  function paperCard(card, [title, ...lines]) {
    put(card, "salutation", title);
    for (const line of lines) put(card, "hand", line);
  }
  function noticeCard(card, [app, ...lines]) {
    const type = /银行|支付|钱包/.test(app) ? "bank" : /铁路|车票|出行/.test(app) ? "rail" : /短信|信息|消息/.test(app) ? "bubble" : "bell";
    icon(put(card, "app-icon grc-" + type), type);
    const content = put(card, "push");
    const top = put(content, "push-top");
    put(top, "app", app);
    if (time.test(lines[0])) put(top, "push-time", lines.shift());
    if (lines.length > 1) put(content, "push-title", lines.shift());
    for (const line of lines) put(content, "push-line", line);
  }
  const layouts = { "账单": billCard, "消息": chatCard, "便签": paperCard, "票根": ticketCard, "通知": noticeCard };
  function render(element, value, streaming) {
    const doc = element.ownerDocument, fragment = doc.createDocumentFragment();
    const segments = parts(value);
    for (const part of segments) {
      if (typeof part === "string") { fragment.append(part); continue; }
      const card = doc.createElement("aside");
      card.className = "gr-story-card gr-card-" + types[part.kind];
      card.dataset.sourceLength = part.length;
      card.setAttribute("aria-label", part.kind);
      if (part.rows.length) layouts[part.kind](card, part.rows);
      else put(card, "waiting", streaming ? "正在接收卡片…" : "未收到卡片文字");
      fragment.append(card);
    }
    element.replaceChildren(fragment);
    // Once a card is followed by ordinary prose it can stay mounted while
    // the remaining text arrives. Leave possible closing fences unsettled.
    const tail = segments.at(-1);
    return typeof tail === "string" && /[^\s\x60]/.test(tail) ? value.length - tail.length : null;
  }
  root.EPhoneNovelCards = Object.freeze({ guidance, has, render, plain });
})(window);
