// =========================================
// js/chat/current-conversation.js
// 今の会話（判定用と返事用の履歴）を持ち、要約と、履歴の作り直しをする。
//   - 判定用と返事用の履歴は、1つの会話（conversation）にまとめて持つ。Ollama に送る入力は、
//     前の回の入力の後ろに足すだけで組み立てる（理由は js/chat/conversation.js）
//   - 判定に渡すのは直近の3件だけで、返事のあとに判定の整えを送る（js/chat/reply.js の askOllama・js/chat/crisis-support.js）
//   - 会話は、最初に必要になったときに作る（ensureConversation）
// =========================================
import * as Conversation from "./conversation.js";
import * as Memory from "./memory.js";
import * as Ollama from "../shared/ollama.js";
import * as Prefill from "./prefill.js";
import * as Prompt from "./prompt.js";
import * as Safety from "../shared/safety.js";

let conversation = null;
// 要約の文。返事のシステムプロンプトに入る（summaryToText）。履歴を作り直すときに入れ替わる
let conversationSummary = "";
// 待たせている履歴の作り直しの頼み（{ summary, dropItems }）。なければ null。
// 要約と記憶の変更が重なったら、1回にまとめる（js/chat/conversation.js の mergeRebuild）
let pendingRebuild = null;
const state = {
  // 社員の発言を処理している途中か（js/chat/turn.js の handleUserInput の始まりから終わりまで。声を読んでいるあいだも含む）。
  // 履歴の作り直しは、この回の分を履歴に足し終えてから行うので、途中は待たせる（requestRebuild）
  isTurnInProgress: false,
  // 要約を Ollama に頼んで、返事を待っているあいだか（要約が重ならないようにする）
  isSummarizing: false,
};

export function beginTurn() {
  state.isTurnInProgress = true;
}

// 回を終え、待たせていた履歴の作り直しを行う（js/chat/turn.js の handleUserInput の finally）
export function endTurn() {
  state.isTurnInProgress = false;
  applyPendingRebuild();
}

export function isTurnInProgress() {
  return state.isTurnInProgress;
}

// -----------------------------------------
// 会話の持ち方
// 会話（js/chat/conversation.js）は、最初に必要になったときに作る。システムプロンプトに今の記憶を入れるので、
// 記憶を読み込んだあと（「はじめに」の窓で入れた名前も含む）になる
// -----------------------------------------

// 今の会話を返す。まだなければ、今の記憶を入れて作る
export function ensureConversation() {
  if (!conversation) {
    conversation = Conversation.createConversation(buildSystemPrompt(), Safety.CLASSIFY_INSTRUCTION);
  }
  return conversation;
}

// 今の履歴を、判定、返事の順に読ませる（先読み）。ログインのあとに使う（js/chat/welcome.js の greetOnLogin）。
// 履歴を作り直したあとは、judge を偽にして、返事だけを読ませる（判定に渡す直近3件は変わらないため。applyPendingRebuild）。
// 送る内容は、呼んだ時点の履歴で決める
export async function prefetchConversation({ judge = true } = {}) {
  try {
    ensureConversation();
    const judgeMessages = judge ? Conversation.judgePrefillMessages(conversation) : null;
    const replyMessages = Conversation.replyPrefillMessages(conversation);

    if (judgeMessages) await Prefill.sendPrefill(judgeMessages, "先読み（判定）");
    await Prefill.sendPrefill(replyMessages, "先読み（返事）");
  } catch (err) {
    console.warn("[Prefill] 失敗:", err?.message ?? err);
  }
}

// -----------------------------------------
// 返事のシステムプロンプト
// 変わらないキャラクターの指示を先頭に、ときどき変わる記憶と要約を末尾に置く（理由は js/chat/prompt.js）。
// 毎回変わる動的ノート（js/chat/prompt.js の buildDynamicNote）は、ここではなく、js/chat/reply.js の askOllama が今回の発言の後ろに付ける。
// 安全の判定（危機・ハラスメント）は、返事とは別に、js/chat/judge.js の classifySafety が行う。
// 作るのは、会話を作るとき（ensureConversation）と、履歴を作り直すとき（applyPendingRebuild）だけ。
// 会話の途中で記憶が増えても、システムプロンプトは変えない（作り直すときに、そのときの記憶と要約を入れ直す）
// -----------------------------------------

function buildSystemPrompt() {
  return Prompt.buildReplySystemPrompt(
    Prompt.DEFAULT_PROMPT_TEMPLATE,
    Memory.memoryToText(Memory.loadMemory()),
    summaryToText()
  );
}

// 要約を、システムプロンプトに入れる文にする。要約がないときは ""
function summaryToText() {
  if (!conversationSummary) return "";
  return `\n【これまでの会話の流れ（要約）】\n${conversationSummary}`;
}

// -----------------------------------------
// 要約と、履歴の作り直し
// 要約はめったに起こさない（会話の流れが一定の件数を超えたか、返事の入力が一定の語数を超えたとき。
// js/chat/conversation.js の needsSummary）。履歴の途中を変えると Ollama のキャッシュが効かなくなるため。
// 履歴を作り直して先読みするのは、要約ができたときと、記憶の窓で記憶を直したときだけ。それ以外のときは、履歴に足すだけ
// -----------------------------------------

// 古い分を Ollama に要約させ、できたら履歴の作り直しを頼む（requestRebuild）。js/chat/reply.js の askOllama の最後で、
// needsSummary のときだけ呼ぶ（待たない）。失敗したときや要約が空のときは作り直さない
// （needsSummary はまだ真なので、次の回の終わりにまた頼む）
export async function updateConversationSummary() {
  // 要約の返事を待っているあいだと、作り直しが待っているあいだは頼まない。作り直しを待っているあいだに頼むと、
  // 消す個数（dropItems）が作り直す前の履歴で数えたものになり、作り直したあとに当てると消しすぎてしまうため
  if (state.isSummarizing || pendingRebuild || !conversation) return;
  const summaryTarget = Conversation.summaryTarget(conversation);
  if (!summaryTarget) return;

  state.isSummarizing = true;
  try {
    const startedAt = performance.now();
    let res;
    try {
      res = await window.electronAPI.netOllama({
        path: "/api/chat",
        method: "POST",
        body: {
          model: Ollama.DEFAULT_MODEL,
          // 会話の履歴は使わず、要約する分だけを1回で送る
          messages: [{ role: "user", content: buildSummaryPrompt(summaryTarget.messages) }],
          stream: false,
          think: false, // 理由は js/shared/ollama.js の先頭のコメント
          options: { temperature: 0.3, num_ctx: Ollama.NUM_CTX, num_predict: 300 },
        },
      });
    } finally {
      state.isSummarizing = false; // 返事が届いたら（成功でも失敗でも）戻す
    }
    const wallMs = Math.round(performance.now() - startedAt);
    if (!res.ok) {
      console.warn("[Summary] 要約の呼び出しに失敗:", res.reason);
      return;
    }
    Ollama.logTimings("要約", res.data, wallMs);

    const summary = (res.data?.message?.content ?? "").trim();
    if (!summary) return;
    const { dropItems } = summaryTarget;
    // ログは数と時間だけ（要約の文は会話の内容を含むので出さない）
    console.log(`[Summary] 要約しました（まとめた分：${dropItems}件）`);
    requestRebuild({ summary, dropItems });
  } catch (err) {
    console.warn("[Summary] 要約失敗:", err?.message ?? err);
  }
}

// 要約の指示を作る。messages は { role, content } の配列（要約する分の発言）
function buildSummaryPrompt(messages) {
  const historyText = messages.map(({ role, content }) => {
    const speaker = role === "user" ? "ユーザー" : "つむぎ";
    return `${speaker}：${content}`;
  }).join("\n");

  return `以下は「つむぎ」という共感AIとユーザーの会話の前半部分です。
この会話の内容を、後半の会話の文脈理解に使えるよう200字以内で要約してください。
ユーザーの感情の流れ・話題・重要な出来事を中心にまとめること。
要約のみ出力。前置き・見出し不要。

【会話】
${historyText}`;
}

// 履歴の作り直しを頼む。next は { summary, dropItems }（記憶の窓からは summary が null、dropItems が 0）。
// すでに待っている頼みがあれば1回にまとめる（js/chat/conversation.js の mergeRebuild）。
// 社員の発言を処理している途中なら、その回が終わるまで待つ。その回の分を履歴に足し終えてから作り直すため
function requestRebuild(next) {
  pendingRebuild = Conversation.mergeRebuild(pendingRebuild, next);
  if (!state.isTurnInProgress) applyPendingRebuild();
}

// 待っている作り直しを行い、作り直した履歴を先読みする（待たない）。会話か頼みがなければ何もしない。
// 要約があれば入れ替え、返事のシステムプロンプトには今の記憶と要約を入れ直す（buildSystemPrompt）。
// まだ付けていない「新しく分かったこと」（js/chat/memory.js の pendingFacts）も今の記憶に入っているので、捨てる
// （残すと、記憶の窓で消した項目が、次の発言の後ろに付いてしまう）。
// 判定に渡す直近3件は、作り直しで変わらない（要約しても、最後の10件は残る）ので、返事だけを先読みする。
// 頼みは先に取り出して空にする。作り直しの途中で例外が出ても、次の要約を止めたままにしないため
function applyPendingRebuild() {
  if (!conversation || !pendingRebuild) return;
  const { summary, dropItems } = pendingRebuild;
  pendingRebuild = null;

  if (summary) conversationSummary = summary;
  conversation = Conversation.rebuild(conversation, { replySystem: buildSystemPrompt(), dropItems });
  Memory.clearPendingFacts();
  prefetchConversation({ judge: false });
}

// 記憶の窓で記憶を直したあと（保存・削除・全部忘れる）に、履歴を作り直して先読みする。返事のシステムプロンプトに入っている
// 古い記憶を、新しい記憶に入れ替えるため。発言を処理している途中なら、その回が終わってから作り直す（requestRebuild）
export function requestRebuildAfterMemoryChange() {
  // 会話がまだないとき（ログイン前など）は何もしない。会話を作るときに、そのときの記憶が入る。履歴は短くしない（dropItems は 0）
  if (conversation) requestRebuild({ summary: null, dropItems: 0 });
}
