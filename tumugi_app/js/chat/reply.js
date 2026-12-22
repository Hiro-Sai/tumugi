// =========================================
// js/chat/reply.js
// つむぎの返事：Ollama に返事を作らせ、少しずつ受け取りながら、line を吹き出しに出す。
//   - format に JSON スキーマ（js/shared/safety.js の REPLY_SCHEMA）を渡し、5つの欄を必ず出させる。
//     安全の判定はここではなく、先に js/chat/judge.js の classifySafety で行う
//   - 入力は、会話（js/chat/conversation.js）の返事用の履歴の後ろに、今回の発言を足して組み立てる。
//     毎回変わる動的ノートと、前の回で新しく分かったことは、システムプロンプトではなく今回の発言の後ろに付ける
//     （キャッシュを効かせるため。理由は js/chat/prompt.js）。履歴に残すのは、発言（と新しく分かったこと）とつむぎの返事の文で、
//     ノートは残さない
//   - 返事が使えるかどうかは、少しずつ受け取った文ではなく、最後に届いた全文で決める（かけらと結果が届く順番は保証されないため）
//   - 返事が決まったら履歴に足し、続けて整え（js/chat/prefill.js）と記憶の抽出を裏で送る。どれも待たない。順番は Ollama の順番待ちに任せる。
//     要約は、会話が長くなったとき（needsSummary）だけ、最後に頼む（js/chat/current-conversation.js の updateConversationSummary。待たない）
// =========================================
import * as Conversation from "./conversation.js";
import * as CurrentConversation from "./current-conversation.js";
import * as Memory from "./memory.js";
import * as Messages from "./messages.js";
import * as Ollama from "../shared/ollama.js";
import * as Prefill from "./prefill.js";
import * as Prompt from "./prompt.js";
import * as Safety from "../shared/safety.js";

// 直近の返事の呼び出しで、Ollama が読んだ入力の語数（prompt_eval_count）。返事を作らせるたびに入れる。
// 要約するかどうかの判断（needsSummary）に使う。
// Ollama 0.40.11 は、キャッシュから使った分も含めた数を返す（2026-10-27 に確かめた）。
// 版が変わって、新しく処理した分だけを返すようになると、6000語のきっかけは黙って立たなくなり、80件のきっかけだけが残る。
// Ollama の版を上げたら、console の `[時間]` で、返事の入力の語数が回ごとに増えていくことを確かめる。
let lastReplyPromptTokens = 0;

// ユーザーの気持ち（新しい順）。「感情の流れに注意」の判断（Prompt.buildDynamicNote）に使う。
// つむぎの表情ではなく、返事の user_emotion を入れる
const userEmotionHistory = [];
const EMOTION_HISTORY_MAX = 5;

// 直近の返事 { line, share, question }（新しい順）。言い方の重複を避ける指示（Prompt.buildDynamicNote）に使う
const recentReplies = [];
const RECENT_REPLIES_MAX = 3;

// 今回の発言（userText）への返事を作らせ、{ userEmotion, emotion, line, share, question, lineBubble } を返す（userEmotion は
// ユーザーの気持ちで、分からないときは null。emotion はつむぎの表情。lineBubble は line を少しずつ出した吹き出しで、なければ null）。
// 失敗したときは、履歴に足さずに例外を投げる（出しかけた吹き出しは消し、新しく分かったことは戻す。履歴に足すのは呼んだ側）
export async function askOllama(userText, turnStartedAt) {
  const conversation = CurrentConversation.ensureConversation();
  const taken = Memory.takePendingFacts();
  const facts = Conversation.factsNote(taken);
  const streamingLine = createStreamingLine(turnStartedAt);

  let reply;
  try {
    const messages = Conversation.replyMessages(conversation, userText, Prompt.buildDynamicNote({ recentReplies, userEmotions: userEmotionHistory }) + facts);
    reply = await requestUsableReply(messages, streamingLine);
  } catch (err) {
    streamingLine.remove();
    Memory.restorePendingFacts(taken);
    throw err;
  }

  recordReply(conversation, userText, reply, facts);
  return { ...reply, lineBubble: streamingLine.currentBubble() };
}

// つむぎの返事を、履歴に残す1つの文にする（line・share・question を全角の空白でつなぐ）
export function replyToHistoryText(reply) {
  return [reply.line, reply.share, reply.question].filter(Boolean).join("　");
}

// この回の line を、少しずつ吹き出しに出す。show(line) で出し（2回目からは同じ吹き出しを書きかえる）、remove() で消す。
// currentBubble() は今の吹き出し（まだ出していないか、消したあとは null）
function createStreamingLine(turnStartedAt) {
  let bubble = null;
  let hasShownFirstLine = false;
  return {
    show(line) {
      if (bubble) {
        bubble.textContent = line;
        Messages.scrollToBottom();
        return;
      }
      bubble = Messages.addMessage(line, "ai");
      // 1回の発言につき、最初に文字が出たときの1回だけ（作り直しの分は出さない）。時間だけで、中身は出さない
      if (!hasShownFirstLine) {
        hasShownFirstLine = true;
        console.log(`[時間] 発言から文字まで${((performance.now() - turnStartedAt) / 1000).toFixed(1)}秒`);
      }
    },
    remove() {
      if (bubble) Messages.removeBubble(bubble);
      bubble = null;
    },
    currentBubble() {
      return bubble;
    },
  };
}

// 返事を作らせ、使える返事（Safety.parseReply の形）を返す。直近の語数（lastReplyPromptTokens）も入れる。
// 壊れた返事（Safety.parseReply が null）は1回だけ作り直し、それでもだめなら代わりの返事（getFallback）にする。
// 壊れた返事の吹き出しは、作り直す前に消す。作り直しも少しずつ出す。返事の中身は会話の内容を含むので、ログには出さない
async function requestUsableReply(messages, streamingLine) {
  let response = await requestReply(messages, streamingLine.show);
  let reply = Safety.parseReply(response.content);
  if (!reply) {
    console.warn("[Ollama] 返事が壊れていたので作り直します");
    streamingLine.remove();
    response = await requestReply(messages, streamingLine.show);
    reply = Safety.parseReply(response.content);
  }
  if (!reply) {
    console.warn("[Ollama] 作り直しても返事が壊れていたので、代わりの返事にします");
    streamingLine.remove();
    reply = getFallback();
  }
  lastReplyPromptTokens = response.data?.prompt_eval_count || 0;
  return reply;
}

// 決まった返事を履歴に足し、気持ちと直近の返事を覚え、次の回のための整え・記憶の抽出・要約を裏で頼む
// （どれも待たない。順番は Ollama の順番待ちに任せる）
function recordReply(conversation, userText, reply, facts) {
  const assistantText = replyToHistoryText(reply);
  Conversation.addExchange(conversation, userText, assistantText, facts);

  if (reply.userEmotion) {
    userEmotionHistory.unshift(reply.userEmotion);
    if (userEmotionHistory.length > EMOTION_HISTORY_MAX) userEmotionHistory.pop();
  }

  recentReplies.unshift({ line: reply.line, share: reply.share || "", question: reply.question || "" });
  if (recentReplies.length > RECENT_REPLIES_MAX) recentReplies.pop();

  Prefill.sendPrefill(Conversation.replyPrefillMessages(conversation), "整え");
  Prefill.sendPrefill(Conversation.judgePrefillMessages(conversation), "整え（判定）");
  Memory.queueMemoryExtraction(userText, assistantText);
  if (Conversation.needsSummary(conversation, lastReplyPromptTokens)) CurrentConversation.updateConversationSummary().catch(() => {});
}

// 返事を1回作らせる。Ollama から届いたところから少しずつ受け取り、届いた分から取り出した line が
// 前と変わるたびに onLine(line) を呼ぶ（createLineWatcher）。onLine に渡した文は途中のもので、
// 返事が使えるかどうかは、呼んだ側が戻り値の content で確かめる。
// 戻り値は { content: 最後に届いた全文, data: 最後の行（語数と時間つき） }。
// Ollama につながらないときなどは例外を投げる（err.reason と err.status 付き。モデルがないときは status が 404）。
// 決めた長さ（最初のかけらまで・かけらのあいだ。Ollama.TIMEOUTS）のうちに届かないときも、例外を投げる（err.reason が "timeout"）。
// stream は main 側（main/relay-ipc.js の relayOllamaStream）が付けるので、body には書かない
async function requestReply(messages, onLine) {
  const startedAt = performance.now();
  const ollamaRes = await window.electronAPI.netOllamaStream({
    path: "/api/chat",
    method: "POST",
    firstPieceTimeoutMs: Ollama.TIMEOUTS.replyFirstPieceMs, // 待つ長さ（js/shared/ollama.js）
    pieceGapTimeoutMs:   Ollama.TIMEOUTS.replyPieceGapMs,
    body: {
      model: Ollama.DEFAULT_MODEL,
      messages,
      think: false, // 理由は js/shared/ollama.js の先頭のコメント
      format: Safety.REPLY_SCHEMA,
      options: {
        temperature: 0.75,
        top_p: 0.85,
        top_k: 50,
        num_ctx: Ollama.NUM_CTX,
        num_predict: 350,
      },
    },
  }, createLineWatcher(onLine));
  const wallMs = Math.round(performance.now() - startedAt);

  if (!ollamaRes.ok) {
    const error = new Error(ollamaRes.message || "ollama_error");
    error.reason = ollamaRes.reason;
    error.status = ollamaRes.status; // モデルが入っていないとき（404）を見分けるため（Ollama.isModelMissing）
    throw error;
  }
  Ollama.logTimings("返事", ollamaRes.data, wallMs);
  return { content: ollamaRes.data.message?.content ?? "", data: ollamaRes.data };
}

// 届いたかけらをつないで line を取り出し（Safety.extractStreamingLine）、前と変わったときだけ onLine(line) を呼ぶ関数を作る。
// まだ空のときは呼ばない。requestReply の1回ごとに作る
function createLineWatcher(onLine) {
  let receivedText = "";
  let shownLine = "";
  return (piece) => {
    receivedText += piece;
    const line = Safety.extractStreamingLine(receivedText);
    if (line && line !== shownLine) {
      shownLine = line;
      onLine(line);
    }
  };
}

// -----------------------------------------
// 代わりの返事
// 返事を作れなかったとき（js/chat/turn.js の replyAfterFailure）と、作り直しても返事が壊れていたとき（requestUsableReply）に使う
// -----------------------------------------

const FALLBACK_LINES = [
  "え、ちょっと待って、うまく聞き取れなかったかも…もっかい言ってくれる？",
  "あーし今なんかうまく返せなかったわ…もう少し教えてくれない？",
  "ごめん、ちゃんと聞いてるよ？続き話して？",
  "うんうん、そっか…なんかうまく言葉出てこないけど聞いてるよ",
];
// 前に出した代わりの返事（同じ文を続けて出さないため）
let lastFallback = "";

// 代わりの返事を、Safety.parseReply と同じ形で返す。ユーザーの気持ちは分からないので、userEmotion は null（感情ログは送らない）
export function getFallback() {
  const candidates = FALLBACK_LINES.filter(candidate => candidate !== lastFallback);
  const line = candidates[Math.floor(Math.random() * candidates.length)];
  lastFallback = line;
  return { userEmotion: null, emotion: "normal", line, share: "", question: "" };
}
