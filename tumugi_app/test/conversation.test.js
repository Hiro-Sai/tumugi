// =========================================
// test/conversation.test.js
// js/chat/conversation.js の単体テスト（実行：npm test）
//   - 判定用と返事用の入力の組み立て、要約のきっかけ、履歴の作り直しを確かめる
//   - 入力は、Ollama のキャッシュを効かせるため、前の入力の後ろに足して組み立てる（理由は js/chat/conversation.js の先頭）
//   - Item は会話の1件（ログイン時のあいさつ、または1往復）。テストでは、社員の発言を u1, u2, …、
//     つむぎの返事を a1, a2, … と書き、"R" は返事のシステムプロンプト、"J" は判定の指示の代わり
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const { withDynamicNote } = require("../js/chat/prompt");
const {
  JUDGE_SPEAKER_PREFIX, JUDGE_WINDOW_ITEMS, FACTS_HEADING,
  SUMMARY_TRIGGER_MESSAGES, SUMMARY_TRIGGER_TOKENS, SUMMARY_KEEP_MESSAGES,
  createConversation, addGreeting, addExchange, factsNote,
  judgeMessages, judgePrefillMessages, replyMessages, replyPrefillMessages, plainMessages,
  messageCount, needsSummary, summaryTarget, rebuild, mergeRebuild,
} = require("../js/chat/conversation");

const FIRST_NOTE  = "\n【言い方の重複回避】\n直近のlineの終わり方は「…んだね」だった。";
const SECOND_NOTE = "\n【感情の流れ】\n最近は落ち込みが続いている。";

// あいさつ（greeting が true のとき）に続けて、往復を exchanges 個足した会話を返す。
// facts は、どの往復にも付ける「新しく分かったこと」の文
function makeConversation({ greeting, exchanges, facts = "" }) {
  const conversation = createConversation("R", "J");
  if (greeting) addGreeting(conversation, "おかえり〜");
  for (let i = 1; i <= exchanges; i++) addExchange(conversation, `u${i}`, `a${i}`, facts);
  return conversation;
}

// -----------------------------------------
// judgeMessages
// -----------------------------------------
test("judgeMessages: 判定の入力は、前の回の判定の入力に足しただけ", () => {
  const conversation = createConversation("R", "J");
  addGreeting(conversation, "おかえり〜");

  const previousInput = judgeMessages(conversation, "u1");
  addExchange(conversation, "u1", "a1");
  const nextInput = judgeMessages(conversation, "u2");

  assert.deepEqual(nextInput.slice(0, previousInput.length), previousInput);
  assert.equal(nextInput.length, previousInput.length + 2);
  assert.deepEqual(nextInput.slice(previousInput.length), [
    { role: "assistant", content: "つむぎ：a1" },
    { role: "user", content: "u2" },
  ]);
});

// -----------------------------------------
// replyMessages
// -----------------------------------------
test("replyMessages: 返事の入力は、整えの入力に足しただけで、ノートは今回の発言にだけ付く", () => {
  const conversation = createConversation("R", "J");
  addGreeting(conversation, "おかえり〜");
  const facts = factsNote({ 名前: "さくら" });

  const firstInput = replyMessages(conversation, "u1", FIRST_NOTE);
  assert.deepEqual(firstInput, [
    { role: "system", content: "R" },
    { role: "assistant", content: "おかえり〜" },
    { role: "user", content: withDynamicNote("u1", FIRST_NOTE) },
  ]);

  addExchange(conversation, "u1", "a1", facts);
  const prefillInput = replyPrefillMessages(conversation);
  const secondInput  = replyMessages(conversation, "u2", SECOND_NOTE);

  assert.deepEqual(secondInput.slice(0, prefillInput.length), prefillInput);
  assert.deepEqual(secondInput.at(-1), { role: "user", content: withDynamicNote("u2", SECOND_NOTE) });
  // 履歴の中の u1 には、新しく分かったことだけが残り、前の回のノートは残らない
  assert.equal(secondInput[2].content, withDynamicNote("u1", facts));
  assert.ok(!secondInput[2].content.includes(FIRST_NOTE), "前の回のノートが履歴に残っている");
});

// -----------------------------------------
// 判定用の履歴の中身
// -----------------------------------------
test("judgePrefillMessages: assistant には「つむぎ：」が付き、user はノートなしの発言", () => {
  const conversation = createConversation("R", "J");
  addGreeting(conversation, "おかえり〜");
  addExchange(conversation, "u1", "a1", factsNote({ 名前: "さくら" }));

  assert.equal(JUDGE_SPEAKER_PREFIX, "つむぎ：");
  assert.deepEqual(judgePrefillMessages(conversation), [
    { role: "system", content: "J" },
    { role: "assistant", content: "つむぎ：おかえり〜" },
    { role: "user", content: "u1" },
    { role: "assistant", content: "つむぎ：a1" },
  ]);
});

test("judgePrefillMessages: 判定に渡すのは直近の3件だけ（あいさつも1件と数える）", () => {
  assert.equal(JUDGE_WINDOW_ITEMS, 3);

  const conversation = makeConversation({ greeting: true, exchanges: 2 });
  assert.deepEqual(judgePrefillMessages(conversation), [
    { role: "system", content: "J" },
    { role: "assistant", content: "つむぎ：おかえり〜" },
    { role: "user", content: "u1" },
    { role: "assistant", content: "つむぎ：a1" },
    { role: "user", content: "u2" },
    { role: "assistant", content: "つむぎ：a2" },
  ]);

  addExchange(conversation, "u3", "a3");
  addExchange(conversation, "u4", "a4");
  assert.deepEqual(judgePrefillMessages(conversation), [
    { role: "system", content: "J" },
    { role: "user", content: "u2" },
    { role: "assistant", content: "つむぎ：a2" },
    { role: "user", content: "u3" },
    { role: "assistant", content: "つむぎ：a3" },
    { role: "user", content: "u4" },
    { role: "assistant", content: "つむぎ：a4" },
  ]);
  assert.deepEqual(judgeMessages(conversation, "u5"), [...judgePrefillMessages(conversation), { role: "user", content: "u5" }]);

  // 返事の履歴は、全部の Item を使ったまま
  assert.equal(replyPrefillMessages(conversation).filter((message) => message.role === "user").length, 4);
});

// -----------------------------------------
// あいさつなし
// -----------------------------------------
test("あいさつがなくても始められる（チャット画面を読み込み直したとき）", () => {
  const conversation = createConversation("R", "J");

  assert.deepEqual(judgeMessages(conversation, "x"), [
    { role: "system", content: "J" },
    { role: "user", content: "x" },
  ]);
  assert.deepEqual(replyPrefillMessages(conversation), [{ role: "system", content: "R" }]);
});

// -----------------------------------------
// 危機の回
// -----------------------------------------
test("危機の回の案内も、判定用と返事用の両方の履歴に入る", () => {
  const conversation = createConversation("R", "J");
  addExchange(conversation, "消えたい", "案内1　案内2");

  assert.deepEqual(judgePrefillMessages(conversation), [
    { role: "system", content: "J" },
    { role: "user", content: "消えたい" },
    { role: "assistant", content: "つむぎ：案内1　案内2" },
  ]);
  assert.deepEqual(replyPrefillMessages(conversation), [
    { role: "system", content: "R" },
    { role: "user", content: "消えたい" },
    { role: "assistant", content: "案内1　案内2" },
  ]);
});

// -----------------------------------------
// factsNote
// -----------------------------------------
test("factsNote: 見出しと「・項目：値」の並び。値が空の項目は除き、残りがなければ空の文字列", () => {
  assert.equal(
    factsNote({ 名前: "さくら", 趣味: "" }),
    "\n【このユーザーについて新しく分かったこと】\n・名前：さくら"
  );
  assert.equal(
    factsNote({ 名前: "さくら", 趣味: "ギター" }),
    "\n【このユーザーについて新しく分かったこと】\n・名前：さくら\n・趣味：ギター"
  );
  assert.equal(factsNote({}), "");
  assert.equal(factsNote({ 趣味: "" }), "");
  assert.equal(FACTS_HEADING, "【このユーザーについて新しく分かったこと】");
});

// -----------------------------------------
// needsSummary
// -----------------------------------------
test("needsSummary: 要約のきっかけは、80件を超えたときか、6000語を超えたとき", () => {
  assert.equal(SUMMARY_TRIGGER_MESSAGES, 80);
  assert.equal(SUMMARY_TRIGGER_TOKENS, 6000);

  // あいさつは1件、往復は2件。偶数の件数は、あいさつなしで作る
  const conversationOf79 = makeConversation({ greeting: true,  exchanges: 39 });
  const conversationOf80 = makeConversation({ greeting: false, exchanges: 40 });
  const conversationOf81 = makeConversation({ greeting: true,  exchanges: 40 });
  assert.equal(messageCount(conversationOf79), 79);
  assert.equal(messageCount(conversationOf80), 80);
  assert.equal(messageCount(conversationOf81), 81);
  assert.equal(needsSummary(conversationOf79, 0), false);
  assert.equal(needsSummary(conversationOf80, 0), false);
  assert.equal(needsSummary(conversationOf81, 0), true);

  // 語数だけで決まるよう、件数は80件以下にしておく
  const shortConversation = makeConversation({ greeting: true, exchanges: 2 });
  assert.equal(needsSummary(shortConversation, 6000), false);
  assert.equal(needsSummary(shortConversation, 6001), true);
});

// -----------------------------------------
// summaryTarget
// -----------------------------------------
test("summaryTarget: 要約するのは、最後の10件より前", () => {
  assert.equal(SUMMARY_KEEP_MESSAGES, 10);

  // あいさつ1件＋往復41個＝83件。後ろから往復5個（10件）を残し、その前の37個（あいさつ＋往復36個）を要約する
  const conversation = makeConversation({ greeting: true, exchanges: 41 });
  assert.equal(messageCount(conversation), 83);
  const target = summaryTarget(conversation);
  assert.equal(target.dropItems, 37);
  assert.equal(target.messages.length, 73);
  assert.deepEqual(target.messages[0], { role: "assistant", content: "おかえり〜" });
  assert.deepEqual(target.messages.at(-1), { role: "assistant", content: "a36" });

  // 往復5個以下（あいさつなし）なら、要約するものがない
  assert.equal(summaryTarget(makeConversation({ greeting: false, exchanges: 5 })), null);
  assert.equal(summaryTarget(makeConversation({ greeting: false, exchanges: 3 })), null);
  assert.equal(summaryTarget(createConversation("R", "J")), null);
});

// -----------------------------------------
// rebuild
// -----------------------------------------
test("rebuild: 要約した分を消し、あとから足した分は残し、新しく分かったことを消す", () => {
  const facts = factsNote({ 名前: "さくら" });
  const conversation = makeConversation({ greeting: true, exchanges: 41, facts });

  // 要約を頼んだあとに、往復が2個足された
  const { dropItems } = summaryTarget(conversation);
  addExchange(conversation, "u42", "a42", facts);
  addExchange(conversation, "u43", "a43", facts);
  const originalCopy = JSON.parse(JSON.stringify(conversation));

  const rebuilt = rebuild(conversation, { replySystem: "R2", dropItems });

  assert.equal(rebuilt.items.length, 7);
  assert.deepEqual(rebuilt.items.map((item) => item.user), ["u37", "u38", "u39", "u40", "u41", "u42", "u43"]);
  assert.equal(rebuilt.replySystem, "R2");
  assert.equal(rebuilt.judgeSystem, "J");

  const replyUserMessages = replyPrefillMessages(rebuilt).filter((message) => message.role === "user");
  assert.equal(replyUserMessages.length, 7);
  assert.ok(replyUserMessages.every((message) => !message.content.includes(FACTS_HEADING)), "新しく分かったことが残っている");

  // 元の会話は変わらない
  assert.deepEqual(conversation, originalCopy);
  assert.ok(
    replyPrefillMessages(conversation).some((message) => message.role === "user" && message.content.includes(FACTS_HEADING)),
    "元の会話から、新しく分かったことが消えている"
  );
});

test("rebuild: 記憶を直したときの作り直し（dropItems 0）は、履歴を短くしない", () => {
  const facts = factsNote({ 名前: "さくら" });
  const conversation = makeConversation({ greeting: true, exchanges: 3, facts });

  const rebuilt = rebuild(conversation, { replySystem: "R3", dropItems: 0 });

  assert.equal(rebuilt.items.length, conversation.items.length);
  assert.deepEqual(
    rebuilt.items.map(({ user, assistant }) => ({ user, assistant })),
    conversation.items.map(({ user, assistant }) => ({ user, assistant }))
  );
  assert.ok(rebuilt.items.every((item) => item.facts === ""), "新しく分かったことが残っている");
  assert.equal(rebuilt.replySystem, "R3");
  assert.equal(rebuilt.judgeSystem, "J");
  assert.equal(conversation.replySystem, "R");
  assert.ok(conversation.items.some((item) => item.facts !== ""), "元の会話から、新しく分かったことが消えている");
});

test("rebuild: 判定に渡す直近3件は、作り直しても変わらない", () => {
  const conversation = makeConversation({ greeting: true, exchanges: 41 });
  const { dropItems } = summaryTarget(conversation);
  addExchange(conversation, "u42", "a42");

  const rebuilt = rebuild(conversation, { replySystem: "R2", dropItems });
  assert.deepEqual(judgePrefillMessages(rebuilt), judgePrefillMessages(conversation));
  assert.deepEqual(judgePrefillMessages(rebuild(conversation, { replySystem: "R3", dropItems: 0 })), judgePrefillMessages(conversation));

  // 往復を足さずに作り直しても、判定に渡す3件は変わらない（実際の流れ）
  const conversationAsIs = makeConversation({ greeting: true, exchanges: 41 });
  assert.deepEqual(
    judgePrefillMessages(rebuild(conversationAsIs, { replySystem: "R2", dropItems: summaryTarget(conversationAsIs).dropItems })),
    judgePrefillMessages(conversationAsIs)
  );
  // js/chat/current-conversation.js の applyPendingRebuild は、判定に渡す直近3件が作り直しで変わらないので、
  // 判定は先読みしない（judge: false）。そのため、要約で残す発言の数は、判定に渡す Item の数の2倍以上にする
  assert.ok(SUMMARY_KEEP_MESSAGES >= JUDGE_WINDOW_ITEMS * 2);
});

// -----------------------------------------
// mergeRebuild
// -----------------------------------------
test("mergeRebuild: 作り直しの頼みは1回にまとめる", () => {
  assert.deepEqual(
    mergeRebuild(null, { summary: "S", dropItems: 3 }),
    { summary: "S", dropItems: 3 }
  );
  // 記憶を直した頼み（要約なし・dropItems 0）が、先に届いた要約の頼みを消さない
  assert.deepEqual(
    mergeRebuild({ summary: "S", dropItems: 3 }, { summary: null, dropItems: 0 }),
    { summary: "S", dropItems: 3 }
  );
  assert.deepEqual(
    mergeRebuild({ summary: null, dropItems: 0 }, { summary: "T", dropItems: 5 }),
    { summary: "T", dropItems: 5 }
  );
});

// -----------------------------------------
// plainMessages
// -----------------------------------------
test("plainMessages: 要約の文に使う並びには、ノートも「つむぎ：」も入らない", () => {
  const conversation = createConversation("R", "J");
  addGreeting(conversation, "おかえり〜");
  addExchange(conversation, "u1", "a1", factsNote({ 名前: "さくら" }));

  assert.deepEqual(plainMessages(conversation), [
    { role: "assistant", content: "おかえり〜" },
    { role: "user", content: "u1" },
    { role: "assistant", content: "a1" },
  ]);
  assert.equal(messageCount(conversation), 3);
});
