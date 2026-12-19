(() => {
  const SPACES_KEY = "ephone-persona-spaces-v1";
  const ACTIVE_KEY = "ephone-persona-space-active";
  const SHARED_IMPORT_KEY = "ephone-persona-shared-import-v1";
  const DEFAULT_SPACE = { id: "default", name: "默认空间" };
  const PERSONA_TABLES = new Set([
    "chats",
    "npcs",
    "npcGroups",
    "memories",
    "callRecords",
    "qzonePosts",
    "userWallet",
    "userTransactions",
    "marketState",
    "marketOrders",
    "characterWallets",
    "characterTransactions",
    "characterRelations",
    "characterLives",
    "relationshipEvents",
    "lifeSimulation",
    "spaceProfiles",
    "spaceClock",
  ]);
  const IMPORTABLE_SHARED_TABLES = [
    "globalSettings",
    "apiConfig",
    "qzoneSettings",
    "apiPresets",
    "personaPresets",
    "appearancePresets",
    "renderingRules",
    "presets",
    "naiPresets",
    "quickReplies",
    "quickReplyCategories",
    "worldBooks",
    "worldBookCategories",
    "userStickers",
    "favorites",
  ];

  let activePersonaDb = null;
  let sharedDb = null;
  let facade = null;
  let activeSpaceId = null;

  function schemaFor(db) {
    return Object.fromEntries(
      db.tables.map((table) => {
        const indexes = table.schema.indexes
          .map((index) => index.src)
          .filter(Boolean);
        return [
          table.name,
          [table.schema.primKey.src, ...indexes].join(", "),
        ];
      }),
    );
  }

  async function importLegacySharedSettings(sourceDb) {
    if (!sourceDb || sourceDb === sharedDb) return;
    const marker = `${SHARED_IMPORT_KEY}:${window.EPHONE_DB_BASE_NAME}`;
    if (localStorage.getItem(marker)) return;
    let hasLegacySharedData = false;
    for (const name of IMPORTABLE_SHARED_TABLES) {
      if (
        sourceDb.tables.some((table) => table.name === name) &&
        (await sourceDb.table(name).count()) > 0
      ) {
        hasLegacySharedData = true;
        break;
      }
    }
    if (!hasLegacySharedData) return;

    for (const name of IMPORTABLE_SHARED_TABLES) {
      if (!sourceDb.tables.some((table) => table.name === name)) continue;
      if (!sharedDb.tables.some((table) => table.name === name)) continue;
      const sourceTable = sourceDb.table(name);
      const destination = sharedDb.table(name);
      const rows = await sourceTable.toArray();
      const replaceSingleton = [
        "globalSettings",
        "apiConfig",
        "qzoneSettings",
      ].includes(name);
      if (replaceSingleton) {
        for (const row of rows) await destination.put(row);
        continue;
      }
      const keyPath = sourceTable.schema.primKey.keyPath;
      for (const row of rows) {
        const key = Array.isArray(keyPath)
          ? keyPath.map((part) => row[part])
          : typeof keyPath === "string"
            ? row[keyPath]
            : undefined;
        if (key !== undefined && (await destination.get(key)) !== undefined)
          continue;
        try {
          await destination.add(cloneRecord(row));
        } catch (error) {
          // Keep the already-shared copy if a unique index conflicts.
          if (error?.name !== "ConstraintError") throw error;
        }
      }
    }
    localStorage.setItem(marker, "done");
  }

  function bindDatabases(personaDb, commonDb, spaceId) {
    activePersonaDb = personaDb;
    sharedDb = commonDb;
    activeSpaceId = spaceId || DEFAULT_SPACE.id;
    if (facade) return facade;

    facade = new Proxy({}, {
      get(_target, property) {
        if (property === "table")
          return (name) =>
            PERSONA_TABLES.has(name)
              ? activePersonaDb.table(name)
              : sharedDb.table(name);
        if (property === "tables") {
          const tables = new Map();
          for (const table of sharedDb.tables)
            if (!PERSONA_TABLES.has(table.name)) tables.set(table.name, table);
          for (const table of activePersonaDb.tables)
            if (PERSONA_TABLES.has(table.name)) tables.set(table.name, table);
          return [...tables.values()];
        }
        if (property === "transaction")
          return (mode, ...args) => {
            const tables = args.filter(
              (value) => value && typeof value.name === "string" && value.db,
            );
            const names = tables.map((table) => table.name);
            const usesPersona = names.some((name) => PERSONA_TABLES.has(name));
            const usesShared = names.some((name) => !PERSONA_TABLES.has(name));
            if (usesPersona && usesShared)
              throw new Error("不能在同一个事务中混合角色资料和公共设置。");
            const db = usesPersona ? activePersonaDb : sharedDb;
            return db.transaction(mode, ...args);
          };
        if (property === "open")
          return async () => {
            if (activePersonaDb === sharedDb) return sharedDb.open();
            await Promise.all([sharedDb.open(), activePersonaDb.open()]);
            await importLegacySharedSettings(activePersonaDb);
            return facade;
          };
        if (property === "close")
          return () => {
            if (activePersonaDb !== sharedDb) activePersonaDb.close();
            return sharedDb.close();
          };
        if (property === "isOpen")
          return () => sharedDb.isOpen() && activePersonaDb.isOpen();
        if (property === "verno")
          return sharedDb.verno;
        if (property === "name")
          return activePersonaDb.name;
        if (
          typeof property === "string" &&
          (PERSONA_TABLES.has(property) ||
            sharedDb.tables.some((table) => table.name === property))
        )
          return (PERSONA_TABLES.has(property) ? activePersonaDb : sharedDb).table(
            property,
          );
        const value = Reflect.get(sharedDb, property, sharedDb);
        return typeof value === "function" ? value.bind(sharedDb) : value;
      },
      has(_target, property) {
        return (
          property in sharedDb ||
          property in activePersonaDb ||
          (typeof property === "string" &&
            (PERSONA_TABLES.has(property) ||
              sharedDb.tables.some((table) => table.name === property)))
        );
      },
    });
    return facade;
  }

  async function openPersonaDatabase(spaceId) {
    if (!sharedDb) throw new Error("数据库还在加载，请稍后再试。");
    if (spaceId === DEFAULT_SPACE.id)
      return { db: sharedDb, existed: true };
    const databaseName = databaseNameFor(spaceId);
    const existed =
      typeof window.Dexie.exists === "function"
        ? await window.Dexie.exists(databaseName)
        : true;
    const db = new window.Dexie(databaseName);
    db.version(sharedDb.verno).stores(schemaFor(sharedDb));
    await db.open();
    return { db, existed };
  }

  async function switchSpace(spaceId) {
    if (window.isPersonaSpaceBusy?.())
      throw new Error("正在回复或处理收付款，请完成或停止后再切换空间。");
    const destination = readSpaces().find((space) => space.id === spaceId);
    if (!destination) throw new Error("找不到这个空间。");
    if (!sharedDb) throw new Error("数据库还在加载，请稍后再试。");
    if (typeof window.refreshPersonaSpaceData !== "function")
      throw new Error("应用还在启动，请稍后再切换空间。");
    const targetDatabase = await openPersonaDatabase(spaceId);
    const nextDb = targetDatabase.db;
    if (targetDatabase.existed) await importLegacySharedSettings(nextDb);
    const previousDb = activePersonaDb;
    const previousSpaceId = activeSpaceId;
    // Commit the preference before redirecting the shared database facade.
    // A failed small-storage write must never leave the UI in the old space
    // while subsequent messages/payments are written into the new space.
    try {
      localStorage.setItem(ACTIVE_KEY, spaceId);
    } catch (error) {
      if (nextDb !== sharedDb && nextDb !== previousDb) nextDb.close();
      throw new Error("无法保存空间选择，已保留当前空间。请先导出备份，再检查浏览器存储空间。", { cause: error });
    }
    activePersonaDb = nextDb;
    activeSpaceId = spaceId;
    activeId = spaceId;
    window.EPHONE_SPACE_ID = spaceId;
    window.EPHONE_SPACE_NAME = destination.name;
    try {
      if (typeof window.refreshPersonaSpaceData === "function")
        await window.refreshPersonaSpaceData({ spaceChanged: true });
      if (previousDb && previousDb !== sharedDb && previousDb !== nextDb)
        previousDb.close();
      return true;
    } catch (error) {
      activePersonaDb = previousDb;
      activeSpaceId = previousSpaceId;
      activeId = previousSpaceId || DEFAULT_SPACE.id;
      window.EPHONE_SPACE_ID = previousSpaceId || DEFAULT_SPACE.id;
      window.EPHONE_SPACE_NAME =
        readSpaces().find((space) => space.id === window.EPHONE_SPACE_ID)?.name ||
        DEFAULT_SPACE.name;
      if (nextDb !== sharedDb && nextDb !== previousDb) nextDb.close();
      try { localStorage.setItem(ACTIVE_KEY, previousSpaceId || DEFAULT_SPACE.id); }
      catch (storageError) { console.warn("空间界面已回退，但无法保存回退位置。", storageError); }
      throw error;
    }
  }

  function readSpaces(strict = false) {
    try {
      const saved = JSON.parse(localStorage.getItem(SPACES_KEY) || "null");
      const valid = Array.isArray(saved)
        ? saved.filter(
            (space) =>
              space &&
              typeof space.id === "string" &&
              typeof space.name === "string" &&
              /^[a-zA-Z0-9_-]+$/.test(space.id) &&
              space.name.trim(),
          )
        : [];
      if (strict && saved !== null && (!Array.isArray(saved) || valid.length !== saved.length ||
          new Set(valid.map(space => space.id)).size !== valid.length))
        throw new Error("空间列表有误");
      const spaces = [
        DEFAULT_SPACE,
        ...valid.filter((space) => space.id !== DEFAULT_SPACE.id),
      ];
      // Reading the list must not require a write (localStorage may be full).
      return spaces;
    } catch {
      if (strict) throw new Error("无法完整读取本机空间列表。已停止备份操作，以免遗漏空间。");
      return [DEFAULT_SPACE];
    }
  }

  const spaces = readSpaces();
  let activeId = localStorage.getItem(ACTIVE_KEY) || DEFAULT_SPACE.id;
  if (!spaces.some((space) => space.id === activeId)) {
    activeId = DEFAULT_SPACE.id;
    try { localStorage.setItem(ACTIVE_KEY, activeId); } catch {}
  }

  window.EPHONE_SPACE_ID = activeId;
  window.EPHONE_SPACE_NAME =
    spaces.find((space) => space.id === activeId)?.name || DEFAULT_SPACE.name;

  function databaseNameFor(spaceId) {
    const baseName = window.EPHONE_DB_BASE_NAME;
    if (!baseName) throw new Error("当前空间数据库尚未准备好，请稍后再试。");
    return spaceId === "default" ? baseName : `${baseName}__space_${spaceId}`;
  }

  // Backup works on the actual databases. Never redirect the active facade or
  // run the old per-space settings migration while walking inactive spaces.
  const backup = Object.freeze({
    list() {
      const result = readSpaces(true);
      if (!sharedDb || !activePersonaDb || !result.some(space => space.id === activeSpaceId))
        throw new Error("当前空间尚未就绪，请重新打开应用。");
      return result.map(({ id, name }) => ({ id, name }));
    },
    tables(personal) {
      return sharedDb.tables.filter(table => PERSONA_TABLES.has(table.name) === personal);
    },
    async withDatabase(id, create, work) {
      if (id === DEFAULT_SPACE.id) return work(sharedDb);
      if (id === activeSpaceId) return work(activePersonaDb);
      if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("空间编号无效。");
      if (!create && !(await window.Dexie.exists(databaseNameFor(id)))) return work(null);
      const { db } = await openPersonaDatabase(id);
      try { return await work(db); }
      finally { db.close(); }
    },
    register({ id, name }) {
      const entries = readSpaces(true);
      if (entries.some(space => space.id === id)) return;
      if (!/^[a-zA-Z0-9_-]+$/.test(id) || typeof name !== "string" || !name.trim())
        throw new Error("无法恢复无效的空间。");
      const before = localStorage.getItem(SPACES_KEY);
      const after = JSON.stringify([...entries, { id, name }]);
      try { localStorage.setItem(SPACES_KEY, after); }
      catch { throw new Error("无法保存空间列表，请检查本机存储空间。"); }
      return () => {
        if (localStorage.getItem(SPACES_KEY) !== after) return;
        if (before === null) localStorage.removeItem(SPACES_KEY);
        else localStorage.setItem(SPACES_KEY, before);
      };
    },
  });

  function cloneRecord(value) {
    return typeof structuredClone === "function"
      ? structuredClone(value)
      : JSON.parse(JSON.stringify(value));
  }

  function recordBelongsToChat(tableName, record, chatId, personKey = "chat:" + chatId) {
    const id = String(chatId);
    const relatedFields =
      tableName === "qzonePosts"
        ? ["authorId", "characterId", "chatId"]
        : ["chatId", "characterId", "contactId", "targetChatId", "authorId"];
    const matches = (value) => value != null && String(value) === id;
    if (["characterWallets", "characterTransactions", "characterLives", "lifeSimulation"].includes(tableName)) return record.key === personKey;
    if (relatedFields.some((field) => matches(record[field]))) return true;
    const content = record.content;
    return Boolean(
      content &&
        typeof content === "object" &&
        ["chatId", "characterId", "authorId"].some((field) =>
          matches(content[field]),
        ),
    );
  }

  async function moveChatData(chatId, targetSpaceId) {
    const source = window.db;
    if (!source || !window.Dexie) throw new Error("数据库还在加载，请稍后再试。");
    if (!chatId || targetSpaceId === activeId)
      throw new Error("请选择另一个空间作为目标。");

    const chat = await source.chats.get(chatId);
    if (!chat) throw new Error("找不到这个角色的聊天资料。");

    const sideTableNames = ["memories", "callRecords", "qzonePosts", "characterWallets", "characterTransactions", "characterLives", "lifeSimulation"];
    const relatedRows = {};
    for (const name of sideTableNames) {
      const table = source.table(name);
      if (!table) continue;
      relatedRows[name] = (await table.toArray()).filter((record) =>
        recordBelongsToChat(name, record, chatId, chat.ephonePersonKey || "chat:" + chatId),
      );
      if (name === "lifeSimulation") {
        const ids = new Set(relatedRows[name].map((r) => r.id));
        relatedRows[name].push(...(await table.toArray()).filter((r) => r.kind === "edit" && ids.has(r.targetId)));
      }
    }

    const stores = Object.fromEntries(
      source.tables.map((table) => {
        const indexes = table.schema.indexes
          .map((index) => index.src)
          .filter(Boolean);
        return [table.name, [table.schema.primKey.src, ...indexes].join(", ")];
      }),
    );
    const target = new window.Dexie(databaseNameFor(targetSpaceId));
    target.version(source.verno).stores(stores);
    const tableNames = [
      "chats",
      ...Object.keys(relatedRows).filter((name) => relatedRows[name].length),
    ];
    const targetTables = tableNames.map((name) => target.table(name));
    const insertedKeys = { chats: [] };

    try {
      await target.open();
      await target.transaction("rw", ...targetTables, async () => {
        if (await target.chats.get(chatId))
          throw new Error("目标空间已经存在同一个角色记录，未进行移动。");
        await target.chats.add(cloneRecord(chat));
        insertedKeys.chats.push(chatId);

        for (const name of tableNames.slice(1)) {
          const sourceTable = source.table(name);
          const targetTable = target.table(name);
          const keyPath = sourceTable.schema.primKey.keyPath;
          const isAutoKey = sourceTable.schema.primKey.auto;
          insertedKeys[name] = [];
          for (const record of relatedRows[name]) {
            const copy = cloneRecord(record);
            if (isAutoKey && typeof keyPath === "string") delete copy[keyPath];
            insertedKeys[name].push(await targetTable.add(copy));
          }
        }
      });

      const sourceTables = tableNames.map((name) => source.table(name));
      await source.transaction("rw", ...sourceTables, async () => {
        await source.chats.delete(chatId);
        for (const name of tableNames.slice(1)) {
          const table = source.table(name);
          const keyPath = table.schema.primKey.keyPath;
          if (typeof keyPath !== "string") continue;
          for (const record of relatedRows[name]) {
            if (record[keyPath] != null) await table.delete(record[keyPath]);
          }
        }
      });
      return true;
    } catch (error) {
      try {
        if (target.isOpen()) {
          await target.transaction("rw", ...targetTables, async () => {
            for (const [name, keys] of Object.entries(insertedKeys)) {
              const table = target.table(name);
              for (const key of keys) await table.delete(key);
            }
          });
        }
      } catch (rollbackError) {
        console.error("角色移动回滚失败", rollbackError);
      }
      throw error;
    } finally {
      target.close();
    }
  }

  // Settings-only copies are deliberately constructed, not spread from saved
  // chats: snapshots can contain histories, summaries, money and pending actions.
  function copySettings(settings = {}) {
    const result = { maxMemory: 10 };
    const scalarKeys = ["aiPersona", "myPersona", "myNickname", "aiAvatar", "myAvatar", "groupAvatar",
      "aiAvatarFrame", "myAvatarFrame", "background", "theme", "fontSize", "customCss", "maxMemory",
      "contextLimit", "outputLength", "linkedMemoryCount", "autoMemoryInterval", "enableAutoMemory",
      "enableNarratorMode", "enableTimePerception", "enableTodoList", "enableTts", "ttsLanguage",
      "minimaxVoiceId", "enableSynthMusic", "injectLatestThought", "isOfflineMode", "offlineMinLength",
      "offlineMaxLength", "offlinePresetId", "offlineWritingPresetDisabled", "naiPresetId", "userPersonaId", "showHiddenMessages",
      "macroWorldView", "timeZone", "stickerCategoryId", "linkedWorldBookId", "actionCooldownMinutes"];
    for (const key of scalarKeys) if (["string", "number", "boolean"].includes(typeof settings[key])) result[key] = settings[key];
    for (const key of ["linkedWorldBookIds", "bookIds", "stickerCategoryIds", "alternateGreetings"]) {
      if (Array.isArray(settings[key])) result[key] = settings[key].filter((value) => ["string", "number"].includes(typeof value));
    }
    for (const key of ["aiAvatarLibrary", "myAvatarLibrary", "groupAvatarLibrary"]) {
      if (Array.isArray(settings[key])) result[key] = settings[key].filter((item) => typeof item?.url === "string")
        .map((item) => ({ name: typeof item.name === "string" ? item.name : "", url: item.url }));
    }
    result.linkedMemoryChatIds = [];
    // New people start without automatic background activity or legacy clocks.
    result.enableBackgroundActivity = false;
    return result;
  }

  function copyRole(source, id) {
    const result = { id, name: source.name || source.originalName || "未命名角色",
      originalName: source.originalName || source.name || "未命名角色", isGroup: false,
      relationship: { status: "friend" }, status: { text: "在线", isBusy: false, lastUpdate: Date.now() },
      settings: copySettings(source.settings), history: [], longTermMemory: [], musicData: { totalTime: 0 } };
    if (typeof source.avatar === "string") result.avatar = source.avatar;
    return result;
  }

  function copyOrigin(source, table, database) {
    const saved = source?.ephoneCopyOrigin;
    return saved && typeof saved.database === "string" && ["chats", "npcs"].includes(saved.table) && typeof saved.id === "string"
      ? { database: saved.database, table: saved.table, id: saved.id }
      : { database, table, id: String(source.id) };
  }
  function sameOrigin(record, origin) {
    const saved = record.ephoneCopyOrigin;
    return saved && saved.database === origin.database && saved.table === origin.table && saved.id === origin.id;
  }
  // Legacy copies and moved records have no copy marker. Only reuse an exact
  // identity/profile match, never a name-only match. Existing data is not erased.
  function sameRoleProfile(a, b) {
    return (a.originalName || a.name) === (b.originalName || b.name) &&
      String(a.settings?.aiPersona || "") === String(b.settings?.aiPersona || "") &&
      String(a.settings?.myPersona || "") === String(b.settings?.myPersona || "") &&
      String(a.settings?.myNickname || "") === String(b.settings?.myNickname || "");
  }
  function copyNpc(source) {
    return { name: source.name || "未命名NPC", persona: typeof source.persona === "string" ? source.persona : "",
      avatar: typeof source.avatar === "string" ? source.avatar : "", associatedWith: [],
      enableBackgroundActivity: false, actionCooldownMinutes: Number(source.actionCooldownMinutes) || 30 };
  }
  function reusableRole(rows, source, origin, hasSource = true) {
    const roles = rows.filter((row) => !row.isGroup && !row.isSpectatorGroup && !row.ephoneNpcArchive);
    return roles.find((row) => sameOrigin(row, origin)) || roles.find((row) => String(row.id) === String(source.id) && (!hasSource || sameRoleProfile(row, source))) ||
      (source.ephonePersonKey && roles.find((row) => row.ephonePersonKey === source.ephonePersonKey)) ||
      (hasSource && roles.find((row) => sameRoleProfile(row, source)));
  }
  function reusableNpc(rows, source, origin) {
    return rows.find((row) => sameOrigin(row, origin)) ||
      (source.ephonePersonKey && rows.find((row) => row.ephonePersonKey === source.ephonePersonKey)) ||
      rows.find((row) => row.name === source.name && String(row.persona || "") === String(source.persona || ""));
  }

  async function copyNpcData(npcId, targetSpaceId) {
    const source = window.db?.npcs?.db;
    if (!source || !window.Dexie) throw new Error("数据库还在加载，请稍后再试。");
    if (targetSpaceId === activeId || !readSpaces().some((space) => space.id === targetSpaceId)) throw new Error("请选择另一个有效空间。");
    const { npc, associated } = await source.transaction("r", source.npcs, source.chats, async () => {
      const npc = await source.npcs.get(npcId);
      return { npc, associated: npc ? await source.chats.bulkGet((npc.associatedWith || []).filter((id) => id !== "user")) : [] };
    });
    if (!npc) throw new Error("找不到可复制的NPC，请先保存。");
    const target = new window.Dexie(databaseNameFor(targetSpaceId));
    target.version(source.verno).stores(schemaFor(source));
    try {
      await target.open();
      return await target.transaction("rw", target.chats, target.npcs, async () => {
        const origin = copyOrigin(npc, "npcs", source.name), existing = reusableNpc(await target.npcs.toArray(), npc, origin);
        if (existing) return { id: existing.id, reused: true };
        const record = { ...copyNpc(npc), ephoneCopyOrigin: origin };
        // Only preserve associations to roles already present in the target.
        const roles = await target.chats.toArray();
        record.associatedWith = associated.filter(Boolean).map((role) => reusableRole(roles, role, copyOrigin(role, "chats", source.name))?.id).filter((id) => id != null);
        return { id: await target.npcs.add(record), reused: false };
      });
    } finally { target.close(); }
  }

  async function copyChatData(chatId, targetSpaceId) {
    const source = window.db?.chats?.db; // Capture the concrete space before awaiting.
    if (!source || !window.Dexie) throw new Error("数据库还在加载，请稍后再试。");
    if (targetSpaceId === activeId || !readSpaces().some((space) => space.id === targetSpaceId)) throw new Error("请选择另一个有效空间。");
    const snapshot = await source.transaction("r", source.chats, source.npcs, async () => {
      const chat = await source.chats.get(chatId), members = chat?.members || [];
      const isNpc = (member) => member.isNpc || String(member.id).startsWith("npc_");
      const roleIds = [...new Set(members.filter((m) => !isNpc(m) && m.id != null).map((m) => m.id))];
      const npcIds = [...new Set(members.filter(isNpc).map((m) => Number(String(m.id).replace(/^npc_/, ""))).filter(Number.isFinite))];
      const [chats, npcs] = await Promise.all([source.chats.bulkGet(roleIds), source.npcs.bulkGet(npcIds)]);
      return { chat, chats: chats.filter(Boolean), npcs: npcs.filter(Boolean) };
    });
    if (!snapshot.chat || snapshot.chat.ephoneNpcArchive) throw new Error("找不到可复制的角色或群聊。");
    const freshId = () => window.crypto.randomUUID();
    const target = new window.Dexie(databaseNameFor(targetSpaceId));
    target.version(source.verno).stores(schemaFor(source));
    try {
      await target.open();
      return await target.transaction("rw", target.chats, target.npcs, async () => {
        const chat = snapshot.chat, id = freshId(), origin = copyOrigin(chat, "chats", source.name);
        const targetChats = await target.chats.toArray(), targetNpcs = await target.npcs.toArray();
        if (!chat.isGroup && !chat.isSpectatorGroup) {
          const existing = reusableRole(targetChats, chat, origin);
          if (existing) return { id: existing.id, memberCount: 0, reused: true };
          await target.chats.add({ ...copyRole(chat, id), ephoneCopyOrigin: origin });
          return { id, memberCount: 0 };
        }
        // A copied group is always a NEW empty conversation, even when a group
        // with the same source already exists (and may have its own history).
        // Only member profiles are reused; never reuse an existing group/chat.
        const chatMap = Object.fromEntries(snapshot.chats.map((item) => [item.id, item]));
        const mapped = new Map(), members = [], npcCopies = [];
        for (const member of chat.members || []) {
          const npc = member.isNpc || String(member.id).startsWith("npc_");
          const original = npc ? snapshot.npcs.find((item) => String(item.id) === String(member.id).replace(/^npc_/, "")) : chatMap[member.id];
          const profile = window.ephoneGroupContext?.memberProfile(member, chatMap, snapshot.npcs);
          const persona = profile?.persona ?? member.persona ?? (npc ? original?.persona : original?.settings?.aiPersona) ?? "";
          const key = (npc ? "npc:" : "chat:") + String(original?.id ?? member.id);
          let newId = mapped.get(key);
          if (newId == null) {
            const name = original?.originalName || original?.name || member.originalName || member.groupNickname || "未命名角色";
            if (npc) {
              const definition = original || { id: String(member.id).replace(/^npc_/, ""), name, persona, avatar: member.avatar };
              const memberOrigin = copyOrigin(definition, "npcs", source.name), existing = reusableNpc(targetNpcs, definition, memberOrigin);
              const record = existing || { ...copyNpc(definition), ephoneCopyOrigin: memberOrigin };
              if (!existing) {
                record.id = await target.npcs.add(record); npcCopies.push({ record, original }); targetNpcs.push(record);
              }
              newId = "npc_" + record.id;
            } else {
              const definition = original && !original.isGroup && !original.isSpectatorGroup ? original : {
                id: member.id, name, originalName: name, avatar: member.avatar, settings: { aiPersona: persona, aiAvatar: member.avatar || "" },
              };
              const memberOrigin = copyOrigin(definition, "chats", source.name), existing = reusableRole(targetChats, definition, memberOrigin, Boolean(original));
              newId = existing?.id || freshId();
              if (!existing) {
                const record = { ...copyRole(definition, newId), ephoneCopyOrigin: memberOrigin };
                await target.chats.add(record); targetChats.push(record);
              }
            }
            mapped.set(key, newId);
          }
          members.push({ id: newId, isNpc: Boolean(npc), originalName: member.originalName || original?.originalName || original?.name || "未命名角色",
            groupNickname: member.groupNickname || member.originalName || original?.name || "未命名角色",
            avatar: typeof member.avatar === "string" ? member.avatar : "", persona,
            ephoneSourcePersona: npc ? original?.persona || persona : original?.settings?.aiPersona || persona,
            ephonePersonaOverride: profile?.override ?? member.ephonePersonaOverride === true });
        }
        // Keep only links to fellow copied members, never old-space IDs.
        for (const { record, original } of npcCopies) {
          record.associatedWith = (original?.associatedWith || []).map((oldId) => mapped.get("chat:" + oldId)).filter(Boolean);
          await target.npcs.put(record);
        }
        await target.chats.add({ id, ephoneCopyOrigin: origin, name: chat.name || "群聊", isGroup: true, isSpectatorGroup: Boolean(chat.isSpectatorGroup),
          settings: copySettings(chat.settings), members, history: [], longTermMemory: [], musicData: { totalTime: 0 } });
        return { id, memberCount: mapped.size };
      });
    } finally { target.close(); }
  }

  function makeModal() {
    const overlay = document.createElement("div");
    overlay.id = "ephone-persona-spaces-modal";
    overlay.innerHTML = `
      <section class="ephone-spaces-card" role="dialog" aria-modal="true" aria-labelledby="ephone-spaces-title">
        <header class="ephone-spaces-header">
          <div>
            <h2 id="ephone-spaces-title">人设空间</h2>
            <p id="ephone-spaces-description">角色、群聊、NPC、记忆和钱包按空间保存；主题、API 等基础设置共用。原共用钱包保留在默认空间。</p>
          </div>
          <button type="button" class="ephone-spaces-close" aria-label="关闭">×</button>
        </header>
        <div class="ephone-spaces-list" role="list"></div>
        <div class="ephone-spaces-create">
          <label for="ephone-spaces-name">新建人设空间</label>
          <div class="ephone-spaces-create-row">
            <input id="ephone-spaces-name" type="text" maxlength="40" placeholder="例如：现代人设、修仙人设">
            <button type="button" class="ephone-spaces-create-button">新建</button>
          </div>
        </div>
        <footer class="ephone-spaces-footer">
          <span class="ephone-spaces-footer-note">原有资料保存在“默认空间”</span>
          <div class="ephone-spaces-footer-actions">
            <button type="button" class="ephone-spaces-move-button" hidden>移动到此空间</button>
            <button type="button" class="ephone-spaces-done">完成</button>
          </div>
        </footer>
      </section>`;

    const list = overlay.querySelector(".ephone-spaces-list");
    const title = overlay.querySelector("#ephone-spaces-title");
    const description = overlay.querySelector("#ephone-spaces-description");
    const createSection = overlay.querySelector(".ephone-spaces-create");
    const moveButton = overlay.querySelector(".ephone-spaces-move-button");
    const footerNote = overlay.querySelector(".ephone-spaces-footer-note");
    let moveMode = null;
    let moveTargetId = null;
    let resolveMove;
    let transferBusy = false;

    const close = () => {
      if (transferBusy) return;
      overlay.classList.remove("visible");
      if (resolveMove) {
        resolveMove(false);
        resolveMove = null;
      }
      moveMode = null;
      moveTargetId = null;
    };
    const render = () => {
      const currentSpaces = readSpaces();
      const moving = Boolean(moveMode);
      list.replaceChildren();
      for (const space of currentSpaces) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ephone-space-option";
        button.setAttribute("role", "listitem");
        button.disabled = transferBusy;
        button.innerHTML = `<span class="ephone-space-name"></span><span class="ephone-space-state"></span>`;
        button.querySelector(".ephone-space-name").textContent = space.name;
        const isCurrent = space.id === activeId;
        const isSelected = space.id === moveTargetId;
        button.querySelector(".ephone-space-state").textContent = moving
          ? isCurrent
            ? "当前空间"
            : isSelected
              ? "已选择"
              : "选择"
          : isCurrent
            ? "当前空间"
            : "切换";
        if (isCurrent) button.classList.add("current");
        if (isSelected) button.classList.add("selected");
        button.addEventListener("click", async () => {
          if (moving) {
            if (isCurrent) return;
            moveTargetId = space.id;
            render();
            return;
          }
          if (isCurrent) return;
          button.disabled = true;
          button.querySelector(".ephone-space-state").textContent = "正在切换…";
          try {
            await switchSpace(space.id);
            close();
            render();
            const name = document.getElementById("me-space-name");
            if (name) name.textContent = window.EPHONE_SPACE_NAME;
            const switchButton = document.getElementById("me-space-button");
            if (switchButton)
              switchButton.title = `当前人设空间：${window.EPHONE_SPACE_NAME}（点击切换或新建）`;
          } catch (error) {
            window.alert(error?.message || "切换空间失败，请稍后重试。");
            render();
          }
        });
        list.append(button);
      }
      const copying = moveMode?.action === "copy";
      title.textContent = moving ? copying ? "复制设定到空间" : "移动聊天到空间" : "人设空间";
      description.textContent = moving
        ? copying ? `复制“${moveMode.name}”的设定；群聊始终新建空聊天，成员的角色和NPC档案已有则复用，不重复创建、不覆盖。不会复制聊天、记忆、钱包、订单和行程。` : `选择目标空间；“${moveMode.name}”的聊天内容和相关记忆会一起移动。`
        : "角色、群聊、NPC 和相关记忆按空间保存；主题、API 与其他应用设置共用。";
      createSection.hidden = moving;
      moveButton.hidden = !moving;
      moveButton.disabled = transferBusy || !moveTargetId;
      moveButton.textContent = copying ? "复制到此空间" : "移动到此空间";
      footerNote.textContent = moving
        ? copying ? "原空间资料保持不变；目标空间建立独立新档案" : "原空间中的角色将在移动成功后移除"
        : "角色资料按空间区分，主题与应用设置保持共用";
    };

    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) close();
    });
    overlay.querySelector(".ephone-spaces-close").addEventListener("click", close);
    overlay.querySelector(".ephone-spaces-done").addEventListener("click", close);
    overlay.querySelector(".ephone-spaces-create-button").addEventListener("click", async () => {
      const input = overlay.querySelector("#ephone-spaces-name");
      const name = input.value.trim();
      if (!name) {
        input.focus();
        return;
      }
      const currentSpaces = readSpaces();
      const id = `space_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
      currentSpaces.push({ id, name });
      const createButton = overlay.querySelector(".ephone-spaces-create-button");
      if (createButton.disabled) return;
      createButton.disabled = true;
      try {
        try { localStorage.setItem(SPACES_KEY, JSON.stringify(currentSpaces)); }
        catch (error) { throw new Error("无法保存新空间，原有空间不受影响。请先导出备份，再检查浏览器存储空间。", { cause: error }); }
        await switchSpace(id);
        const input = overlay.querySelector("#ephone-spaces-name");
        input.value = "";
        close();
        render();
        const nameElement = document.getElementById("me-space-name");
        if (nameElement) nameElement.textContent = window.EPHONE_SPACE_NAME;
        const switchButton = document.getElementById("me-space-button");
        if (switchButton)
          switchButton.title = `当前人设空间：${window.EPHONE_SPACE_NAME}（点击切换或新建）`;
      } catch (error) {
        window.alert(error?.message || "新建空间失败，请稍后重试。");
      } finally {
        createButton.disabled = false;
      }
    });
    moveButton.addEventListener("click", async () => {
      if (transferBusy || !moveMode || !moveTargetId || !resolveMove) return;
      const destination = readSpaces().find((space) => space.id === moveTargetId);
      if (!destination) return;
      const movingName = moveMode.name;
      const movingId = moveMode.id;
      const copying = moveMode.action === "copy";
      transferBusy = true;
      moveButton.disabled = true;
      moveButton.textContent = copying ? "正在复制…" : "正在移动…";
      try {
        let result;
        if (copying) result = await (moveMode.kind === "npc" ? copyNpcData : copyChatData)(moveMode.id, moveTargetId);
        else await moveChatData(moveMode.id, moveTargetId);
        const resolve = resolveMove;
        resolveMove = null;
        overlay.classList.remove("visible");
        moveMode = null;
        moveTargetId = null;
        resolve(true);
        if (!copying && typeof window.refreshPersonaSpaceData === "function") {
          try {
            await window.refreshPersonaSpaceData({ movedChatId: movingId });
          } catch (refreshError) {
            console.error("移动后刷新角色列表失败", refreshError);
          }
        }
        window.alert(result?.reused ? `“${destination.name}”已有“${movingName}”，已复用原档案，没有重复创建或覆盖。` : `已将“${movingName}”${copying ? "的设定复制" : "移动"}到“${destination.name}”。${copying ? "原空间未改变，聊天记录和记忆未复制；已有群成员直接复用。" : ""}`);
      } catch (error) {
        console.error(copying ? "复制设定失败" : "移动角色失败", error);
        window.alert(error?.message || (copying ? "复制失败，请稍后重试。" : "移动角色失败，请稍后重试。"));
        moveButton.textContent = "移动到此空间";
        render();
      } finally { transferBusy = false; render(); }
    });
    document.body.append(overlay);
    return {
      overlay,
      render,
      close,
      setMoveMode(value) {
        moveMode = value;
        moveTargetId = null;
      },
      beginMove(value) {
        return new Promise((resolve) => {
          moveMode = value;
          moveTargetId = null;
          resolveMove = resolve;
          render();
          overlay.classList.add("visible");
        });
      },
    };
  }

  document.addEventListener("DOMContentLoaded", () => {
    const modal = makeModal();
    const spaceName = document.getElementById("me-space-name");
    if (spaceName) spaceName.textContent = window.EPHONE_SPACE_NAME;
    const button = document.getElementById("me-space-button");
    if (button) {
      button.title = `当前人设空间：${window.EPHONE_SPACE_NAME}（点击切换或新建）`;
      button.addEventListener("click", () => {
        modal.setMoveMode(null);
        modal.render();
        modal.overlay.classList.add("visible");
      });
    }

    window.EPhoneSpaces.moveChat = async (chatId, name) =>
      modal.beginMove({ id: chatId, name: name || "角色" });
    window.EPhoneSpaces.copyChat = async (chatId, name) =>
      modal.beginMove({ id: chatId, name: name || "角色或群聊", action: "copy" });
    window.EPhoneSpaces.copyNpc = async (npcId, name) =>
      modal.beginMove({ id: npcId, name: name || "NPC", action: "copy", kind: "npc" });
  });

  window.EPhoneSpaces = {
    backup,
    bindDatabases,
    copyChatData,
    copyNpcData,
    async switchSpace(spaceId) {
      return switchSpace(spaceId);
    },
    moveChat: async () => {
      throw new Error("空间界面还在加载，请稍后再试。");
    },
    copyChat: async () => { throw new Error("空间界面还在加载，请稍后再试。"); },
    copyNpc: async () => { throw new Error("空间界面还在加载，请稍后再试。"); },
  };
})();
