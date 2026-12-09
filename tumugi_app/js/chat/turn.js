// =========================================
// js/chat/turn.js
// 1回の発言の流れ：本人の発言を受け取り、危機かを確かめてから、返事を出す。
//   - 危機の見つけ方は二段構え。1. キーワードとの一致（すぐ・Ollama に頼らない安全網。js/shared/safety.js の hasCrisisKeyword）、
//     2. 判定だけの呼び出し（キーワードで拾えない遠回しな表現。js/chat/judge.js）。ハラスメントは 2 だけで見る（受けた・したを分ける）
//   - 危機のときは返事を作らず、相談先を案内する（js/chat/crisis-support.js）。判定が時間切れのときも返事は作らず、
//     知らせと代わりの返事を出す（replyAfterFailure）
//   - 感情ログに送るのはユーザーの気持ち（返事の userEmotion）。つむぎの表情（emotion）は立ち絵だけに使う。
//     危機のときは、感情に関係なくサーバーでスコアが100になる（感情は sad として送る）
//   - 回の始まりに「回の途中」を立て（js/chat/current-conversation.js の beginTurn）、どの終わり方でも（危機の案内で終わる回も、
//     例外で終わる回も）、最後に入力を戻して回を終え、待たせていた履歴の作り直しを行う（endTurn）。
//     声を読んでいるあいだも回の途中なので、そのあいだに届いた要約は、読み終えてから反映する
//   - 回の途中でログインの期限切れに気づいたときは、回の終わりに知らせを出す（js/chat/session-expiry.js）
// =========================================
import * as ChatView from "./chat-view.js";
import * as Connections from "./connections.js";
import * as Conversation from "./conversation.js";
import * as CrisisSupport from "./crisis-support.js";
import * as CurrentConversation from "./current-conversation.js";
import * as EmotionLog from "./emotion-log.js";
import * as Face from "./face.js";
import * as Input from "./input.js";
import * as Judge from "./judge.js";
import * as Messages from "./messages.js";
import * as Ollama from "../shared/ollama.js";
import * as Reply from "./reply.js";
import * as ReplyDisplay from "./reply-display.js";
import * as Safety from "../shared/safety.js";
import * as SessionExpiry from "./session-expiry.js";
import * as Status from "./status.js";
import * as Voice from "./voice.js";

// 今の発言を受け取った時刻（handleUserInput の始まり）。「発言から文字まで」の時間の記録に使う
let turnStartedAt = 0;

// 1回の発言を処理する。どの終わり方でも、finally で入力を戻して回を終える
// （想定外の例外で終わっても、入力が止まったままにならないように）
async function handleUserInput(userText) {
  CurrentConversation.beginTurn();
  // 何か送ったあとは、文字だけで出したあいさつを、あとから声で読まない（会話が先に進んでいるため）
  Voice.setPendingGreeting(null);
  try {
    turnStartedAt = performance.now();
    Messages.addMessage(userText, "user");
    Input.setButtonBusy(true);

    if (Safety.hasCrisisKeyword(userText)) {
      await handleKeywordTurn(userText);
      return;
    }

    const safety = await Judge.classifySafety(userText);
    if (safety.crisis) {
      await handleJudgedCrisisTurn(userText, safety);
      return;
    }

    let reply;
    if (safety.timedOut) {
      // 判定が時間切れのときは、返事を頼まない。同じ Ollama に頼んでも、待たされる見込みが高いため
      reply = replyAfterFailure(userText, { reason: "timeout" });
    } else {
      try {
        reply = await Reply.askOllama(userText, turnStartedAt);
      } catch (err) {
        console.error("[Ollama]", err);
        reply = replyAfterFailure(userText, err);
      }
    }
    await showReply(reply, safety);
  } finally {
    Input.setButtonBusy(false);
    CurrentConversation.endTurn();
    // 回の途中でログインの期限切れに気づいていたら、返事や案内を出し終えた今、知らせを出す
    if (Status.isSessionExpired()) SessionExpiry.showSessionExpiredNotice();
  }
}

// キーワードに当たった回：判定を待たずに、相談先を案内する。感情ログに送るかだけを、裏で判定に確かめてから決める
// （誤検知や冗談を、危機として記録しないため。js/chat/emotion-log.js の recordKeywordTurn）
async function handleKeywordTurn(userText) {
  Face.setEmotion("troubled");
  Face.updateFace();

  // 感情ログに送るかを決める判定。待たずに、案内を会話の履歴に足す前に始める
  // （判定に送る会話は呼んだ時点で組み立てるので、今回の発言と案内は判定に入らない。入れると同じ発言が2回入る）
  const judging = Judge.classifySafety(userText);

  await CrisisSupport.showCrisisSupportMessages(userText);

  // 送るのは、案内を出し終えてから（案内の途中に「ログ送信失敗」が割りこまないように）。
  // 判定の答えを待つが、入力を戻すのは待たせない
  EmotionLog.recordKeywordTurn(judging);
}

// キーワードでは拾えなかったが、判定が危機とした回：返事は作らず、相談先を案内する
async function handleJudgedCrisisTurn(userText, safety) {
  Face.setEmotion("troubled");
  Face.updateFace();

  await CrisisSupport.showCrisisSupportMessages(userText);

  EmotionLog.sendEmotionLog("sad", true, safety.harassment).catch(() => {});
}

// 返事の回の終わり：つむぎの表情を変え、感情ログを送り、返事を出して読む
async function showReply(reply, safety) {
  if (Safety.EMOTIONS.includes(reply.emotion)) {
    Face.setEmotion(reply.emotion);
  }
  Face.updateFace();

  // 判定と返事の両方が成功し、ユーザーの気持ちが分かったときだけ送る
  // （分からない回を normal などで埋めると、実際にはない記録が混ざるため）
  if (safety.ok && reply.userEmotion) {
    EmotionLog.sendEmotionLog(reply.userEmotion, false, safety.harassment).catch(() => {});
  }

  // line は返事を受け取りながら少しずつ出してある（reply.lineBubble）。表情と感情ログ、声は、全文がそろってから
  await ReplyDisplay.showAndSpeakReply(reply.line, reply.share, reply.question, reply.lineBubble);
}

// 返事を作れなかったときに、理由に合わせた知らせを出し、代わりの返事を返す（handleUserInput）。
// 理由：Ollama につながらない・時間切れ（判定か返事）・モデルが入っていない・そのほか。
// askOllama は、例外を投げるときは履歴に足さない。ここで、発言と代わりの返事の組で足す
// （判定用と返事用の並びをそろえたまま、次の回へ進むため）。知らせは、履歴に入れない。
// 整え（返事・判定）は送らない（つながらない・待たされるため）。次の回は整えなしで読むので、遅くなるだけで中身は変わらない
function replyAfterFailure(userText, failure) {
  if (failure.reason === "connection_refused") {
    Messages.addMessage(
      "⚠️ Ollamaに繋がらなかったみたい…\n" +
      `「ollama run ${Ollama.DEFAULT_MODEL}」が起動しているか確認してね`,
      "ai"
    );
  } else if (failure.reason === "timeout") {
    Messages.addMessage(
      "⚠️ 考えるのに時間がかかりすぎちゃった…\n" +
      "少し待ってから、もう一回話しかけてね。何回も続くときは、Ollamaを起動し直してみてね",
      "ai"
    );
  } else if (Ollama.isModelMissing(failure)) {
    Connections.showModelMissingMessage();
  } else {
    Messages.addMessage("え、ちょっとあーし頭真っ白になっちゃった…もっかい話しかけてくれる？", "ai");
  }

  const reply = Reply.getFallback();
  Conversation.addExchange(CurrentConversation.ensureConversation(), userText, Reply.replyToHistoryText(reply), "");
  return reply;
}

// -----------------------------------------
// 入力欄からの送信
// -----------------------------------------

// 入力欄の文を送る。空のとき・つむぎが話しているあいだ・ログインの期限切れのあと・上限を超えているときは送らない
export async function sendTextInput() {
  const textInput = document.getElementById("textInput");
  if (!textInput) return;
  const userText = textInput.value.trim();
  // 上限を超えているあいだは送らない（Enter で送ろうとしたときも。理由は入力欄の下に出ている）
  if (!userText || Status.isSpeaking() || Status.isSessionExpired() || ChatView.isInputTooLong(userText)) return;
  textInput.value = "";
  Input.onTextInputChange();
  await handleUserInput(userText);
}

// Enter で送信、Shift+Enter で改行。日本語の変換を確定する Enter では送らない（念のため isComposing も見る）
export function onTextInputKeydown(event) {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    sendTextInput();
  }
}
