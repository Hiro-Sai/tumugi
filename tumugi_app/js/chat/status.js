// =========================================
// js/chat/status.js
// 会話の画面の状態（準備・発言の処理・話している・ログインの期限切れ）と、左の欄の状態の表示。
//   - 入力欄・声・1回の発言など、いくつものファイルが読み書きするので、ここにまとめた
//     （声のファイルと入力欄のファイルが、たがいに読み合う輪にならないように）
// =========================================
import * as ChatView from "./chat-view.js";

const state = {
  // 起動してから、一度でも入力できるようになったか（それまでは「準備しています」と出す）
  isReady: false,
  // 発言を処理している途中か。入力欄・送信・話題の例を止める（js/chat/input.js の setButtonBusy が切り替える）
  isBusy: false,
  // つむぎが声で話している途中か（js/chat/voice.js の playVoice が切り替える）
  isSpeaking: false,
  // ログインの期限が切れたか（サーバーに 401 で断られたときも）。立ったら入力を止め、回が終わってから知らせを出す。
  // ログイン画面へは、本人が知らせのボタンを押したときだけ移る（js/chat/session-expiry.js）
  isSessionExpired: false,
};

export function setReady(value) {
  state.isReady = value;
}

export function isBusy() {
  return state.isBusy;
}

export function setBusy(value) {
  state.isBusy = value;
}

export function isSpeaking() {
  return state.isSpeaking;
}

export function setSpeaking(value) {
  state.isSpeaking = value;
}

export function isSessionExpired() {
  return state.isSessionExpired;
}

// 一度立てたら戻さない（ログイン画面へ移ると、画面ごと読み直すため）
export function setSessionExpired() {
  state.isSessionExpired = true;
}

// 左の欄の状態の表示を、今の状態に合わせる。
// 発言の処理中か、話しているかが変わる所で、必ず呼ぶ（js/chat/input.js の setButtonBusy・js/chat/voice.js の playVoice）。
// ログインの期限切れの表示は、知らせを出すときに直る（js/chat/session-expiry.js が setButtonBusy を呼ぶ）
export function updateStatus() {
  const el = document.getElementById("statusText");
  if (!el) return;
  // 最初に入力できるようになるまで（同意の窓などが出ているあいだも）は、「考えています」ではなく準備中と出す
  el.textContent = (!state.isReady && !state.isSpeaking)
    ? "準備しています"
    : ChatView.statusText({ isBusy: state.isBusy, isSpeaking: state.isSpeaking, isSessionExpired: state.isSessionExpired });
}
