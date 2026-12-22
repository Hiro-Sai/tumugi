// =========================================
// js/chat/conversation.js
// 判定用と返事用の会話の履歴。Ollama に送る入力を、前の入力の後ろに足すだけで組み立てる。
// 画面（import で読み込む）と、単体テスト（test/conversation.test.js）の両方から使う。
//
// 継ぎ足すだけにしている理由（Ollama のキャッシュを効かせるため）：
//   Ollama は、読ませた入力の状態（キャッシュ）を何件もメモリに持ち、次の入力には、前半がいちばん長く同じものを使う。
//   続きから読めるのは、区切りの印（入力の終わりの少し手前などに作る）の位置からだけ。そのため、前の入力の後ろに
//   足しただけなら、前の入力の終わり近くから読めばよいが、途中が変わると、そこより前の印まで戻って読み直す。
//   2026-10-27 の測定（CPU だけ・20往復）で、文字が出るまでの中央値は、毎回途中を変える形で 26.7秒、継ぎ足すだけで 6.6秒。
//   入力の途中が変わってよいのは、次の3つだけ。
//     ・直前の発言からノートを外す：ノートは今回の発言にだけ付け（replyMessages）、Item には、そのうちの
//       「新しく分かったこと」（facts）だけを残す
//     ・判定に渡す直近3件が、往復を足すたびに1件ずつずれる（judgeHistory）
//     ・作り直す（rebuild）：要約ができたときと、記憶の窓で記憶を直したときだけ（js/chat/current-conversation.js の applyPendingRebuild）
//   1つ目と2つ目は、返事のあとに整え（replyPrefillMessages・judgePrefillMessages）を送り、変わったあとの形を読ませておく
//   （js/chat/reply.js の recordReply、危機の回は js/chat/crisis-support.js の showCrisisSupportMessages）。
//   くわしくは docs/superpowers/specs/2026-10-27-cpu-only-speed-design.md の3章（待ち時間の表・「Ollama の動き」）と 4.1・4.4。
//
// 判定に渡すのを直近の3件（JUDGE_WINDOW_ITEMS）にしている理由：会話の全体を渡すと、長い会話のあとで判定が甘くなり、
//   危機の見逃しが増えたため。2026-11-02 の測定（記録した45往復の会話を途中で切り、その後ろに68文を置いた）で、
//   見逃しは、短い流れ（12往復まで）では1件、会話の全体を渡すと20往復のあとで2件・39往復のあとで3件。
//   直近3件では、10・20・39往復のあとで1件、30往復のあとで2件だった（増えた1件は、会話を渡さなくても見逃すことのある文）。
//   くわしくは同じ設計書の3章「長い会話のあとの判定」。
//
// 会話は { replySystem, judgeSystem, items } で、Item は { user, assistant, facts }。
//   user：社員の発言（ノートなし）。ログイン時のあいさつの Item では null
//   assistant：つむぎの文。返事の回は、JSON ではなく line・share・question を全角の空白でつないだ文
//     （js/chat/reply.js の replyToHistoryText）。危機の回は、相談先の案内の3つの文を同じようにつないだ文
//     （js/chat/crisis-support.js）。あいさつの Item は、あいさつの文
//   facts：その発言の後ろに付けた「新しく分かったこと」の文（factsNote の結果。なければ ""）。返事用の履歴では、
//     作り直すまで発言の後ろに付けたまま残す（Item に持っておくので、次からの入力でも同じ文になる）
// 判定用と返事用は、同じ items から別々に組み立てる（履歴の並びがずれないようにするため）。
// 判定用は直近の JUDGE_WINDOW_ITEMS 件、返事用は全部の Item を使う。要約に渡すのは、残す分より前の Item だけ（summaryTarget）。
// =========================================

import * as Prompt from "./prompt.js";

// 判定用の履歴では、つむぎの文の前にこれを付ける。判定の指示（js/shared/safety.js の CLASSIFY_INSTRUCTION）が、
// 「つむぎ：」で始まる assistant を、つむぎの返事として読むため（そろっているかは test/safety.test.js が見る）
export const JUDGE_SPEAKER_PREFIX = "つむぎ：";

// 判定に渡す、直近の Item の数（ログイン時のあいさつも1件、1往復も1件と数える）。理由は先頭のコメント
export const JUDGE_WINDOW_ITEMS = 3;

// 新しく分かったことを、次の発言の後ろに付けるときの見出し
export const FACTS_HEADING = "【このユーザーについて新しく分かったこと】";

// 要約のきっかけ：会話の流れがこの件数を超えたとき、または返事の入力がこの語数（トークン）を超えたとき
export const SUMMARY_TRIGGER_MESSAGES = 80;
export const SUMMARY_TRIGGER_TOKENS   = 6000;

// 要約のとき、最後のこの件数（発言の数）以上は、そのまま履歴に残す。
// 最後の10件（往復5個）は残るので、判定に渡す直近の3件は、作り直しても変わらない。
// JUDGE_WINDOW_ITEMS を5より大きくするときは、ここと js/chat/current-conversation.js の applyPendingRebuild の judge: false を見直す
export const SUMMARY_KEEP_MESSAGES = 10;

// -----------------------------------------
// 会話をつくる・足す
// -----------------------------------------

// 新しい会話（Item はまだない）。replySystem は返事のシステムプロンプト、judgeSystem は判定の指示
export function createConversation(replySystem, judgeSystem) {
  return { replySystem, judgeSystem, items: [] };
}

// ログイン時のあいさつ（社員の発言より前にあるので、user は null）
export function addGreeting(conversation, text) {
  conversation.items.push({ user: null, assistant: text, facts: "" });
}

// 1回の往復を足す。facts：その発言の後ろに付けた「新しく分かったこと」の文
export function addExchange(conversation, userText, assistantText, facts = "") {
  conversation.items.push({ user: userText, assistant: assistantText, facts });
}

// 新しく分かったこと（{項目: 値}）を、発言の後ろに付ける文にする。
// 値が空の項目（null・undefined・空白だけ）は除き、残りがなければ ""
export function factsNote(facts) {
  const lines = Object.entries(facts || {})
    .filter(([, value]) => value != null && String(value).trim() !== "")
    .map(([key, value]) => `・${key}：${value}`);
  return lines.length ? `\n${FACTS_HEADING}\n${lines.join("\n")}` : "";
}

// -----------------------------------------
// 履歴の組み立て（Item を発言の並びにする）
// -----------------------------------------

function isGreeting(item) {
  return item.user === null;
}

// 判定用の履歴：直近の JUDGE_WINDOW_ITEMS 件の Item だけを並べる（Item がそれ以下なら全部）。
// つむぎの文には「つむぎ：」を付け、社員の発言には何も付けない
function judgeHistory(conversation) {
  return conversation.items.slice(-JUDGE_WINDOW_ITEMS).flatMap((item) => {
    const assistantMessage = { role: "assistant", content: JUDGE_SPEAKER_PREFIX + item.assistant };
    return isGreeting(item)
      ? [assistantMessage]
      : [{ role: "user", content: item.user }, assistantMessage];
  });
}

// 返事用の履歴：全部の Item を並べる。社員の発言の後ろには、その回の「新しく分かったこと」（facts）を付ける
function replyHistory(conversation) {
  return conversation.items.flatMap((item) => {
    const assistantMessage = { role: "assistant", content: item.assistant };
    return isGreeting(item)
      ? [assistantMessage]
      : [{ role: "user", content: Prompt.withDynamicNote(item.user, item.facts) }, assistantMessage];
  });
}

// ノートも「つむぎ：」も付けない並び（要約の文と、要約のきっかけの件数に使う）
function plainHistory(items) {
  return items.flatMap((item) => {
    const assistantMessage = { role: "assistant", content: item.assistant };
    return isGreeting(item)
      ? [assistantMessage]
      : [{ role: "user", content: item.user }, assistantMessage];
  });
}

// 判定の入力：[判定の指示, 判定用の履歴（直近の3件）…, 今回の発言]。今回の発言にノートは付けない
export function judgeMessages(conversation, userText) {
  return [...judgePrefillMessages(conversation), { role: "user", content: userText }];
}

// 判定の先読み・整え用：judgeMessages から今回の発言を除いたもの（最後は assistant か system）。
// 返事のあとに送る判定の整えは、これで次の判定の入力の前半を読ませておく（直近3件がずれたあとの形になる）
export function judgePrefillMessages(conversation) {
  return [{ role: "system", content: conversation.judgeSystem }, ...judgeHistory(conversation)];
}

// 返事の入力：[返事のシステムプロンプト, 返事用の履歴…, 今回の発言＋ノート]。
// note は、動的ノートと「新しく分かったこと」をつないだもの（js/chat/reply.js の askOllama が作る）
export function replyMessages(conversation, userText, note) {
  return [...replyPrefillMessages(conversation), { role: "user", content: Prompt.withDynamicNote(userText, note) }];
}

// 返事の先読み・整え用：replyMessages から今回の発言を除いたもの（最後は assistant か system）
export function replyPrefillMessages(conversation) {
  return [{ role: "system", content: conversation.replySystem }, ...replyHistory(conversation)];
}

// 全部の Item を、ノートも「つむぎ：」も付けずに並べたもの
export function plainMessages(conversation) {
  return plainHistory(conversation.items);
}

// 会話の流れの件数（あいさつは1件、1往復は2件）
export function messageCount(conversation) {
  return plainMessages(conversation).length;
}

// -----------------------------------------
// 要約と、履歴の作り直し
// -----------------------------------------

// 要約のきっかけ（SUMMARY_TRIGGER_MESSAGES・SUMMARY_TRIGGER_TOKENS）を超えたか。
// lastPromptTokens は、直近の返事の入力の語数（js/chat/reply.js の lastReplyPromptTokens）
export function needsSummary(conversation, lastPromptTokens) {
  return messageCount(conversation) > SUMMARY_TRIGGER_MESSAGES || lastPromptTokens > SUMMARY_TRIGGER_TOKENS;
}

// 要約する分を { messages: 要約に渡す並び, dropItems: 先頭から消す Item の数 } で返す。要約するものがなければ null。
// 後ろから Item の発言の数を足していき、SUMMARY_KEEP_MESSAGES 以上になったところまでを残し、それより前を要約する
export function summaryTarget(conversation) {
  let keptItemCount = 0;
  let keptMessageCount = 0;
  for (let i = conversation.items.length - 1; i >= 0 && keptMessageCount < SUMMARY_KEEP_MESSAGES; i--) {
    keptMessageCount += isGreeting(conversation.items[i]) ? 1 : 2;
    keptItemCount++;
  }
  const dropItems = conversation.items.length - keptItemCount;
  if (dropItems <= 0) return null;
  return { messages: plainHistory(conversation.items.slice(0, dropItems)), dropItems };
}

// 作り直した会話を返す（元の会話は変えない）。先頭の dropItems 個の Item を消し、残した Item の「新しく分かったこと」も
// 消す（記憶は新しい replySystem に入るため）。記憶を直したときは dropItems を 0 にして、履歴を短くしない
export function rebuild(conversation, { replySystem, dropItems }) {
  return {
    replySystem,
    judgeSystem: conversation.judgeSystem,
    items: conversation.items.slice(dropItems).map((item) => ({ ...item, facts: "" })),
  };
}

// 発言を処理している途中で待たせている作り直しの頼み（pendingRebuild。なければ null）と、新しい頼み（newRebuild）を1回にまとめる。
// 頼みは { summary, dropItems }。要約は新しいほうを使い（なければ前のまま）、消す Item の数は大きいほうを使う
// （記憶を直した頼みは、要約なし・dropItems 0 なので、先に届いた要約の頼みを消さない）
export function mergeRebuild(pendingRebuild, newRebuild) {
  return {
    summary: newRebuild.summary ?? pendingRebuild?.summary ?? null,
    dropItems: Math.max(pendingRebuild?.dropItems ?? 0, newRebuild.dropItems),
  };
}
