(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.EPhoneNovelPreferences = api;
})(globalThis, function () {
  "use strict";
  const key = "grWritingPreferences";
  const shared = kind => kind === "syntax" || kind === "avoid";
  const valid = note => shared(note?.kind) && typeof note.text === "string" && note.text.trim();
  const normalized = text => text.normalize("NFKC").replace(/\s+/gu, " ").trim();
  const notesOf = story => Array.isArray(story?.plotNotebook) ? story.plotNotebook : [];

  // Map known aliases to consistent roles in order of appearance. The cast
  // list and chapter surrounding the selection never enter the shared example.
  function neutralize(text, people) {
    const aliases = new Map();
    for (const person of people || []) {
      for (const name of [person.name, ...(person.aliases || [])]) {
        if (typeof name === "string" && name.trim().length >= 2 && text.includes(name.trim()))
          aliases.set(name.trim(), person);
      }
    }
    if (!aliases.size) return text;
    const choices = [...aliases.keys()].sort((a, b) => b.length - a.length)
      .map(name => name.replace(/[.*+?^{}$()|[\]\\]/g, "\\$&"));
    const roles = new Map();
    return text.replace(new RegExp(choices.join("|"), "gu"), name => {
      const person = aliases.get(name);
      if (!roles.has(person)) roles.set(person, "人物" + ("甲乙丙丁戊己庚辛壬癸"[roles.size] || roles.size + 1));
      return roles.get(person);
    });
  }

  async function read(settings) {
    const entries = (await settings.get(key))?.entries;
    return Array.isArray(entries) ? entries.filter(valid) : [];
  }
  function origin(story, source) {
    return { storyId: story.id, ...(source ? { source } : {}) };
  }
  function addOrigins(entry, origins) {
    for (const item of origins) {
      if (!entry.origins.some(other => other.storyId === item.storyId && other.source?.key === item.source?.key &&
          other.source?.offset === item.source?.offset && other.source?.quote === item.source?.quote))
        entry.origins.push(item);
    }
  }
  function merge(entries, note, origins, people) {
    const text = note.text.trim();
    const duplicate = entries.find(entry => entry.kind === note.kind && normalized(entry.text) === normalized(text));
    if (duplicate) {
      addOrigins(duplicate, origins);
      return;
    }
    const id = typeof note.id === "string" && note.id && !entries.some(entry => entry.id === note.id)
      ? note.id : crypto.randomUUID();
    const sample = note.sample || neutralize(text, people);
    entries.push({ id, kind: note.kind, text, origins, ...(sample === text ? {} : { sample }) });
  }

  // Reuse the shelf snapshot, then reread affected notebooks under the same
  // write lock as the shared row. This also picks up older ZIP imports.
  async function migrate(books, shelf, cast) {
    const legacy = shelf.filter(story => notesOf(story).some(valid));
    if (!legacy.length) return;
    const actors = new Map();
    for (const book of legacy) actors.set(book.id, await cast(book));
    const settings = books.db.globalSettings;
    await books.db.transaction("rw", books, settings, async () => {
      const entries = await read(settings);
      for (const { id } of legacy) {
        const book = await books.get(id), notes = notesOf(book);
        if (!notes.some(valid)) continue;
        for (const note of notes) {
          if (valid(note)) merge(entries, { id: note.id, kind: note.kind, text: note.text },
            [origin(book, note.source)], actors.get(id));
        }
        await books.update(id, { plotNotebook: notes.filter(note => !valid(note)) });
      }
      await settings.put({ id: key, entries });
    });
  }

  async function save(books, session, expected, changes) {
    const settings = books.db.globalSettings;
    return books.db.transaction("rw", books, settings, async () => {
      const story = await books.get(session.storyId);
      if (!story) throw new Error("作品已不存在。");
      if (session.chapter && JSON.stringify(story.chapters[session.index]) !== session.chapter)
        throw new Error("章节内容已更新，请重新选文。");
      const notes = notesOf(story), entries = await read(settings);
      const wasShared = shared(expected?.kind), isShared = shared(changes?.kind);
      if (wasShared && changes && !isShared) throw new Error("通用偏好只能改为另一类通用偏好。");
      const list = wasShared ? entries : notes;
      if (expected) {
        const index = list.findIndex(note => note?.id === expected.id);
        if (index < 0 || JSON.stringify(list[index]) !== JSON.stringify(expected))
          throw new Error("这条记录已在别处修改，请重新打开手账。");
        list.splice(index, 1);
      }
      if (isShared) {
        const origins = wasShared ? expected.origins : [origin(story, session.source)];
        merge(entries, { id: expected?.id, ...changes, sample: wasShared && expected.text === changes.text && expected.sample },
          origins, wasShared && !origins.some(item => item.storyId === story.id) ? [] : session.people);
      } else if (changes) {
        const chapterKey = expected?.chapterKey ?? session.chapterKey;
        notes.push({ id: expected?.id || crypto.randomUUID(), ...(chapterKey ? { chapterKey } : {}),
          ...(session.source ? { source: session.source } : {}), ...changes });
      }
      if (wasShared || isShared) await settings.put({ id: key, entries });
      if (expected && !wasShared || changes && !isShared) {
        story.plotNotebook = notes;
        await books.update(story.id, { plotNotebook: notes });
      }
      return { story, entries };
    });
  }
  function sources(entry, storyId) {
    return (entry.origins || []).filter(item => item.storyId === storyId && item.source).map(item => item.source);
  }
  async function linkBranch(settings, parentId, branch, chapterKeys) {
    const entries = await read(settings);
    let changed = false;
    for (const entry of entries) {
      const links = sources(entry, parentId).filter(source => chapterKeys.has(source.key));
      if (!links.length) continue;
      addOrigins(entry, links.map(source => origin(branch, source)));
      changed = true;
    }
    if (changed) await settings.put({ id: key, entries });
  }
  return Object.freeze({ shared, read, migrate, save, sources, linkBranch, neutralize });
});
