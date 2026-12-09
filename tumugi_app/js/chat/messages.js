// =========================================
// js/chat/messages.js
// 会話の欄に、発言の吹き出しを足す・消す。
//   - 1つの発言は、「名前と時刻の行」と「文の吹き出し」を1組にして足す。日が変わっていたら、先に日の区切りを入れる
//   - 文は textContent で入れる（innerHTML は使わない）
// =========================================
import * as ChatView from "./chat-view.js";

// いちばん下を出しているとみなす、下に残っている高さ（px）。
// スクロールの位置は、画面の拡大率によって小数になるので、ぴったり 0 では比べない
const BOTTOM_SLACK_PX = 4;

// 最後に発言を足した日（日の区切りを入れるかを決めるため）
let lastDayKey = null;

// 発言を1つ足し、文の吹き出しの要素を返す（返事を少しずつ出すときに、あとから textContent を書き換えるため）。
// sender は "user"（あなた）か、それ以外（つむぎ）。extraClass は、吹き出しに足す class
export function addMessage(text, sender, extraClass = "") {
  const chatArea = document.getElementById("chatArea");
  const now = new Date();
  if (ChatView.needsDaySeparator(lastDayKey, now)) addDaySeparator(chatArea, now);

  const isUser = sender === "user";
  const bubble = createBubble(text, isUser, extraClass);
  const row = document.createElement("div");
  row.className = isUser ? "msg me" : "msg tumugi";
  row.appendChild(createSpeakerLine(isUser, now));
  row.appendChild(bubble);

  chatArea.appendChild(row);
  chatArea.scrollTop = chatArea.scrollHeight;
  return bubble;
}

// 日の区切りを足す。日をまたいで開いたままのときのために、前の区切りの文（今日 → 昨日）と、見出しの日付も直す
function addDaySeparator(chatArea, now) {
  const separator = document.createElement("p");
  separator.className = "day";
  separator.dataset.time = String(now.getTime()); // あとで「今日」→「昨日」に直すために、日を覚えておく
  chatArea.appendChild(separator);
  lastDayKey = ChatView.dayKey(now);
  chatArea.querySelectorAll(".day").forEach((el) => {
    el.textContent = ChatView.dayLabel(new Date(Number(el.dataset.time)), now);
  });
  const headerDate = document.getElementById("headerDate");
  if (headerDate) headerDate.textContent = ChatView.formatHeaderDate(now);
}

// 「あなた」か「つむぎ」と、時刻の行
function createSpeakerLine(isUser, now) {
  const speakerLine = document.createElement("div");
  speakerLine.className = "who";
  speakerLine.append(isUser ? "あなた" : "つむぎ");
  const time = document.createElement("time");
  time.textContent = ChatView.formatTime(now);
  speakerLine.appendChild(time);
  return speakerLine;
}

function createBubble(text, isUser, extraClass) {
  const bubble = document.createElement("div");
  bubble.textContent = text;
  bubble.classList.add("bubble");
  bubble.classList.add(isUser ? "userBubble" : "aiBubble");
  if (extraClass) bubble.classList.add(extraClass);
  return bubble;
}

// addMessage が返した吹き出しを、名前と時刻の行ごと消す
export function removeBubble(bubble) {
  (bubble.closest(".msg") || bubble).remove();
}

// 会話の欄を、いちばん下（最新の発言）まで送る
export function scrollToBottom() {
  const chatArea = document.getElementById("chatArea");
  chatArea.scrollTop = chatArea.scrollHeight;
}

// 会話の欄が、いちばん下（最新の発言）を出しているか。会話の欄がないときは false
export function isScrolledToBottom() {
  const chatArea = document.getElementById("chatArea");
  return chatArea ? chatArea.scrollHeight - chatArea.scrollTop - chatArea.clientHeight < BOTTOM_SLACK_PX : false;
}
