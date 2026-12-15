"use strict";
const assert = require("node:assert/strict");
const identity = require("./player-identity.js");
const groupContext = require("./group-context.js");
const core = require("./novel-context.js");
const profile = "完整人物档案".repeat(800) + "：杨帆是林澈的师兄，林珣是两人的师父；我是杨帆，{{user}}原来是师父。";
const a = { id: "a", name: "师兄备注", originalName: "杨帆", ephonePersonKey: "shared-a",
  settings: { aiPersona: profile, myNickname: "师父", myPersona: "林珣，杨帆和林澈的师父。" },
  longTermMemory: [{ content: "杨帆答应林澈次日一起练功。", vts: 100 }, { content: "杨帆答应林澈次日一起练功。", vts: 101 }],
  history: [{ role: "assistant", senderName: "杨帆", content: "OLDER_NOT_SELECTED", timestamp: 1 },
    { role: "assistant", senderName: "杨帆", content: "NEW_FULL_TEXT：" + "未截断的长句".repeat(50) + "；我用手机给师弟转账。", timestamp: 2 },
    { role: "assistant", type: "narration", content: "这句已被用户删除", timestamp: 3 },
    { role: "system", isHidden: true, content: "SECRET_HIDDEN", timestamp: 4 }] };
const b = { id: "b", name: "林澈", originalName: "林澈", settings: { aiPersona: "我叫林澈，杨帆是我的师兄，林珣是师父。" },
  longTermMemory: [{ content: "个人记忆：已经约好与杨帆一起练功。", vts: 99 }], history: [{ role: "user", content: "UNSELECTED_PRIVATE_HISTORY", timestamp: 4 }] };
const npc = { id: 7, name: "林珣", persona: "林澈和杨帆都是我的弟子。", associatedWith: ["a", "b"], longTermMemory: [{ content: "NPC的主人明确的记忆", vts: 98 }] };
const hidden = { id: "hidden", name: "未选择角色", originalName: "未选择角色", settings: { aiPersona: "UNSELECTED_PERSONA_SECRET" }, history: [{ role: "assistant", content: "UNSELECTED_HISTORY_SECRET", timestamp: 5 }] };
const group = { id: "g", name: "练功场", isGroup: true, isSpectatorGroup: true, settings: { aiPersona: "群内场景是在古风书院。" },
  members: [
    { id: "a", originalName: "杨帆", groupNickname: "大师兄", persona: "过期群人设不能覆盖基础", ephoneSourcePersona: "过期群人设不能覆盖基础", ephonePersonaOverride: false },
    { id: "b", originalName: "林澈", groupNickname: "小师弟", persona: "本群额外设定：林澈正在养伤。", ephonePersonaOverride: true },
    { id: "npc_7", originalName: "林珣", isNpc: true, persona: npc.persona },
    { id: "orphan", originalName: "张宁", groupNickname: "同窗", persona: "只存在于群聊的成年人同窗，有自己的工作。" }
  ], longTermMemory: [{ content: "本群记忆：师父安排两位弟子周末练功。", vts: 95 }],
  history: [{ role: "assistant", senderName: "大师兄", content: "读到原文里约好了下周去练功。", timestamp: 10 },
    { role: "assistant", type: "narration", content: "林澈拿起手机，看到一笔转账，不再漏掉包含数字的历史原文。", timestamp: 11 }] };
const relations = [{ a: "shared-a", b: "chat:b", aToB: "师弟", bToA: "师兄", detail: "双方辈分不同，不是亲兄弟。", source: "manual", evidence: [{ chatId: "g", quote: "明确关系的实际原文" }] },
  { a: "member:a", b: "npc:7", aToB: "师父", bToA: "弟子", detail: "旧编号通过当前成员来源修复。" },
  { a: "chat:a", b: "chat:hidden", aToB: "未选关系泄漏", bToA: "未知" },
  { a: "shared-a", b: "member:orphan", aToB: "上司", bToA: "下属", status: "pending", detail: "PENDING_RELATION_NOT_FACT" }];
const chats = [a, b, group, hidden], options = { selectedIds: ["a", "g", "npc_7", "g"], chats, npcs: [npc], relations,
  player: { key: "chat:b", name: "林澈", persona: b.settings.aiPersona, valid: true }, historyLimit: 1, identity, groupContext, formatTime: (v) => "虚拟" + v };
const original = JSON.stringify(options), result = core.build(options);
assert.equal(result.people.length, 4, "private/group/NPC references share their stable canonical identity");
assert.equal(result.people.filter((p) => p.name === "杨帆").length, 1);
assert.equal(result.people.find((p) => p.name === "杨帆").key, "shared-a");
assert.equal((result.text.match(/# 本名：杨帆（/g) || []).length, 1);
assert.ok(result.text.includes(profile), "the entire long character persona is preserved");
assert.match(result.text, /群内场景是在古风书院/);
assert.match(result.text, /本群额外设定：林澈正在养伤/);
assert.match(result.text, /只存在于群聊的成年人同窗/);
assert.match(result.text, /原聊天对象（\{\{user\}\}）：师父/);
assert.match(result.text, /原聊天对象人设：引用原聊天对象档案【U1】的完整文本/);
assert.match(result.text, /原聊天对象档案【U1】\n林珣/);
assert.match(result.text, /林澈是杨帆的师弟；杨帆是林澈的师兄/);
assert.match(result.text, /林珣是杨帆的师父；杨帆是林珣的弟子/);
assert.match(result.text, /明确关系的实际原文/);
assert.match(result.text, /本空间中充当用户的绑定角色：林澈/);
assert.match(result.text, /本群记忆：师父安排/);
assert.match(result.text, /个人记忆：已经约好/);
assert.match(result.text, /NPC的主人明确的记忆/);
assert.ok(result.text.includes(a.history[1].content), "selected recent messages are never reduced to 50 characters or discarded for 手机/转账");
assert.match(result.text, /看到一笔转账/);
assert.doesNotMatch(result.text, /OLDER_NOT_SELECTED|SECRET_HIDDEN|已被用户删除|UNSELECTED_PRIVATE_HISTORY|UNSELECTED_PERSONA_SECRET|UNSELECTED_HISTORY_SECRET|未选关系泄漏|PENDING_RELATION_NOT_FACT|过期群人设不能覆盖基础/);
assert.equal(JSON.stringify(options), original, "prompt construction never changes records or relations");
assert.match(result.text, /\[虚拟100\] 杨帆答应/);
assert.match(result.text, /\[虚拟101\] 杨帆答应/, "different dated memories remain distinct");
assert.equal(core.build({ ...options, selectedIds: ["b"], player: null }).people.length, 1);
assert.doesNotMatch(core.build({ ...options, selectedIds: ["b"], player: null }).text, /双方辈分不同|完整人物档案|师兄备注/);
const boundRelation = core.build({ ...options, selectedIds: ["a"] });
assert.match(boundRelation.text, /本空间中充当用户的绑定角色：林澈/);
assert.match(boundRelation.text, /林澈是杨帆的师弟；杨帆是林澈的师兄/, "the bound default user is a valid saved-relation endpoint");
assert.equal(boundRelation.people.length, 1, "binding does not silently select a second cast archive");
assert.doesNotMatch(boundRelation.text, /UNSELECTED_PRIVATE_HISTORY|个人记忆：已经约好|UNSELECTED_PERSONA_SECRET|未选关系泄漏/, "binding never imports unselected private chats/memories or outsider relations");
assert.doesNotMatch(core.build({ ...options, selectedIds: ["a"], player: { ...options.player, valid: false } }).text, /林澈是杨帆的师弟；杨帆是林澈的师兄/, "invalid bindings are not relationship endpoints");
assert.doesNotMatch(core.build({ ...options, historyLimit: 0 }).text, /NEW_FULL_TEXT|看到一笔转账/, "explicit zero suppresses chat history while retaining personas and saved memories");
const missing = core.build({ ...options, selectedIds: ["gone", "npc_404"], player: null });
assert.equal(missing.people.length, 0); assert.equal(missing.warnings.length, 2);
assert.match(missing.text, /缺失的档案不能凭空补写/);
const duplicate = { ...a, id: "same-person-new-chat" };
assert.equal(core.build({ ...options, chats: [...chats, duplicate], selectedIds: ["a", duplicate.id] }).people.length, 1, "same stable person key across private archives remains one person");
const distinct = { ...a, id: "independent", ephonePersonKey: "distinct-person", ephoneIndependentIdentity: true, name: "杨帆", settings: { aiPersona: "这是独立的同名角色，不是师兄。" } };
assert.equal(core.build({ ...options, chats: [...chats, distinct], selectedIds: ["a", distinct.id] }).people.length, 2, "a shared name alone must not merge independent identities");
const fallback = core.build({ selectedIds: ["g"], chats, npcs: [npc], identity, historyLimit: 1 });
assert.match(fallback.text, /完整人物档案/); assert.match(fallback.text, /本群额外设定/); assert.equal(fallback.people.length, 4);
const numericPrivate = { id: 7, name: "王老师", settings: { aiPersona: "王老师是独立的成年人角色，与林珣不是一个人。" } };
const sharedNumericId = core.build({ ...options, selectedIds: ["7", "g"], chats: [...chats, numericPrivate], relations: [{ a: "chat:7", b: "chat:b", aToB: "学生", bToA: "老师" }] });
assert.match(sharedNumericId.text, /林澈是王老师的学生；王老师是林澈的老师/);
assert.doesNotMatch(sharedNumericId.text, /林澈是林珣的学生/, "numeric NPC IDs must not overwrite a different private archive's key");

// Large groups often share the same full original-user persona. Reusing its
// exact text must not merge that per-character identity or drop the bindings.
const commonUser = "SHARED_ORIGINAL_USER_PERSONA_".repeat(120);
const manyRoles = Array.from({ length: 15 }, (_, index) => ({ id: "many-" + index, name: "角色" + index,
  settings: { aiPersona: "CANONICAL_ROLE_" + index + "：" + "独立而完整的人设。".repeat(25), myNickname: "各自原用户" + index, myPersona: commonUser }, history: [], longTermMemory: [] }));
const largeGroup = { id: "many-group", name: "大群", isGroup: true, settings: {}, members: manyRoles.map((role) => ({ id: role.id, originalName: role.name, persona: role.settings.aiPersona, ephonePersonaOverride: false })), history: [], longTermMemory: [] };
let resolvedMembers = 0;
const leanResolver = { memberProfile: (...args) => { resolvedMembers++; return groupContext.memberProfile(...args); },
  describeMessage: groupContext.describeMessage, buildContext: () => { throw new Error("unused full context must not be built"); } };
const manyOptions = { selectedIds: [largeGroup.id], chats: [...manyRoles, largeGroup], npcs: [], relations: [], identity, groupContext: leanResolver,
  player: { key: "chat:" + manyRoles[0].id, name: manyRoles[0].name, persona: manyRoles[0].settings.aiPersona }, historyLimit: 0 };
const manyBefore = JSON.stringify(manyOptions), many = core.build(manyOptions);
assert.equal(resolvedMembers, 15, "reuse only the shared canonical member resolver, not its unused history/memory builder");
assert.equal(many.people.length, 15, "sharing persona text must not merge characters or original user identities");
assert.equal(many.text.split(commonUser).length - 1, 1, "all 15 full original user personas are retained by one shared text definition");
assert.equal(many.text.split(manyRoles[0].settings.aiPersona).length - 1, 1, "the bound player's full persona is not repeated after its existing canonical cast archive");
assert.match(many.text, /本空间中充当用户的绑定角色：角色0/);
assert.match(many.text, /绑定角色档案：见上方本名“角色0”/);
for (const role of manyRoles) {
  assert.ok(many.text.includes(role.settings.aiPersona));
  assert.ok(many.text.includes("原聊天对象（{{user}}）：" + role.settings.myNickname + "\n原聊天对象人设：引用原聊天对象档案【U1】的完整文本"));
}
assert.equal(JSON.stringify(manyOptions), manyBefore, "deduplicating prompt text leaves source archives untouched");
const firstUser = "SAME_NICKNAME_FIRST_USER_FULL_PROFILE", secondUser = "SAME_NICKNAME_SECOND_USER_FULL_PROFILE";
const separateUsers = manyRoles.slice(0, 2).map((role, index) => ({ ...role, settings: { ...role.settings, myNickname: "同名原用户", myPersona: index ? secondUser : firstUser } }));
const separate = core.build({ selectedIds: separateUsers.map((role) => role.id), chats: separateUsers, identity, historyLimit: 0 });
assert.equal(separate.people.length, 2);
assert.equal(separate.text.split(firstUser).length - 1, 1);
assert.equal(separate.text.split(secondUser).length - 1, 1, "same nicknames with different full personas never share a definition");
assert.match(separate.text, /本名：角色0[\s\S]*原聊天对象人设：引用原聊天对象档案【U1】/);
assert.match(separate.text, /本名：角色1[\s\S]*原聊天对象人设：引用原聊天对象档案【U2】/);
const overlapsCast = core.build({ ...manyOptions, chats: manyOptions.chats.map((chat) => chat.id === manyRoles[1].id ? { ...chat, settings: { ...chat.settings, myPersona: manyRoles[0].settings.aiPersona } } : chat) });
assert.equal(overlapsCast.text.split(manyRoles[0].settings.aiPersona).length - 1, 1, "an original-user definition may reference identical canonical cast text without equating those identities");
const independentPlayer = core.build({ ...manyOptions, player: { key: "chat:another-person", name: manyRoles[0].name, persona: "DIFFERENT_BOUND_PERSONA" } });
assert.match(independentPlayer.text, /DIFFERENT_BOUND_PERSONA/, "the binding is not deduplicated by display name alone");
const priorChapters = [
  { content: "陈安关上店门，两人先前已经打过招呼。", summary: "众人整理书架。" },
  { content: "小陈把未读完的旧书留在桌上。", summary: "周宁决定明天再来。" },
  { content: "这是准备被删除的章节，林澈第一次走进店里。", summary: "" }
];
const priorPeople = [{ key: "npc:1", name: "陈安", aliases: ["小陈"] }, { key: "chat:2", name: "周宁" }, { key: "chat:3", name: "林澈" }, { key: "chat:4", name: "未登场人物" }];
const priorBefore = JSON.stringify([priorChapters, priorPeople]);
const continuity = core.continuity(priorChapters, priorPeople);
assert.deepEqual(continuity.mentions, [
  { key: "npc:1", name: "陈安", first: 1, last: 2 },
  { key: "chat:2", name: "周宁", first: 2, last: 2 },
  { key: "chat:3", name: "林澈", first: 3, last: 3 }
]);
const rolledBack = core.continuity(priorChapters.slice(0, -1), priorPeople);
assert.equal(rolledBack.mentions.some(person => person.name === "林澈"), false, "deleted/replaced chapters cannot establish appearances");
assert.match(rolledBack.text, /不自动证明人物同场、见过面或知道某件私事/, "a name reference must not fabricate a meeting or shared knowledge");
assert.equal(core.continuity([], priorPeople).mentions.length, 0);
assert.equal(core.continuity(priorChapters, [...priorPeople, priorPeople[0]]).mentions.length, 3, "canonical identities get one appearance entry");
assert.equal(JSON.stringify([priorChapters, priorPeople]), priorBefore, "local continuity lookup leaves chapter prose, editable summaries and persona archives unchanged");
assert.doesNotMatch(continuity.text, /首次文字线索在第\d+章|最近在第\d+章/, "lookup metadata must not seed chapter-number references into narration");
for (const rule of [/正文的旁白、心理和对话/, /同一章可能跨多天，多章也可能发生在同一天/, /无法确定具体间隔时/, /实际生成日期或电脑时间/, /人物确实在读书、上课/]) assert.match(continuity.text, rule);
const timeline = [
  { title: "第一章 那天晚上的约定", summary: "星期一晚上，他们约定三天后再见。", content: "较早完整正文", timestamp: 1000 },
  { title: "第二章 我等你", summary: "星期四清晨，她想起那天晚上的约定。", content: "最近完整正文", timestamp: 999999999 }
];
const timelineBefore = JSON.stringify(timeline), recap = core.recap(timeline);
assert.match(recap, /较早的已发生情节「那天晚上的约定」/);
assert.match(recap, /紧接本次续写之前的情节「我等你」/);
assert.match(recap, /星期一晚上/); assert.match(recap, /星期四清晨/);
assert.doesNotMatch(recap, /第[一二\d]+章|999999999|1000/);
assert.match(core.recap([{ ...timeline[0], summaryStale: true }, timeline[1]]), /较早完整正文/);
assert.doesNotMatch(core.recap([{ ...timeline[0], summaryStale: true }, timeline[1]]), /他们约定三天后再见/);
assert.match(core.recap([{ ...timeline[1], summaryStale: true }]), /摘要缺失或待更新，完整正文见下文/);
assert.equal(JSON.stringify(timeline), timelineBefore, "source titles, prose, summaries and real generation timestamps are never rewritten or converted into fictional days");
assert.equal(core.recap([]), "");
assert.match(core.recap([{ content: '不能因空白摘要丢失的旧正文', summary: '  \n ' }, timeline[1]]), /不能因空白摘要丢失的旧正文/);
assert.doesNotMatch(core.recap([{ content: '上一章的整段原文', summary: '上一章的整段原文' }]), /上一章的整段原文/);
const repeatedRecap = core.recap([timeline[0], { ...timeline[1], summary: timeline[0].summary }]);
assert.equal(repeatedRecap.split(timeline[0].summary).length - 1, 1, "duplicate notes do not make an old event look newly happened twice");
assert.match(repeatedRecap, /紧接本次续写之前的情节「我等你」：\n本条记录与前面完全相同/);
assert.equal(core.notebookContext(undefined).text, "", "books with no notes add nothing to the generation context");
const notebook = [
  { id: "h", kind: "hold", text: "暂缓书店转让线索" },
  { id: "n", kind: "next", text: "林澈向邻居归还旧书" },
  ...Array.from({ length: 20 }, (_, i) => ({ id: String(i), kind: "done", text: "已写过的场景".repeat(25) + i }))
];
const originalNotes = JSON.stringify(notebook);
const notebookOutput = core.notebookContext(notebook);
assert.match(notebookOutput.text, /暂缓：暂缓书店转让线索/);
assert.match(notebookOutput.text, /下次想看：林澈向邻居归还旧书/);
assert.ok(notebookOutput.included.size < notebook.length && notebookOutput.included.has("h") && notebookOutput.included.has("n"));
assert.equal(JSON.stringify(notebook), originalNotes);
const avoidNote = { id: "avoid-one", kind: "avoid", text: "每次都以家庭聚餐和解", startIndex: 6 };
const syntaxNote = { id: "syntax-one", kind: "syntax", text: "他的第一反应是" };
for (const target of [0, 5, 6, 7, 8, 9, 999]) {
  const result = core.notebookContext([avoidNote, syntaxNote, ...notebook], [], target);
  for (const note of [avoidNote, syntaxNote]) {
    assert.ok(result.text.includes(note.text));
    assert.ok(result.included.has(note.id));
  }
}
for (const [original, variant] of [
  ["她正要说出真相，电话响了。", "他准备坦白，忽然有人敲门。"],
  ["两人吵架了，他下厨做了面。", "每次冷战都靠聚餐和好。"],
  ["他们争执不下，她突然晕倒。", "闹矛盾时总有人生病。"],
  ["道歉就送礼。", "又惹恼了她，只好发红包。"]
]) {
  assert.ok(core.plotPattern(original));
  assert.equal(core.plotPattern(original), core.plotPattern(variant));
}
assert.equal(core.plotPattern("她正要去买菜，电话响了。"), "");
assert.equal(core.plotPattern("有人敲门，他准备坦白。"), "");
assert.equal(core.preferenceContext([{ kind: "open", text: "本书的秘密" }]), "");
const prefs = require("./novel-preferences.js");
const sample = prefs.neutralize("阿宁问陈安，安安回头望向阿宁(小)。", [
  { name: "阿宁", aliases: ["阿宁(小)"] }, { name: "陈安", aliases: ["安安"] }
]);
assert.equal(sample, "人物甲问人物乙，人物乙回头望向人物甲。");
const general = core.preferenceContext([
  { kind: "avoid", text: "原书带姓名的选文", sample, origins: [{ source: { quote: "原始出处" } }] },
  { kind: "syntax", text: "一紧张就开始数窗户。" }, { kind: "syntax", text: "一紧张就开始数窗户｡" }
]);
assert.ok(general.includes(sample));
assert.doesNotMatch(general, /原书|原始出处/);
assert.equal(general.split("一紧张就开始数窗户").length, 2);
assert.match(general, /关键行为与因果作用相同/);
console.log("PASS: canonical personas, relations, selected full memory/history, immutable archives, shared-persona deduplication and chapter/alias continuity lookup with deletion and rewrite boundaries");

const life = [
  { content: "安安把伞交给妹妹。", summary: "傍晚到了。\n【近况｜陈安｜修伞】只修好了一根伞骨。\n【相处｜陈安、阿宁｜借伞】妹妹会先问他的意见。\n【未答｜阿宁、陈安｜缺席】妹妹问他昨天为什么缺席，他没有答。\n【近况｜店长｜面试】收到二面通知。" },
  { content: "他们回到门口。", summary: "已到家。\n【近况｜陈安｜修伞】伞修好交还了。\n【未答｜阿宁、陈安｜缺席】已结" }
];
const cast = [{ name: "陈安", aliases: ["安安"] }];
const activeThreads = core.characterThreads(life, cast, "跟着安安", "阿宁也到了。");
assert.match(activeThreads, /伞修好交还了/);
assert.match(activeThreads, /妹妹会先问/);
assert.doesNotMatch(activeThreads, /缺席|店长|只修好/);
assert.doesNotMatch(core.characterThreads(life, cast, "安安", ""), /妹妹会先问/);
assert.match(core.characterThreads(life.slice(0, 1), cast, "安安和阿宁", ""), /没有答/);
assert.match(core.characterThreads([life[0], { ...life[1], summaryStale: true }], cast, "安安", ""), /只修好了/);
assert.doesNotMatch(core.recap(life), /二面通知|【近况/);
assert.match(core.recap(life), /傍晚到了/);

const encounter = { summary: [
  "两人从车站的两个出口离开。",
  "【惦记｜陈安、阿宁｜复查】阿宁提过周四复查，结束后再问她。",
  "【惦记｜阿宁、陈安｜复查】陈安说下周要去取自己的报告。",
  "【亲历｜陈安｜车站】在南门等到熄灯，以为她先走了。",
  "【亲历｜阿宁｜车站】只在北门看见末班车，没有见到他。"
].join("\n") };
const later = { summary: "她给陈安发来消息。\n【惦记｜陈安、阿宁｜复查】已结\n【亲历｜陈安｜车站】读到消息，才知道她那晚在北门。" };
const his = core.characterThreads([encounter], cast, "安安回家", "");
assert.match(his, /周四复查/);
assert.match(his, /在南门等到熄灯/);
assert.doesNotMatch(his, /只在北门看见末班车/);
const both = core.characterThreads([encounter, later], cast, "陈安和阿宁", "");
assert.doesNotMatch(both, /周四复查|以为她先走了/);
assert.match(both, /自己的报告/);
assert.match(both, /才知道她那晚在北门/);
assert.match(both, /只在北门看见末班车/);
assert.equal(core.characterThreads([encounter], cast, "店长关门", ""), "");
assert.match(core.recap([encounter]), /两个出口/);
assert.doesNotMatch(core.recap([encounter]), /以为她先走了/);
