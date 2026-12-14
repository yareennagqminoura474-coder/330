(function (root) {
  "use strict";
  const types = {
    "消息": "message", "账单": "bill", "便签": "note", "通知": "notice", "票根": "ticket", "录取通知书": "letter",
    "校园一卡通": "student-card", "考试成绩单": "grades", "朋友圈": "moments", "快递包裹": "parcel",
    "私人信件": "envelope", "手机来电": "call", "校园论坛": "forum", "角色日记": "diary"
  };
  const marker = new RegExp("【(" + Object.keys(types).join("|") + ")[｜|]|" +
    /\x60{3}\s*html\b|<!doctype\s+html\b|<html\b|<div\s+class=["']phone-widget["']/.source, "ig");
  function guidance(enabled) {
    return "正文内禁止输出网页源码、HTML、CSS、脚本和代码围栏。" + (enabled
      ? "人物实际看到下列物件、记录或手机界面时，可在段落间独立一行写【类型｜标题或发件人｜内容｜可选的其他明细】。每章最多两张，不重复叙述，不为插卡强加情节。缺失字段省略，金额和时间须符合情节，不编造余额、卡号、流水号。纸质录取信用【录取通知书｜学校名｜收件人称呼｜录取正文｜报到时间：…｜报到地点：…】，仅手机推送用通知。\n" +
        "【账单｜账户名｜余额 ¥金额｜交易对象 / 带正负号的金额 / 时间 / 备注】每笔用｜分隔。单笔用【账单｜商户或对方｜带正负号的金额｜交易时间：…｜支付方式：…｜备注：…】。\n" +
        "购物账单必须逐件列出，即使一起支付，每种商品各占一条，带品名、数量和该项实付金额，配送费单列，不能只写总价。格式【账单｜商户｜合计 −¥总价｜商品：品名 / −¥该项金额 / 数量｜商品：另一品名 / −¥该项金额 / 数量｜交易时间：…】。合计仅供核对，不重复入账。\n" +
        "【消息｜联系人或群名｜时间｜姓名：原话｜我（姓名）：回复】括号中写看手机的角色本名，每条消息都标发言人。【票根｜车次或片名｜出发站 → 到达站或影院｜日期时间｜座位】【便签｜称呼｜正文｜署名】【通知｜应用名｜时间｜标题｜内容】。\n" +
        "【校园一卡通｜学校｜姓名：角色本名｜班级：…｜学号：…｜余额：…】【考试成绩单｜考试名称｜姓名：…｜班级：…｜科目：语文 / 分数｜科目：数学 / 分数｜总分：…｜排名：…｜评语：…】每科独立一项。\n" +
        "【朋友圈｜作者本名｜正文｜时间：…｜点赞：姓名、姓名｜评论：姓名 / 内容】每条评论独立一项。【校园论坛｜帖子标题｜作者：可用匿名｜时间：…｜正文：…｜回复：姓名或匿名 / 内容】每层独立一项，匿名时不要泄露身份。\n" +
        "【快递包裹｜收件人｜寄件人：…｜快递：…｜物流单号：…｜物品：…｜赠言：…】每件物品独立一项。【私人信件｜收件人｜寄件人：…｜日期：…｜正文：信纸一段｜正文：另一段】。\n" +
        "【手机来电｜来电人本名｜状态：未接来电或已接通｜时间：…｜通话时长：…】【角色日记｜角色本名｜日期：…｜天气：…｜心情：…｜正文：一段｜正文：另一段】。"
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
  function itemNames(name) {
    return name.split(/\s*(?:、|[+＋](?!\s*[\d¥￥]))\s*/).filter(Boolean);
  }
  function splitPurchases(line) {
    const pieces = line.split(/\s*(?:[、；;，]|,(?!\d))\s*/);
    return pieces.length > 1 && pieces.every(value => transaction(value)?.name) ? pieces : [line];
  }
  function purchaseList(card, items) {
    const list = put(card, "items");
    for (const { name, amount, extra } of items) {
      const row = put(list, "item");
      const product = put(row, "product", name);
      if (extra.length) put(product, "quantity", extra.join(" · "));
      put(row, "price", amount || "未列单价");
    }
  }
  function shoppingReceipt(card, title, lines) {
    const items = [], details = [];
    let total = "";
    for (const value of lines) {
      const line = value.replace(/^(?:商品(?:说明|明细)?|品名|购物清单)[：:]\s*/, "");
      const tx = transaction(line);
      if (!total && (tx && (!tx.name || /^(?:总计|合计|实付|总价|支付金额)[：:]?$/.test(tx.name)) || justNumber.test(line))) {
        total = tx?.amount || line;
      } else if (line === value && /^(?:备注|交易时间|时间|订单号|支付方式|付款方式|交易状态|说明)[：:]/.test(line)) {
        details.push(value);
      } else if (tx?.name || line !== value) {
        const name = (tx?.name || line).replace(/[：:]$/, "");
        const names = itemNames(name);
        if (names.length > 1) {
          for (const part of names) items.push({ name: part, extra: [] });
          if (tx) details.push(name + " 合计 " + tx.amount);
        } else items.push({ name, amount: tx?.amount, extra: tx?.extra || [] });
      } else details.push(value);
    }
    if (!items.length && total && itemNames(title).length > 1) {
      for (const name of itemNames(title)) items.push({ name, extra: [] });
      title = "购物小票";
    }
    if (!items.length) return false;
    card.classList.add("grc-purchase");
    put(card, "store", title);
    purchaseList(card, items);
    if (total) {
      const row = put(card, "paid", "合计");
      put(row, "total", total);
    }
    for (const value of details) field(card, value);
    return true;
  }
  function billCard(card, rows, previous) {
    const [heading, ...raw] = rows;
    const lines = raw.flatMap(splitPurchases);
    let title = heading;
    if (/^(?:.*余额\s*[：:]?\s*)?[¥￥$€£]\s*[\d,.]+$/.test(title)) {
      lines.unshift(title);
      title = "账单";
    }
    const first = lines[0] || "";
    const explicit = /^(.*?(?:余额|可用资金|总资产))\s*[：:]?\s*(.+)$/.exec(first);
    const main = explicit ? { name: explicit[1], amount: explicit[2], extra: [] } : transaction(first);
    const account = explicit || /账户|钱包|银行卡|银行|明细|账单/.test(title) && direction(first) === "neutral" && !main?.name;
    const ledger = lines.slice(1).some(line => transaction(line)?.name && !/^(备注|说明|优惠|手续费)[：:]/.test(line));
    const shopping = lines.some(value => /^(?:合计|总价|总计|商品[：:]|购物清单|商品明细|商品说明[：:].*、)/.test(value))
      || itemNames(title).length > 1 || lines.length > raw.length
      || ledger && (!main?.name || /购物|书店|商店|超市|商城|小票/.test(title));
    if (!account && shopping && shoppingReceipt(card, title, lines)) return;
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
      const eyePath = icon(eye, "eye");
      const amount = main?.amount || first;
      const total = put(head, "total");
      const mask = "••••••";
      function setHidden(hidden) {
        total.textContent = hidden ? mask : amount;
        eye.setAttribute("aria-label", hidden ? "显示余额" : "隐藏余额");
        eyePath.setAttribute("d", hidden ? symbols.hidden : symbols.eye);
      }
      setHidden(previous?.querySelector(".grc-account .grc-total")?.textContent === mask);
      eye.addEventListener("click", () => setHidden(total.textContent !== mask));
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
      const bundled = itemNames(name);
      if (bundled.length > 1) purchaseList(list, bundled.map(name => ({ name, extra: [] })));
      if (fields.length) {
        const info = put(entry, "info");
        for (const value of fields) field(info, value);
      }
    }
  }
  // Bind only the selected cast to this reader mount. Never treat a name or
  // a URL printed in generated text as a source for loading an image.
  const readers = new WeakMap();
  const cleanName = name => String(name || "").normalize("NFKC").trim();
  function castIndex({ selectedIds, chats, npcs, defaults }) {
    const people = new Map(), names = new Map(), photos = new Map();
    const identity = root.ephonePlayerIdentity;
    const byId = new Map(chats.map(chat => [String(chat.id), chat]));
    const npcById = new Map(npcs.map(npc => ["npc_" + npc.id, npc]));
    function add(key, person, member) {
      const obj = people.get(key) || { key, name: person?.originalName || person?.name || member?.originalName || member?.groupNickname };
      people.set(key, obj);
      for (const candidate of [person?.originalName, person?.name, member?.originalName, member?.groupNickname, member?.name]) {
        const name = cleanName(candidate);
        if (name) names.set(name, names.has(name) && names.get(name) !== obj ? null : obj);
      }
      const valid = url => typeof url === "string" && !defaults.includes(url) && /^(?:https?:\/\/|data:image\/|blob:)/i.test(url);
      const photo = [person?.settings?.aiAvatar, person?.avatar, member?.avatar].find(valid);
      if (!obj.photo && photo) {
        obj.photo = photo;
        photos.set(photo, (photos.get(photo) || 0) + 1);
      }
    }
    for (const id of selectedIds) {
      const npc = npcById.get(String(id));
      if (npc) { add(identity.personKey(npc, "npc"), npc); continue; }
      const chat = byId.get(String(id));
      if (!chat) continue;
      if (!chat.isGroup && !chat.isSpectatorGroup) { add(identity.personKey(chat), chat); continue; }
      for (const member of chat.members || []) {
        const linked = identity.memberSource(member, chats, npcs);
        add(linked ? identity.personKey(linked.record, linked.type) : identity.memberKey(member, chats, npcs), linked?.record, member);
      }
    }
    // A shared placeholder is not a distinguishing portrait.
    for (const person of people.values()) if (photos.get(person.photo) > 1) person.photo = "";
    return names;
  }
  function bindAvatars(host, load) { readers.set(host, { load }); }
  function portrait(avatar, person) {
    const seed = person?.key || cleanName(avatar.dataset.sender);
    let hash = 2166136261;
    for (const c of seed) hash = Math.imul(hash ^ c.codePointAt(0), 16777619) >>> 0;
    hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
    hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
    hash = (hash ^ (hash >>> 16)) >>> 0;
    const hue = hash % 360;
    const ears = [
      "M9 22 7 6Q15 7 21 15M30 14Q37 7 42 6L40 23",
      "M14 19Q4 0 14 2Q20 2 21 15M28 15Q30 0 36 2Q43 4 35 20",
      "M9 24C-4 11 13 2 19 16M31 16C37 2 53 11 40 24",
      "M12 15Q-2 14 4 38Q10 41 15 30M36 15Q51 14 45 38Q40 41 34 30"
    ];
    const fur = ["#fffaf0","#f9cf93","#ead6ba","#e3e3ef","#ffdacc"][(hash >>> 8) % 5];
    const ink = "#493533";
    // Fixed vector artwork, parameterized only by numeric hashes and palettes.
    const drawing = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="hsl(' + hue + ',51%,76%)"/>' +
      '<g stroke="' + ink + '" stroke-width="1.7" stroke-linecap="round" fill="' + fur + '"><path d="' + ears[(hash >>> 8) % 4] + '"/><path d="M7 49Q7 39 17 37H31Q41 39 41 49" fill="hsl(' + ((hue+47)%360) + ',53%,55%)"/>' +
      '<path d="M6 28C7 6 40 6 42 28C46 45 2 45 6 28Z"/><path fill="none" d="M20 30q2 4 4 0 2 4 4 0"/></g>' +
      '<path fill="' + ink + '" d="M14 25a1.7 2.4 0 1 0 3.4 0a1.7 2.4 0 1 0-3.4 0M31 25a1.7 2.4 0 1 0 3.4 0a1.7 2.4 0 1 0-3.4 0M22 27h4l-2 3Z"/><path stroke="#ef9c8d" stroke-width="3" stroke-linecap="round" d="M11 30h3m20 0h3"/>' +
      (hash & 1 ? '<g stroke="#423c39" stroke-width="1.6" fill="none"><circle cx="16" cy="25" r="6"/><circle cx="32" cy="25" r="6"/><path d="M22 25h4"/></g>' : "") + '</svg>';
    avatar.style.backgroundImage = 'url("data:image/svg+xml,' + encodeURIComponent(drawing) + '")';
    if (!person?.photo) return;
    const image = put(avatar, "portrait", "", "img");
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    image.onerror = () => image.remove();
    image.src = person.photo;
  }
  function applyAvatars(element) {
    const avatars = element.querySelectorAll(".grc-avatar");
    if (!avatars.length) return;
    const host = element.closest("#gr-reader-content");
    const state = readers.get(host);
    const draw = (el, names) => portrait(el, names?.get(cleanName(el.dataset.sender)));
    for (const el of avatars) if (!el.style.backgroundImage) draw(el, state?.names);
    if (!state || state.pending) return;
    state.pending = Promise.resolve().then(state.load).then(data => {
      if (!data || readers.get(host) !== state) return;
      state.names = castIndex(data);
      for (const el of host.querySelectorAll(".grc-avatar")) draw(el, state.names);
    }).catch(() => { /* The local portraits remain available offline. */ });
  }
  function chatCard(card, [name, ...lines]) {
    const head = put(card, "chat-title");
    icon(head, "bubble");
    const [contact, stamp] = name.split(/\s*·\s*(?=\d{1,2}:\d\d$)/);
    put(head, "contact", contact);
    if (stamp) lines.unshift(stamp);
    const viewer = lines.map(line => /^我[（(]([^）)]+)[）)]\s*[：:]/.exec(line)?.[1]).find(Boolean);
    for (const line of lines) {
      if (time.test(line)) { put(card, "stamp", line); continue; }
      const match = /^([^：:，。！？]{1,32})[：:]\s*(.+)$/.exec(line);
      const label = match?.[1].trim() || contact;
      const mine = label === "我" || /^我[（(].+[）)]$/.test(label);
      const sender = /^我[（(]([^）)]+)[）)]$/.exec(label)?.[1] || (mine && viewer ? viewer : label);
      const row = put(card, mine ? "chat-row grc-mine" : "chat-row");
      const avatar = put(row, "avatar");
      avatar.setAttribute("aria-hidden", "true");
      avatar.dataset.sender = sender;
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
  function letterCard(card, [office, ...lines]) {
    card.classList.remove("gr-card-notice");
    card.classList.add("gr-card-letter");
    card.setAttribute("aria-label", "录取通知书");
    const school = office.replace(/(?:招生办公室|招生办|招生处|招生委员会)$/, "") || office;
    const paper = put(card, "paper");
    put(paper, "school", school);
    put(paper, "letter-title", "录取通知书");
    const body = put(paper, "letter-body");
    let addressed = false;
    for (let line of lines) {
      line = line.replace(/^录取通知书[：:]?\s*/, "");
      if (!line) continue;
      if (!addressed) {
        const greeting = /^((?:亲爱的|尊敬的)?[^，。！：:]{1,20}(?:同学|同學|考生|先生|女士))[：:，,]?\s*/.exec(line);
        if (greeting) {
          put(body, "recipient", greeting[1] + "：");
          line = line.slice(greeting[0].length);
        }
        addressed = true;
      }
      if (!line) continue;
      const report = /^((?:报到|报道|入学|注册)(?:时间|地点|须知|日期|安排))[：:]\s*(.*)/.exec(line);
      if (report) {
        const row = put(body, "report");
        put(row, "report-key", report[1], "span");
        put(row, "report-text", report[2], "span");
      } else put(body, "letter-line", /录取$/.test(line) ? line + "。" : line);
    }
    const signature = put(paper, "signature", office);
    put(signature, "seal", "录取").setAttribute("aria-hidden", "true");
    put(paper, "campus").setAttribute("aria-hidden", "true");
  }
  function noticeCard(card, [app, ...lines]) {
    const text = lines.join(" ");
    if (/录取通知书/.test(text) || (/招生|学校|中学|附中|大学|学院/.test(app)
      && /正式录取|已被.{0,32}录取|我校.{0,24}录取/.test(text) && /同学|考生|报到/.test(text)
      && !time.test(lines[0]))) return letterCard(card, [app, ...lines]);
    const type = /银行|支付|钱包/.test(app) ? "bank" : /铁路|车票|出行/.test(app) ? "rail" : /短信|信息|消息/.test(app) ? "bubble" : "bell";
    icon(put(card, "app-icon grc-" + type), type);
    const content = put(card, "push");
    const top = put(content, "push-top");
    put(top, "app", app);
    if (time.test(lines[0])) put(top, "push-time", lines.shift());
    if (lines.length > 1) put(content, "push-title", lines.shift());
    for (const line of lines) put(content, "push-line", line);
  }
  function cardFields(rows, singles, repeated = []) {
    const fields = new Map(), body = [];
    for (const line of rows) {
      const pair = /^([^：:]{1,10})[：:]\s*(.+)$/.exec(line);
      if (!pair) { body.push(line); continue; }
      const label = pair[1].trim(), value = pair[2];
      if (label === "正文" || label === "内容") { body.push(value); continue; }
      // A greeting, timestamp or unrecognized label is still story text.
      // Keep the line intact unless this layout will actually display its value.
      if (!repeated.includes(label) && (!singles.includes(label) || fields.has(label))) {
        body.push(line);
        continue;
      }
      if (!fields.has(label)) fields.set(label, []);
      fields.get(label).push(value);
    }
    const all = (...labels) => labels.flatMap(label => fields.get(label) || []);
    return { body, all, first: label => fields.get(label)?.[0] || "" };
  }
  function fieldList(parent, data, labels) {
    for (const label of labels) {
      for (const value of data.all(label)) field(parent, label + "：" + value);
    }
  }
  function paragraphs(parent, rows) {
    for (const text of rows) put(parent, "story-paragraph", text, "p");
  }
  function avatarSlot(parent, name) {
    const avatar = put(parent, "avatar");
    avatar.setAttribute("aria-hidden", "true");
    avatar.dataset.sender = name;
    return avatar;
  }
  function disclosure(parent, className, label, closeLabel) {
    const toggle = put(parent, className, "", "details");
    const summary = put(toggle, "story-toggle", "", "summary");
    put(summary, "toggle-closed", label, "span");
    put(summary, "toggle-open", closeLabel, "span");
    return toggle;
  }
  function studentCard(card, [school, ...rows]) {
    const labels = ["姓名", "班级", "学号", "余额"];
    const data = cardFields(rows, [], labels);
    const header = put(card, "student-head");
    const schoolBlock = put(header, "student-school", school);
    put(schoolBlock, "student-label", "校园一卡通");
    if (data.first("姓名")) avatarSlot(header, data.first("姓名"));
    const profile = put(card, "student-profile");
    fieldList(profile, data, labels);
    paragraphs(profile, data.body);
  }
  function gradesCard(card, [exam, ...rows]) {
    const personal = ["姓名", "班级", "日期"], results = ["总分", "排名", "评语"];
    const data = cardFields(rows, [], [...personal, "科目", ...results]);
    put(card, "exam-title", exam);
    const profile = put(card, "exam-profile");
    fieldList(profile, data, personal);
    const subjects = data.all("科目");
    if (subjects.length) {
      const table = put(card, "exam-table", "", "table");
      const head = put(put(table, "exam-thead", "", "thead"), "exam-row", "", "tr");
      for (const title of ["科目", "成绩"]) put(head, "exam-cell", title, "th").scope = "col";
      const body = put(table, "exam-tbody", "", "tbody");
      for (const subject of subjects) {
        const [name, ...scores] = subject.split(/\s*[／/]\s*/);
        const row = put(body, "exam-row", "", "tr");
        put(row, "exam-cell", name, "td");
        put(row, "exam-cell", scores.join(" / "), "td");
      }
    }
    fieldList(card, data, results);
    paragraphs(card, data.body);
  }
  function momentsCard(card, [author, ...rows]) {
    const data = cardFields(rows, ["时间"], ["点赞", "评论"]);
    const head = put(card, "post-head");
    avatarSlot(head, author);
    const byline = put(head, "post-byline", author);
    if (data.first("时间")) put(byline, "story-meta", data.first("时间"));
    paragraphs(card, data.body);
    const likes = data.all("点赞"), comments = data.all("评论");
    if (!likes.length && !comments.length) return;
    const labels = [];
    if (likes.length) labels.push("查看点赞");
    if (comments.length) labels.push(comments.length + " 条评论");
    const thread = disclosure(card, "post-thread", labels.join(" · "), "收起互动");
    if (likes.length) put(thread, "like-line", "♡  " + likes.join("、"));
    for (const comment of comments) {
      const [person, ...words] = comment.split(/\s+[／/]\s+/);
      const row = put(thread, "post-comment");
      if (words.length) put(row, "comment-name", person + " ", "b");
      put(row, "comment-text", words.length ? words.join(" / ") : person, "span");
    }
  }
  function parcelCard(card, [recipient, ...rows]) {
    const data = cardFields(rows, ["快递"], ["寄件人", "物流单号", "物品", "赠言"]);
    const label = put(card, "parcel-label");
    put(label, "parcel-name", data.first("快递") || "快递包裹");
    field(label, "收件人：" + recipient);
    fieldList(label, data, ["寄件人", "物流单号"]);
    const items = data.all("物品");
    const note = data.all("赠言");
    if (!items.length && !note.length && !data.body.length) return;
    const inside = disclosure(card, "parcel-inside", "拆开包裹", "合上包裹");
    if (items.length) {
      const list = put(inside, "parcel-items", "", "ul");
      for (const item of items) put(list, "parcel-item", item, "li");
    }
    if (note.length) paragraphs(put(inside, "parcel-note"), note);
    paragraphs(inside, data.body);
  }
  function envelopeCard(card, [recipient, ...rows]) {
    const data = cardFields(rows, ["寄件人", "日期"]);
    const label = put(card, "envelope-label");
    put(label, "envelope-to", recipient + " 亲启");
    if (data.first("寄件人")) put(label, "envelope-from", "寄自 " + data.first("寄件人"));
    if (!data.body.length && !data.first("日期")) return;
    const inside = disclosure(card, "letter-inside", "拆开信封", "收起信纸");
    const page = put(inside, "letter-page");
    if (data.first("日期")) put(page, "letter-date", data.first("日期"));
    paragraphs(page, data.body);
  }
  function callCard(card, [name, ...rows]) {
    const data = cardFields(rows, ["状态"], ["时间", "通话时长"]);
    avatarSlot(card, name);
    put(card, "call-name", name);
    const status = data.first("状态");
    if (status) put(card, /未接/.test(status) ? "call-state grc-missed" : "call-state", status);
    const info = put(card, "call-details");
    fieldList(info, data, ["时间", "通话时长"]);
    paragraphs(info, data.body);
  }
  function forumCard(card, [title, ...rows]) {
    const data = cardFields(rows, ["作者", "时间"], ["回复"]);
    put(card, "forum-label", "校园论坛");
    put(card, "forum-title", title);
    const byline = [data.first("作者"), data.first("时间")].filter(Boolean);
    if (byline.length) put(card, "story-meta", byline.join(" · "));
    paragraphs(card, data.body);
    const replies = data.all("回复");
    if (!replies.length) return;
    const thread = disclosure(card, "forum-thread", "展开 " + replies.length + " 条楼层回复", "收起楼层回复");
    replies.forEach((reply, index) => {
      const [author, ...words] = reply.split(/\s+[／/]\s+/);
      const row = put(thread, "forum-reply");
      const head = put(row, "reply-head", words.length ? author : "");
      put(head, "story-meta", (index + 2) + " 楼", "span");
      put(row, "reply-body", words.length ? words.join(" / ") : author);
    });
  }
  function diaryCard(card, [author, ...rows]) {
    const data = cardFields(rows, ["日期"], ["天气", "心情"]);
    const header = put(card, "diary-head");
    put(header, "diary-date", data.first("日期") || author);
    const context = [data.first("日期") && author, ...data.all("天气", "心情")].filter(Boolean);
    if (context.length) put(header, "diary-meta", context.join(" · "));
    paragraphs(put(card, "diary-page"), data.body);
  }
  const layouts = {
    "账单": billCard, "消息": chatCard, "便签": paperCard, "票根": ticketCard, "通知": noticeCard, "录取通知书": letterCard,
    "校园一卡通": studentCard, "考试成绩单": gradesCard, "朋友圈": momentsCard, "快递包裹": parcelCard,
    "私人信件": envelopeCard, "手机来电": callCard, "校园论坛": forumCard, "角色日记": diaryCard
  };
  // A chapter gets its own preview element and reader binding. Reuse controls
  // only when the same preview grows by appending to the previous source.
  const liveCards = new WeakMap();
  function render(element, value, streaming) {
    const doc = element.ownerDocument, fragment = doc.createDocumentFragment();
    const reader = readers.get(element.closest("#gr-reader-content"));
    const last = streaming && liveCards.get(element);
    const previous = last && last.reader === reader && value.startsWith(last.source) ? last.cards : null;
    const cards = new Map();
    let offset = 0;
    const segments = parts(value);
    for (const part of segments) {
      const start = offset;
      offset += part.length;
      if (typeof part === "string") { fragment.append(part); continue; }
      const prior = previous?.get(start);
      const old = prior?.parentNode === element && prior.getAttribute("aria-label") === part.kind ? prior : null;
      if (old && Number(old.dataset.sourceLength) === part.length) {
        cards.set(start, old);
        fragment.append(old);
        continue;
      }
      const card = doc.createElement("aside");
      card.className = "gr-story-card gr-card-" + types[part.kind];
      card.dataset.sourceLength = part.length;
      card.setAttribute("aria-label", part.kind);
      if (part.rows.length) layouts[part.kind](card, part.rows, old);
      else put(card, "waiting", streaming ? "正在接收卡片…" : "未收到卡片文字");
      if (old) {
        // The last, still-growing card can already have interactive rows.
        const toggles = old.querySelectorAll("details");
        card.querySelectorAll("details").forEach((el, i) => { el.open = !!toggles[i]?.open; });
      }
      if (streaming) cards.set(start, card);
      fragment.append(card);
    }
    element.replaceChildren(fragment);
    if (streaming) liveCards.set(element, { reader, source: value, cards });
    else liveCards.delete(element);
    applyAvatars(element);
    // Once a card is followed by ordinary prose it can stay mounted while
    // the remaining text arrives. Leave possible closing fences unsettled.
    const tail = segments.at(-1);
    return typeof tail === "string" && /[^\s\x60]/.test(tail) ? value.length - tail.length : null;
  }
  root.EPhoneNovelCards = Object.freeze({ guidance, has, render, plain, bindAvatars });
})(window);
