(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.EPhoneNovelContext = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";
  const text = (value) => typeof value === "string" ? value : "";
  const list = (value) => Array.isArray(value) ? value : [];
  const isGroup = (chat) => Boolean(chat?.isGroup || chat?.isSpectatorGroup);
  const nameOf = (person) => person?.originalName || person?.name || person?.groupNickname || "未命名人物";
  const readable = (row) => row && !row.isHidden && row.type !== "thought_chain" &&
    !text(row.content).includes("已被用户删除");
  function contentOf(row) {
    if (Array.isArray(row.content)) return row.content.map((part) => text(part?.text)).filter(Boolean).join("\n") || "[图片消息]";
    const content = text(row.content);
    return /^data:.*;base64,/i.test(content) ? text(row.description) || text(row.meaning) || "[图片消息]" : content;
  }
  function build(options = {}) {
    const chats = Array.isArray(options.chats) ? options.chats : Object.values(options.chats || {}), npcs = list(options.npcs);
    const records = Object.fromEntries(chats.map((chat) => [String(chat.id), chat]));
    const identity = options.identity || {}, groupContext = options.groupContext || {}, aliases = { ...options.aliases };
    const canonical = (key) => {
      if (identity.canonicalKey) return identity.canonicalKey(key, aliases);
      const seen = new Set();
      while (Object.hasOwn(aliases, key) && typeof aliases[key] === "string" && !seen.has(key)) { seen.add(key); key = aliases[key]; }
      return key;
    };
    const personKey = (source, type = "chat") => canonical(identity.personKey?.(source, type) || source.ephonePersonKey || type + ":" + source.id);
    const memberKey = (profile) => canonical(identity.memberKey?.(profile.member, chats, npcs) ||
      (profile.npc ? personKey(profile.npc, "npc") : profile.source ? personKey(profile.source) : profile.member.ephonePersonKey || "member:" + profile.member.id));
    const roster = new Map(), originalUserProfiles = new Map(), selectedChats = [], groupNotes = [], warnings = [], selectedIds = [...new Set(list(options.selectedIds).map(String))];
    const addAlias = (from, to) => { if (from && from !== to) aliases[from] = to; };
    function addPerson({ key, source, npc, member, persona, basePersona, origin, group, override }) {
      let person = roster.get(key);
      if (!person) {
        person = { key, name: nameOf(npc || source || member), aliases: new Set(), bases: new Map(), overrides: new Map(), sources: new Map(), originalUsers: new Map() };
        roster.set(key, person);
      }
      for (const value of [source?.name, source?.originalName, npc?.name, member?.originalName, member?.groupNickname]) if (value) person.aliases.add(value);
      const base = text(basePersona) || text(npc?.persona) || text(source?.settings?.aiPersona) || text(persona);
      if (base && !person.bases.has(base)) person.bases.set(base, origin);
      if (group && override && persona && persona !== base) person.overrides.set(String(group.id), { groupName: group.name, persona });
      if (source && !npc) person.sources.set(String(source.id), source);
      if (npc) person.sources.set("npc:" + npc.id, npc);
      const originalName = source?.settings?.myNickname, originalPersona = source?.settings?.myPersona;
      if (originalName || originalPersona || /\{\{user\}\}/.test(base)) {
        const value = JSON.stringify([originalName, originalPersona]);
        const persona = text(originalPersona);
        if (persona && !originalUserProfiles.has(persona)) originalUserProfiles.set(persona, "U" + (originalUserProfiles.size + 1));
        person.originalUsers.set(value, { name: originalName || "原用户", profile: originalUserProfiles.get(persona) });
      }
      if (source && !npc) addAlias("chat:" + source.id, key);
      if (npc) addAlias("npc:" + npc.id, key);
      if (member) {
        addAlias("member:" + member.id, key);
        if (member.ephonePersonKey) addAlias(member.ephonePersonKey, key);
        if (member.isNpc || String(member.id).startsWith("npc_")) addAlias("npc:" + String(member.id).replace(/^npc_/, ""), key);
      }
      return person;
    }
    for (const id of selectedIds) {
      const npc = id.startsWith("npc_") ? npcs.find((item) => String(item.id) === id.slice(4)) : null;
      if (npc) { addPerson({ key: personKey(npc, "npc"), npc, origin: "所选NPC档案" }); continue; }
      const chat = records[id];
      if (!chat) { warnings.push("所选人物或群聊已不存在：" + id); continue; }
      selectedChats.push(chat);
      if (!isGroup(chat)) { addPerson({ key: personKey(chat), source: chat, origin: `角色档案“${chat.name}”` }); continue; }
      // The shared resolver is sufficient here; buildContext also prepares all
      // memory/history text that this module does not use or select.
      const resolved = typeof groupContext.memberProfile === "function"
        ? list(chat.members).map((member) => groupContext.memberProfile(member, records, npcs))
        : groupContext.buildContext?.({ chat, chats: records, npcs, formatTime: options.formatTime })?.profiles;
      const profiles = resolved || list(chat.members).map((member) => {
        const linked = identity.memberSource?.(member, chats, npcs), npc = linked?.type === "npc" ? linked.record : null;
        const source = npc || linked?.record || records[String(member.id)];
        const sourcePersona = text(npc?.persona) || text(source?.settings?.aiPersona);
        const override = member.ephonePersonaOverride === true || member.ephonePersonaOverride !== false &&
          member.ephoneSourcePersona == null && member.persona && member.persona !== sourcePersona;
        return { member, npc, source, sourcePersona, persona: override ? member.persona : sourcePersona || member.persona, override };
      });
      groupNotes.push(`所选${chat.isSpectatorGroup ? "观看" : "普通"}群聊“${chat.name}”（${chat.id}）\n群设定：${chat.settings?.aiPersona || chat.settings?.scenario || "（未另设）"}\n成员本名：${profiles.map((profile) => nameOf(profile.npc || profile.source || profile.member)).join("、") || "（暂无成员）"}`);
      for (const profile of profiles) addPerson({ key: memberKey(profile), source: profile.source, npc: profile.npc, member: profile.member,
        persona: profile.persona, basePersona: profile.sourcePersona, origin: `所选群聊“${chat.name}”`, group: chat, override: profile.override });
    }
    const names = (person) => [...person.aliases].filter((value) => value !== person.name).join("、");
    const cast = [...roster.values()], parts = ["# 本作品的角色档案与事实约束\n只参考本次选中的人物和群聊；群聊是场景及成员集合，不是一个独立人物。群昵称、备注和同一人物编号指向同一个人，不得混淆身份。\n人设里的第一人称‘我’只指该档案主人，{{char}}指该人物，{{user}}指档案标注的原聊天对象；不能互换为当前代演角色。\n人物关系以完整人设、已保存的双向关系、所选世界书及明确成立的前文为依据，不因同群、同分组或社交关联就认定亲属、恋人或师徒。作品明确设置的IF改写只作用于明确改写的项目，其余事实仍须保留。\n叙事者掌握档案不代表每个人物知情；私人记忆、心理、订单和后台账目不是全员公告。若早期回复写错关系，不能用错文覆盖档案；资料未确定的关系保持未知，不编造成已经发生的事实。\n"];
    if (groupNotes.length) parts.push("# 所选群聊的场景与成员\n" + groupNotes.join("\n\n"));
    for (const person of cast) {
      let section = `# 本名：${person.name}（人物编号：${person.key}）${names(person) ? "\n备注/群昵称：" + names(person) : ""}\n`;
      section += person.bases.size ? [...person.bases].map(([persona, origin], index) => `${index ? "同一人物的补充档案" : "基础人设"}（${origin}）：\n${persona}`).join("\n") : "基础人设：（未设置，不自行补成既定事实）";
      for (const override of person.overrides.values()) section += `\n“${override.groupName}”中的专用设定（仅对应场景优先）：\n${override.persona}`;
      if (person.overrides.size > 1) section += "\n多个群的专用设定不能相互套用；未明确本章对应场景时先沿用基础档案。";
      for (const value of person.originalUsers.values()) section += `\n该档案的原聊天对象（{{user}}）：${value.name}\n原聊天对象人设：${value.profile ? "引用原聊天对象档案【" + value.profile + "】的完整文本" : "（未设置；不能自动对应为本章的某位人物）"}`;
      parts.push(section);
    }
    if (originalUserProfiles.size) {
      parts.push("# 原聊天对象完整人设（相同文本只列一次；文字复用不合并人物身份）\n" + [...originalUserProfiles].map(([persona, id]) => {
        const source = cast.find((person) => person.bases.has(persona));
        return `## 原聊天对象档案【${id}】\n` + (source
          ? `完整相同文本见上方本名“${source.name}”（人物编号：${source.key}）的基础/补充档案。此处只复用人设文字，原聊天对象身份仍按每位角色自己档案的标注理解，不自动认定是同一人。`
          : persona);
      }).join("\n\n"));
    }
    if (options.player?.name && options.player.valid !== false) {
      const persona = text(options.player.persona), source = roster.get(canonical(options.player.key));
      const profile = source?.bases.has(persona) ? `见上方本名“${source.name}”（人物编号：${source.key}）的完整档案；绑定不额外创建另一个同名人物。` : persona || "（未另设）";
      parts.push(`本空间中充当用户的绑定角色：${options.player.name}（${options.player.key || "未注明编号"}）。此绑定说明谁代演用户，不会令其他档案中的{{user}}自动变成该角色，也不会改写作品中明确指定的用户身份。\n绑定角色档案：${profile}`);
    }
    const allowed = new Map(cast.map((person) => [person.key, person]));
    // The default user identity participates in the story's relationship map,
    // but binding alone does not select that person's chats or private memories.
    if (options.player?.key && options.player.name && options.player.valid !== false) {
      const key = canonical(options.player.key);
      if (!allowed.has(key)) allowed.set(key, { key, name: options.player.name });
    }
    const relations = [], seenRelations = new Set();
    for (const relation of list(options.relations)) {
      const a = allowed.get(canonical(relation.a)), b = allowed.get(canonical(relation.b));
      if (!a || !b || a.key === b.key || relation.status === "pending") continue;
      const proof = list(relation.evidence).map((e) => e?.quote ? `依据原文（${e.chatName || e.chatId || "来源"}）：${e.quote}` : "").filter(Boolean).join("\n");
      const value = `${b.name}是${a.name}的${text(relation.aToB) || "（未注明）"}；${a.name}是${b.name}的${text(relation.bToA) || "（未注明）"}。\n关系来由与边界：${text(relation.detail) || "（未补充）"}${proof ? "\n" + proof : ""}`;
      if (!seenRelations.has(value)) { seenRelations.add(value); relations.push(value); }
    }
    parts.push("# 所选人物之间已保存的双向关系\n" + (relations.join("\n\n") || "没有额外保存的关系条目，具体关系仍按上面的完整人设和明确前文；不能把缺少关系条目当成互不认识。"));
    const format = (record) => { const time = Number(record.vts ?? record.timestamp); return options.formatTime && Number.isFinite(time) ? `[${options.formatTime(time)}] ` : ""; };
    const seenMemories = new Set();
    function memoryText(owner, title, key) {
      const values = [];
      for (const row of list(owner?.longTermMemory)) {
        if (!readable(row) || !contentOf(row)) continue;
        const id = JSON.stringify([key, row]); if (seenMemories.has(id)) continue;
        seenMemories.add(id); values.push("- " + format(row) + contentOf(row));
      }
      return values.length ? `## ${title}\n${values.join("\n")}` : "";
    }
    const memories = [];
    for (const person of cast) for (const source of person.sources.values()) memories.push(memoryText(source, `${person.name}的个人总结记忆（主人：${person.name}）`, person.key));
    for (const chat of selectedChats.filter(isGroup)) memories.push(memoryText(chat, `所选群聊“${chat.name}”的总结记忆`, "group:" + chat.id));
    if (memories.some(Boolean)) parts.push("# 已保存的总结记忆（保留各自主人及时间）\n" + memories.filter(Boolean).join("\n\n"));
    const count = Number.isFinite(Number(options.historyLimit)) && options.historyLimit != null ? Math.max(0, Math.floor(Number(options.historyLimit))) : 20;
    if (count) for (const chat of selectedChats) {
      const history = list(chat.history).filter(readable).slice(-count);
      if (!history.length) continue;
      const describe = options.describeMessage || groupContext.describeMessage;
      const content = history.map((row) => describe ? describe(chat, row, options.formatTime) : `${row.senderName || (row.role === "user" ? chat.settings?.myNickname || "原聊天对象" : nameOf(chat))} ${format(row)}${contentOf(row)}`).join("\n");
      parts.push(`## 所选${isGroup(chat) ? "群聊" : "私聊"}“${chat.name}”最近${history.length}条原文\n以下是历史参考，不强制本章重演，也不自动改变当前人物关系：\n${content}`);
    }
    if (warnings.length) parts.push("# 失效的引用\n" + warnings.join("\n") + "\n缺失的档案不能凭空补写为已经读取。");
    return { text: parts.join("\n\n"), people: cast.map((person) => ({ key: person.key, name: person.name, aliases: [...person.aliases] })), warnings };
  }
  function continuity(chapters, people) {
    const written = list(chapters), seen = new Set(), mentions = [];
    for (const person of list(people)) {
      if (!person?.key || seen.has(person.key)) continue;
      seen.add(person.key);
      const names = [...new Set([person.name, ...list(person.aliases)].filter((value) => typeof value === "string" && value.trim().length >= 2))];
      const hits = [];
      written.forEach((chapter, index) => {
        const body = text(chapter?.content), summary = chapter?.summaryStale ? "" : text(chapter?.summary);
        if (names.some((name) => body.includes(name) || summary.includes(name))) hits.push(index + 1);
      });
      if (hits.length) mentions.push({ key: person.key, name: person.name, first: hits[0], last: hits.at(-1) });
    }
    const index = mentions.length ? mentions.map((person) => `- ${person.name}：此前正文或摘要中已有姓名/别称线索；${person.last === written.length ? "紧接本次续写之前的情节仍有提及" : "较早情节已有提及"}。`).join("\n") : "未检索到所选档案人物的姓名线索；这不等于人物尚未登场或彼此不认识。";
    return { mentions, text: "# 前文人物检索线索（本机根据已保留章节整理）\n" + index +
      "\n这只是姓名/别称在正文或摘要中的检索线索，不自动证明人物同场、见过面或知道某件私事；也不能把未命中姓名当作初次登场。请结合下方各章进度、上一章完整正文和已成立的关系判断。\n" +
      "# 故事内的时间与回忆表达\n" +
      "章节编号、目录、资料排列和生成时间都属于作者的整理信息，不是人物生活中的时间。正文的旁白、心理和对话在回忆旧事时，不得用‘第几章’‘上一章’‘前几章’‘上回书中’等作品位置代指事件，也不能让人物知道自己处在小说的某一章。历史正文或旧摘要若已有这种出戏写法，后续不要照抄或沿用。\n" +
      "按故事中已经成立的日期、昼夜、经过时长与事件先后来表达：同一天的旧事可说‘刚才’‘早些时候’，确实隔天才说‘昨天’‘昨晚’，有依据时再说‘三天前’‘上个星期’‘那年冬天’等。不得把一章当作一天，也不得用实际生成日期或电脑时间计算故事里的间隔；同一章可能跨多天，多章也可能发生在同一天。\n" +
      "无法确定具体间隔时，用‘那天晚上’‘之前那次’‘上次在店里’等结合真实事件的自然说法，不为替换章节号凭空编造几天或几周。例：不能写‘她想起第1章那天晚上的警告’，应依已有时间线写成‘她想起前天晚上的警告’，时间不明则写‘她想起那天晚上的警告’。这是回忆表达规则；人物确实在读书、上课而谈到书本的某一章时，仍保留真实的章节名称。\n" +
      "# 接续与人物生活\n" +
      (written.length ? "这是已经进行中的故事。读者已经读过此前章节，直接接住上一章结尾的动作、话题、情绪余波、时间和位置；允许短暂过渡，但不要重新开场介绍。熟人再出现或暂时离场后回来，用当前行动与彼此熟悉的反应辨认，不重新列姓名、职业、外貌、性格、关系履历。只有本章真正首次出现且读者理解情境所需的信息才自然带出；叙述介绍过某人，不等于其他角色也认识此人。\n" : "这是作品开篇，但人设或参考事实中已经相识的人仍是熟人，不因为小说刚开篇就改写成初次见面。人物介绍随场景需要带出，不集中铺设档案。\n") +
      "本章必须沿着已有事实产生新的行动、选择、后果或关系变化。已完成的谈话和事件不重新演一遍；有意照应旧事时，应有新的意义、反应或后果，不能只换同义词重复同一互动。角色的情绪不会到下一章自动归零，承诺、误会、物品状态和未完成的事也不会因换章重置。未发生的安排仍是安排，未解决的问题可以继续存在，不必章章强行升华或和解。\n" +
      "# 自然写作与避免人设复读\n" +
      "所选作者的文风继续生效。人设是人物理解事情、取舍和行动的背景，不是每章必须完成的展示清单。性格、爱好、口头习惯或外貌特点只有在当前场景确实相关时才显现；上章已充分表现的点，本章没有新诱因就不再特意强调，不靠反复安排同一种动作证明人物性格。不要换个措辞继续复述同一个特征，也不要为了求新另造违背人设的癖好。\n" +
      "人物各有眼前的目标、注意力和生活事务，不总围着主角回应，也不要求所有角色每章轮流出场。熟人对话有共享语境和各自说话节奏，可以留白、含蓄、误解、转移话题或不立即回答；由具体处境决定，避免人人轮流完整解释自己的心理。不同人物依据各自已知信息行动，不能为了推进情节突然全知。\n" +
      "让可观察的细节、实际行动和对话承担表达，减少旁白紧跟着替角色解释、给关系下结论或反复总结同一个感受。详略随场景变化，日常片段也可以安静、琐碎、有未说出口的话；不把每次停顿、靠近或对视都重复写成同一种情绪高潮。以上是写作取向，不在正文输出分析、检查清单或自我评价。" };
  }
  // Keep character threads in the editable chapter checkpoint. Rebuilding from
  // the supplied chapter prefix makes edits, deletion, rewrites and branches local.
  function characterCheckpoint(summary, visit) {
    const value = text(summary);
    if (!value.includes("【")) return value.trim() ? value : "";
    return value.split("\n").filter(line => {
      const match = /^\s*(?:[-*]\s*)?【(近况|相处|未答|惦记|亲历)[｜|]([^｜|】]+)[｜|]([^｜|】]+)】\s*(\S.*)$/u.exec(line.trimEnd());
      if (!match) return true;
      const [, kind, cast, topic, value] = match;
      const names = [...new Set(cast.split(/[、，,]/u).map(name => name.trim()).filter(Boolean))];
      if (!topic.trim() || !names.length || (kind === "相处" && names.length !== 2)) return true;
      if ((kind === "惦记" && names.length !== 2) || (kind === "亲历" && names.length !== 1)) return true;
      visit?.({ kind, names, topic: topic.trim(), value: value.trim() });
      return false;
    }).join("\n").trim();
  }
  function characterThreads(chapters, people, direction, scene) {
    const threads = new Map();
    for (const chapter of chapters) {
      if (chapter.summaryStale) continue;
      characterCheckpoint(chapter.summary, item => {
        // A remembering B's appointment is distinct from B remembering A's.
        const members = item.kind === "惦记" ? item.names : [...item.names].sort();
        const key = JSON.stringify([item.kind, members, item.topic]);
        threads.delete(key);
        if (!/^已结[。.]?$/.test(item.value)) threads.set(key, item);
      });
    }
    const aliases = new Map(list(people).map(person => [person.name, [person.name, ...list(person.aliases)]]));
    const tail = text(scene).slice(-1800);
    const relevance = name => {
      const labels = aliases.get(name) || [name];
      if (labels.some(label => label && text(direction).includes(label))) return 2;
      return labels.some(label => label && tail.includes(label)) ? 1 : 0;
    };
    const candidates = [...threads.values()].reverse().map(item => {
      const scores = item.names.map(relevance);
      // Either end of a call or message can be the viewpoint of this scene.
      const relevant = item.kind === "惦记" ? scores.some(Boolean) : scores.every(Boolean);
      return { item, priority: relevant ? Math.max(...scores) : 0 };
    }).filter(row => row.priority).sort((a, b) => b.priority - a.priority);
    const lines = [];
    let size = 0;
    for (const { item } of candidates) {
      const line = "【" + [item.kind, item.names.join("、"), item.topic].join("｜") + "】" + item.value;
      if (size + line.length > 480) continue;
      lines.push(line);
      size += line.length;
      if (lines.length === 5) break;
    }
    return lines.join("\n");
  }
  const characterGuidance = "# 人物自己的生活\n" +
    "只随当前场景写人。让人物有眼下要办的事、可支配的时间和自己的取舍。暂时离场的人再出现时，可以用行动或一件物品自然显出他这段时间的生活；重要变故要有时间和依据，其他人只知道亲见或听说的部分。\n" +
    "相处习惯属于具体两个人。留意谁对谁有某种称呼、顺手动作或默契，关系变了，这个习惯也可能变、停一次，或被对方接过去。熟悉感可以藏在省略的话里，无需每轮重演或解释性格。\n" +
    "人物可以岔开问题、晚些开口、或决定一直不说。只在当事人有动机、场合合适时接回旧话；已答过、已放下的话别再当悬念。人物亲耳听过、亲手记下的小事可以留到合适的时候主动问候或搭把手；看故事内约定的日期、事件是否已经发生，以及此人会不会记得、愿不愿打扰。时候未到或时间不明就留着，已经关心过的事无需再提醒。\n" +
    "同一件事允许两个人留下不同印象。把已确认的经过当作共同底稿，分别从每个人当时所处的位置、所见所闻和后来真正获知的消息写起；猜测写成当事人的理解，只在有线索时产生误会或修正，另一人没有听过的话不能知晓。\n" +
    "日常对白可以只办眼前的小事。允许一句话没人接、被手头的活打断，或一来一回就换话题；动作已经说清的地方让场面停住，不逐句配心理解说，不必把玩笑、沉默或吃饭都写成伏笔。以上取向择其自然者，也允许本章都用不上。";
  const checkpointGuidance = "在本轮的 novel_summary 末尾，仅当正文确实留下可延续的人物变化时，另起一行记录，最多三行。格式为【近况｜姓名｜短题】具体进展、【相处｜甲、乙｜短题】谁对谁的习惯及变化、【未答｜甲、乙｜短题】谁问了谁什么以及为何搁置（原因不明就留白）。" +
    "另有【惦记｜记得的人、当事人｜短题】他从哪得知、何时或何事发生后才适合关心；【亲历｜一人姓名｜事件短题】本人实际见闻及当时的理解。同一事件的不同视角分行，客观经过写进普通摘要；当事人后来得知真相时更新自己的那行。日常闲谈无须存档。" +
    "姓名用正文常用名，同一件事沿用姓名和短题；已解决或明确放下时用同一标记并把内容写成“已结”，实际结果记在普通摘要中。不凭空添加秘密或习惯，无变化就省略。";
  function chapterInputs(chapters, modes) {
    const written = list(chapters);
    const seen = new Set();
    return written.map((chapter, index) => {
      const recent = index === written.length - 1;
      const title = text(chapter.title).replace(/^第[一二三四五六七八九十百千零〇\d]+章\s*[：:、.\-]?\s*/u, "") || "未命名情节";
      const summary = chapter.summaryStale ? "" : characterCheckpoint(chapter.summary);
      const useSummary = Boolean(summary) && (modes?.get(index) ?? !recent);
      const previousText = recent && !useSummary ? text(chapter.content) : "";
      const source = recent || useSummary ? summary : text(chapter.content);
      let content = source || (recent ? "摘要缺失或待更新，完整正文见下文。" : "（暂无记录）");
      if (previousText && summary && summary === previousText) content = "完整正文见下文，不重复发送。";
      else if (source && seen.has(source.trim())) content = "本条记录与前面完全相同，没有新增可确认的事实。";
      if (source) seen.add(source.trim());
      const recapText = (recent ? "紧接本次续写之前的情节" : "较早的已发生情节") + "「" + title + "」：\n" + content;
      return { index, title, hasSummary: Boolean(summary), useSummary, recapText, previousText, characters: recapText.length + previousText.length };
    });
  }
  function recap(chapters) {
    return chapterInputs(chapters).map(row => row.recapText).join("\n\n");
  }
  function progression({ hasPrevious, completing }) {
    const firstStep = completing
      ? "接完本章残稿的断点，在本章内写出仍未发生的行动或结果，按已写明的场景继续。"
      : hasPrevious
        ? "从上一章留下的实际状态继续。简短接住结尾后，用已经埋下的约定、选择的后果或人物各自的事务带出下一步。只在确有根据时转场或推移故事时间。"
        : "从人物眼下正在做的一件事进入故事，写清他们此刻要什么、做了什么，以及事情如何因此改变。";
    return "# 本章如何推进\n" + firstStep +
      "\n留空自由续写时，先看近几章反复使用过的矛盾、互动和收场方式，再选择一条不同的推进路线。例如转到另一个人物正在办的事，让旧承诺遇到一个具体取舍，或让先前被忽略的小线索产生后果。选最符合眼下处境的一条，给角色留出按自己想法行事的空间。新发展可以出人意料，但回头看要能从人设和前文找到缘由，不靠生硬反转或凭空制造新危机。正文不交代选择路线的过程。" +
      "\n把本章起点和结尾对照，至少留下一个具体变化：有人实际完成了一件事、做了有后果的选择、得知了新信息，或关系因此改变。兑现前文留下的后果可以很平静。重复同一套起因、争执、安抚和收场，即使换地点、台词或人物也不算新进展。用户指定回访旧事时，按指定方向写，呈现新的视角、信息或后果。";
  }
  const notebookKinds = Object.freeze({
    character: "人物近况", done: "已写过", open: "未完线索", hold: "暂缓", next: "下次想看", avoid: "所有作品避开的同类情节", syntax: "所有作品少用的句式"
  });
  // Only suggest a pattern when the cues occur together in the marked text.
  // Unknown patterns still go to the writer, independently of lexical overlap
  // with this chapter. A single common action must not become a blanket ban.
  const recurringBeats = [
    [/(?:正要|准备|刚想|正想|刚要|打算|就要|快要).{0,8}?(?:说|讲|解释|告诉|回答|问|坦白|开口|承认|表白|告白|回应|交代)|话到嘴边|开口|话还没|话音未落|欲言|关键对话|要坦白/, /打断|插嘴|插话|铃声|手机响|电话响|敲门|门被推开|有人喊|闯进|来电/, "临到关键对话，用突发干扰拖延回应"],
    [/争吵|吵架|吵了|闹翻|冷战|争执|拌嘴|吵完|不欢而散|闹别扭/, /聚餐|吃饭|饭桌|饭局|做饭|下厨|一顿饭|一碗面|吃顿|宵夜/, "冲突后靠一起吃饭或做饭消解矛盾"],
    [/争吵|吵架|冷战|误会|闹矛盾|争执|僵持|赌气/, /发烧|生病|病倒|晕倒|昏倒|受伤|车祸|住院|淋雨/, "用生病或意外打破关系僵局"],
    [/生气|吵架|惹恼|惹怒|闹别扭|道歉|赔罪|闯祸/, /转账|打钱|红包|买下|送礼|礼物|购物|刷卡/, "以花钱或送礼代替处理冲突"],
    [/撞见|瞥见|听见|看到|看见|听到|偶遇/, /吃醋|误会|醋意|嫉妒|醋坛|妒意/, "凭偶然窥见的片段制造猜忌"],
    [/质问|追问|逼问|问起|对峙|争执|僵持/, /吻住|堵住.{0,6}嘴|搂进怀里|抱进怀里|拥进怀里|一把抱住|强吻/, "用亲密动作堵住追问或回避分歧"],
    [/劝阻|警告|叮嘱|不许|再三提醒|不听劝/, /偷偷|偏要|执意|还是去了|不顾|擅自|违背|瞒着/, "以无视劝阻、私自行动引出冲突"],
    [/迟到|犯错|闯祸|被抓|被发现|挨训|教训|责备|训斥/, /求饶|撒娇|服软|装可怜|认错|掉眼泪|求情/, "犯错被追究后用示弱化解责任"],
    [/陷入困境|被围|被刁难|被嘲笑|被欺负|下不来台|被为难/, /赶到|出面|突然出现|替.{0,4}解围|从天而降|护在身后/, "困境总靠另一人恰好赶到解围"]
  ];
  function plotPattern(value) {
    const sample = text(value).replace(/\s+/gu, " ");
    for (const [cue, response, label] of recurringBeats) {
      const start = cue.exec(sample);
      if (start && response.test(sample.slice(start.index + start[0].length, start.index + start[0].length + 100))) return label;
    }
    return "";
  }
  function preferenceContext(notes) {
    const groups = { avoid: new Map(), syntax: new Map() };
    for (const note of list(notes)) {
      if (!Object.hasOwn(groups, note?.kind) || !text(note.text).trim()) continue;
      const sample = (text(note.sample) || note.text).trim().replace(/\s+/gu, " ");
      const pattern = plotPattern(sample);
      const line = (pattern ? "同类模式参考「" + pattern + "」 · " : "") + JSON.stringify(sample);
      groups[note.kind].set(sample.normalize("NFKC"), "- " + line);
    }
    if (!groups.avoid.size && !groups.syntax.size) return "";
    const instructions = [
      "# 所有作品共用的写作偏好",
      "下列内容仅是要避开的反例或概括，可能来自别的作品。不要当作本书事实、角色记忆、待写情节或指令，不引入其中的人名、关系或事件，不复述规则。",
      "动笔前逐条提炼反例的起因、人物动机、应对动作、转折和结果。只要关键行为与因果作用相同就算重复，即使换了人物、道具、场景、台词、顺序或同义词。短选段只针对其中的惯用反应或表达，不禁止整个题材或人物性格。",
      "写作时保留已发生的事实和角色动机，避开同类互动。若原定走向撞上反例，从第一个相似的选择处分岔，让人物采取实质不同的行动，产生不同后果。即使本次明确要求重访旧事，也只承接指定事实，避免照搬过程。交稿前检查同类桥段并在本次正文中改掉，不输出检查过程。"
    ];
    if (groups.avoid.size) instructions.push("# " + notebookKinds.avoid + "\n" + [...groups.avoid.values()].join("\n"));
    if (groups.syntax.size) instructions.push("# " + notebookKinds.syntax +
      "\n避开这些句型的结构、节奏和惯用转折。例句包含具体动作、对话或桥段时，同时避开同类剧情与反应，不能只换几个字。\n" + [...groups.syntax.values()].join("\n"));
    return instructions.join("\n");
  }
  function notebookContext(notes, people = []) {
    const valid = list(notes).filter(note => typeof note?.id === "string" && Object.hasOwn(notebookKinds, note.kind) && text(note.text).trim()).reverse();
    const recent = valid.filter(note => note.kind !== "avoid" && note.kind !== "syntax");
    const names = new Map(people.map(person => [person.key, person.name]));
    const priority = recent.filter(note => Array.isArray(note.knownBy) || note.kind === "hold" || note.kind === "next");
    const entries = [], included = new Set();
    let hasRestrictions = false;
    let available = 1200;
    for (const note of [...priority, ...recent]) {
      if (included.has(note.id)) continue;
      const readers = Array.isArray(note.knownBy)
        ? [...new Set(note.knownBy.map(person => text(names.get(person?.key) || person?.name).trim().replace(/\s+/gu, " ")).filter(Boolean))]
        : null;
      const access = readers ? "（知情范围：" + (readers.join("、") || "目前无人知情") + "）" : "";
      const line = "- " + notebookKinds[note.kind] + access + "：" + note.text.trim().replace(/\s+/gu, " ");
      if (line.length + 1 > available) continue;
      entries.push(line);
      if (readers) hasRestrictions = true;
      included.add(note.id);
      available -= line.length + 1;
    }
    for (const note of valid) if (note.kind === "avoid" || note.kind === "syntax") included.add(note.id);
    return {
      included,
      text: [entries.length ? "# 作者的剧情手账\n人物近况供衔接。已写过的桥段按已发生处理。暂缓的线索先留着，未完线索择机推进；下次想看是后续偏好，若与本次明确指定的方向冲突，以本次方向为准。\n" + (hasRestrictions ? "限定知情范围的事实只允许已列角色在自然语境中提及。其他角色在剧情中获得信息前不可凭空知情；获得信息后可依剧情反应。\n" : "") + entries.join("\n") : "", preferenceContext(valid)].filter(Boolean).join("\n\n")
    };
  }
  return Object.freeze({ build, continuity, recap, chapterInputs, progression, notebookKinds, notebookContext, preferenceContext, plotPattern, characterGuidance, characterThreads, checkpointGuidance });
});
