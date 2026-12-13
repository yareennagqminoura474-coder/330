(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.EPhoneNovelChapters = api;
})(typeof window === "undefined" ? globalThis : window, function () {
  "use strict";
  const text = value => typeof value === "string" ? value : "";
  const prose = value => globalThis.EPhoneNovelCards?.plain(text(value)) ?? text(value);
  function count(value) { let n = 0; for (const char of prose(value)) if (!/\s/u.test(char)) n++; return n; }
  function chooseTitle(content, proposed = "") {
    const body = prose(content), candidates = [];
    const clean = value => text(value).trim().replace(/^[“「『"']|[”」』"']$/g, "").trim();
    const key = value => clean(value).replace(/[。！？!?…]+$/u, "");
    function add(value, dialogue, at) {
      value = clean(value);
      const size = count(value);
      if (size < 2 || size > 64 || /[<>]|\\(?:text|frac|begin)\b/u.test(value) || !/\p{L}/u.test(value)) return;
      if (!body.includes(value)) return;
      candidates.push({ value, dialogue, score: 24 - Math.abs(size - 16) + at / Math.max(body.length, 1) });
    }
    const sentences = value => value.match(/[^。！？!?\n]+[。！？!?]+|[^。！？!?\n]+$/gu) || [];
    for (const match of body.matchAll(/[“「『"]([^”」』"\n]+)[”」』"]/gu)) {
      if (/<[^>]*$/.test(body.slice(Math.max(0, match.index - 100), match.index))) continue;
      if (!/[。！？!?….]/u.test(match[1]) && !/[：:]\s*$/u.test(body.slice(Math.max(0, match.index - 24), match.index))) continue;
      for (const line of sentences(match[1])) add(line, true, match.index);
    }
    for (const line of sentences(body)) add(line, false, body.indexOf(line));
    const suggested = clean(text(proposed).replace(/^第[一二三四五六七八九十百千零〇\d]+章\s*[：:、.\-]?\s*/u, ""));
    // Keep a meaningful verbatim clause chosen with the model's full chapter
    // context, even when it is only part of a longer quoted sentence.
    if (count(suggested) >= 3 && count(suggested) <= 64 && /\p{L}/u.test(suggested) && !/[<>\n\r]|\\[a-z]+/iu.test(suggested) && body.includes(suggested)) return suggested;
    const exact = candidates.find(item => key(item.value) === key(suggested));
    if (exact) return body.includes(suggested) ? suggested : exact.value;
    candidates.sort((a, b) => Number(b.dialogue) - Number(a.dialogue) || b.score - a.score);
    if (candidates.length) return candidates[0].value;
    // A long unpunctuated paragraph can still offer a whole short clause.
    for (const clause of body.split(/[，,；;\n]/u)) { add(clause, false, body.indexOf(clause)); if (candidates.length) return candidates[0].value; }
    return [...body.trim()].slice(0, 64).join("") || "未命名章节";
  }
  function relink(chapters) {
    return chapters.map((chapter, index) => ({ ...chapter, wordCount: count(chapter.content),
      prevSummary: index ? (chapters[index - 1].summaryStale ? "" : text(chapters[index - 1].summary)) : "这是故事的开始。" }));
  }
  function target(story, index) {
    if (!Number.isInteger(index) || index < 0 || !story?.chapters?.[index]) throw new Error("章节已不存在，请重新打开目录。");
    return story.chapters[index];
  }
  function scenePrefix(content, offset) {
    if (!Number.isInteger(offset) || offset < 1 || offset > content.length) return "";
    const before = content.slice(0, offset);
    const after = content.slice(offset);
    const closingQuotes = /^[”’」』）)】]+/u;
    if (/[。！？!?…\r\n][”’」』）)】]*$/u.test(before)) {
      return (before + (after.match(closingQuotes)?.[0] || "")).trimEnd();
    }
    const sentenceEnd = /[。！？!?…]+[”’」』）)】]*|\r?\n/u.exec(after);
    return (before + (sentenceEnd ? after.slice(0, sentenceEnd.index + sentenceEnd[0].length) : after)).trimEnd();
  }
  function linkedIndex(story) {
    const last = story.lastGeneration;
    return Number.isInteger(last?.chapterIndex) ? last.chapterIndex : last?.status === "saved" ? story.chapters.length - 1 : -1;
  }
  function edit(story, index, changes, now = Date.now()) {
    const old = target(story, index), content = changes.content === undefined ? text(old.content) : text(changes.content);
    if (!content.trim()) throw new Error("正文不能为空；要移除整章，请使用删除章节。");
    const summary = changes.summary === undefined ? text(old.summary) : text(changes.summary);
    const changedBody = content !== text(old.content), changedSummary = summary !== text(old.summary);
    const chapter = { ...old, title: changes.title === undefined ? old.title : text(changes.title).trim() || chooseTitle(content), content, summary,
      summaryStale: Boolean(summary) && !(changedSummary || changes.summaryConfirmed) && (changedBody || Boolean(old.summaryStale)), editedAt: now };
    delete chapter.generationReservation;
    const chapters = story.chapters.map((item, at) => at === index ? chapter : item);
    const readingPosition = story.readingPosition && changedBody && story.readingPosition.chapterIndex === index
      ? { ...story.readingPosition, chapterSignature: null, updatedAt: Math.max(now, (story.readingPosition.updatedAt || 0) + 1) } : story.readingPosition;
    const last = story.lastGeneration;
    const linked = linkedIndex(story) === index && (last?.status === "saved" || last?.reservationId && last.reservationId === old.generationReservation);
    const saved = story.chapterReadingPositions?.[index];
    return { ...story, ...(story.readingPosition ? { readingPosition } : {}),
      ...(saved && changedBody ? { chapterReadingPositions: { ...story.chapterReadingPositions, [index]: { ...saved, chapterSignature: null } } } : {}),
      chapters: relink(chapters), lastUpdated: now,
      lastGeneration: linked ? { ...last, status: "saved", chapterIndex: index, chapterEditedAt: now, ...(last.reservationId ? { reservationId: undefined } : {}) } : last };
  }
  function remove(story, index, now = Date.now()) {
    const removed = target(story, index);
    const linked = linkedIndex(story), chapters = story.chapters.filter((_, at) => at !== index);
    let lastGeneration = story.lastGeneration;
    if (linked === index && (lastGeneration?.status === "saved" || lastGeneration?.reservationId && lastGeneration.reservationId === removed.generationReservation)) lastGeneration = null;
    else if (linked > index) lastGeneration = { ...lastGeneration, chapterIndex: linked - 1 };
    let readingPosition = story.readingPosition;
    const positions = {};
    for (const p of Object.values(story.chapterReadingPositions || {})) {
      if (p.chapterIndex === index) continue;
      const at = p.chapterIndex > index ? p.chapterIndex - 1 : p.chapterIndex;
      positions[at] = { ...p, chapterIndex: at };
    }
    if (readingPosition) {
      const at = readingPosition.chapterIndex;
      readingPosition = chapters.length ? { ...readingPosition,
        chapterIndex: Math.min(at > index ? at - 1 : at, chapters.length - 1),
        ...(at === index ? positions[Math.min(index, chapters.length - 1)] || { chapterSignature: null, scrollTop: 0, ratio: 0, scrollHeight: 0, bodyOffset: null, bodyHeight: null } : {}),
        updatedAt: Math.max(now, (readingPosition.updatedAt || 0) + 1) } : null;
    }
    const notes = Array.isArray(story.plotNotebook) ? story.plotNotebook.map(note =>
      note?.kind === "avoid" && index < note.startIndex ? { ...note, startIndex: note.startIndex - 1 } : note) : null;
    return { ...story, ...(story.readingPosition ? { readingPosition } : {}), ...(notes ? { plotNotebook: notes } : {}),
      ...(story.chapterReadingPositions ? { chapterReadingPositions: positions } : {}), chapters: relink(chapters), lastGeneration, lastUpdated: now };
  }
  return Object.freeze({ count, chooseTitle, edit, remove, scenePrefix });
});
