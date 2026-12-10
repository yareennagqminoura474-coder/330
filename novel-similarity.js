(function (root) {
  "use strict";
  const normalize = text => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

  function trigrams(text) {
    const chars = Array.from(text), grams = new Set();
    for (let i = 2; i < chars.length; i++) grams.add(chars[i - 2] + chars[i - 1] + chars[i]);
    return grams;
  }

  function score(text, query, wanted) {
    if (text.length < 4) return 0;
    if (text === query) return 3;
    if (text.includes(query)) return 2 + query.length / text.length;
    const grams = trigrams(text);
    let hits = 0;
    for (const gram of grams) if (wanted.has(gram)) hits++;
    if (hits < 3) return 0;
    const shorter = Math.min(grams.size, wanted.size);
    const coverage = hits / shorter;
    const dice = 2 * hits / (grams.size + wanted.size);
    return coverage >= 0.45 && (dice >= 0.25 || hits >= 8) ? coverage + dice : 0;
  }

  // DOM offsets can shift after formula rendering. Resolve the nearest actual
  // occurrence before excluding the source, including multi-paragraph selections.
  function sourceOffset(body, quote, expected) {
    if (body.startsWith(quote, expected)) return expected;
    let best = -1;
    for (let at = body.indexOf(quote); at >= 0; at = body.indexOf(quote, at + 1)) {
      if (best >= 0 && Math.abs(best - expected) <= Math.abs(at - expected)) break;
      best = at;
    }
    return best;
  }

  async function find(chapters, index, source, active = () => true) {
    const query = normalize(source.quote);
    if (Array.from(query).length < 4) return { tooShort: true, matches: [] };
    const wanted = trigrams(query), matches = [];
    let deadline = performance.now() + 12;
    for (const [chapter, entry] of chapters.entries()) {
      const body = String(entry?.content || "").replace(/\r\n?/g, "\n");
      const start = chapter === index ? sourceOffset(body, source.quote, source.offset) : -1;
      if (chapter === index && start < 0) continue;
      for (const paragraph of body.matchAll(/[^\n]+/g)) {
        if (performance.now() >= deadline) {
          await new Promise(resolve => setTimeout(resolve, 0));
          if (!active()) return { matches: [] };
          deadline = performance.now() + 12;
        }
        const offset = paragraph.index, text = paragraph[0];
        if (chapter === index && offset < start + source.quote.length && offset + text.length > start) continue;
        const rank = score(normalize(text), query, wanted);
        if (rank && (matches.length < 12 || rank > matches.at(-1).rank)) {
          matches.push({ chapter, title: entry.title, text, offset, rank });
          matches.sort((a, b) => b.rank - a.rank);
          if (matches.length > 12) matches.pop();
        }
      }
    }
    return { matches };
  }
  const api = Object.freeze({ find });
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.EPhoneNovelSimilarity = api;
})(globalThis);
