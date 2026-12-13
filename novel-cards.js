(function (root) {
  "use strict";
  const types = { "消息": "message", "账单": "bill", "便签": "note", "通知": "notice", "票根": "ticket" };
  const marker = /【(消息|账单|便签|通知|票根)[｜|]|\x60{3}\s*html\b|<!doctype\s+html\b|<html\b|<div\s+class=["']phone-widget["']/ig;
  function guidance(enabled) {
    return "正文内禁止输出网页源码、HTML、CSS、脚本和代码围栏。" + (enabled
      ? "当人物实际查看消息、账单、便签、通知或票根时，可在正文相应段落间独立一行插入小卡片。格式为【类型｜标题或发件人｜内容｜可选的其他明细】，类型仅用上述五种。账单的第一项内容写余额或金额。每章最多两张，不重复叙述卡片内容，不为插卡强加情节。"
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
  function render(element, value, streaming) {
    const doc = element.ownerDocument, fragment = doc.createDocumentFragment();
    const segments = parts(value);
    for (const part of segments) {
      if (typeof part === "string") { fragment.append(part); continue; }
      const card = doc.createElement("aside");
      card.className = "gr-story-card gr-card-" + types[part.kind];
      card.dataset.sourceLength = part.length;
      const add = (tag, text) => {
        const line = doc.createElement(tag);
        line.textContent = text;
        card.append(line);
      };
      add("small", part.kind);
      const [title, ...rows] = part.rows;
      add("strong", title || (streaming ? "正在接收卡片…" : "未收到卡片文字"));
      for (const row of rows) add("div", row);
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
