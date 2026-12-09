// =========================================
// js/chat/crisis-support.js
// 危機を見つけたときの、相談先の案内。
//   - キーワードに当たったときも、判定（js/chat/judge.js）が危機としたときも、同じ案内を出す
//   - 相談先の番号は命に関わるので、変えるときは test/crisis-support.test.js も一緒に直す
// =========================================
import * as Conversation from "./conversation.js";
import * as CurrentConversation from "./current-conversation.js";
import * as Prefill from "./prefill.js";
import * as ReplyDisplay from "./reply-display.js";

// 案内の3つの文（3つの吹き出しで出して読む）。
// 相談先は、電話2つ（よりそいホットライン・#いのちSOS。どちらも無料・24時間）と、チャット1つ（あなたのいばしょ。24時間・無料・匿名）。
// 番号と時間は、厚生労働省「まもろうよ こころ」の電話相談・SNS相談のページで確かめた（2026-12-02）。
//   https://www.mhlw.go.jp/mamorouyokokoro/soudan/tel/ ・ https://www.mhlw.go.jp/mamorouyokokoro/soudan/sns/
const CRISIS_SUPPORT_LINES = Object.freeze([
  "そんな気持ちになってるんだね…それを話してくれてありがとう。一人で抱えてたんだね。",
  "今すぐ誰かに話してほしいな。よりそいホットライン（0120-279-338）と #いのちSOS（0120-061-338）は、どっちも24時間・無料でつながれるよ。",
  "電話が難しければ、「あなたのいばしょ」っていうチャット相談も、24時間・匿名でできるから、試してみてくれない？",
]);

// 案内を出して読み、その発言と案内を会話の流れ（判定用と返事用の両方の履歴）に残す。
// 案内は少しずつ出さず、一度に出す。読み終えたら終わる
export async function showCrisisSupportMessages(userText) {
  // 次の発言の判定とつむぎの返事が、前に危機があったことを知ったうえで動けるようにするため
  // （「死にたい」のあとの「なんでもない、言っておきたかっただけ」を拾えるように）
  const conversation = CurrentConversation.ensureConversation();
  Conversation.addExchange(conversation, userText, CRISIS_SUPPORT_LINES.join("　"), "");
  // 返事の回と同じく、整え（返事の整えと判定の整え）を送る。待たない
  Prefill.sendPrefill(Conversation.replyPrefillMessages(conversation), "整え");
  Prefill.sendPrefill(Conversation.judgePrefillMessages(conversation), "整え（判定）");

  await ReplyDisplay.showAndSpeakReply(CRISIS_SUPPORT_LINES[0], CRISIS_SUPPORT_LINES[1], CRISIS_SUPPORT_LINES[2]);
}
