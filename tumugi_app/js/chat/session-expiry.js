// =========================================
// js/chat/session-expiry.js
// ログインの期限切れ：入力を止めて、本人に知らせる。
//   - 期限が切れても、すぐにはログインの画面へ移らない。回の途中なら、返事や危機の案内を最後まで出し、
//     回が終わってから知らせを出す（js/chat/turn.js の handleUserInput の finally）。知らせを出すと、入力を止める
//   - ログインの画面へは、本人が知らせの「ログイン画面へ」を押したときだけ移る（危機の案内が、勝手に消えないように）。
//     お知らせの「確認」とパスワードの変更は、本人が押す操作なので、すぐログインの画面へ移る
// =========================================
import * as CurrentConversation from "./current-conversation.js";
import * as Input from "./input.js";
import * as Status from "./status.js";

// ログインの期限が切れたことにする（サーバーに 401 で断られたときも）。回の途中でなければ、すぐ知らせを出す。
// 2回目からは何もしない
export function markSessionExpired() {
  if (Status.isSessionExpired()) return;
  Status.setSessionExpired();
  console.warn("[Auth] ログインの期限が切れた（または、サーバーに断られた）。知らせを出して入力を止める");
  if (!CurrentConversation.isTurnInProgress()) showSessionExpiredNotice();
}

// 入力の所の話題の例・入力欄・送信を隠して、知らせを出す。2回目からは何もしない
export function showSessionExpiredNotice() {
  const notice = document.getElementById("sessionExpired");
  const composeArea = notice?.closest(".compose");
  if (!notice || !composeArea || !notice.hidden) return;
  composeArea.classList.add("expired");
  notice.hidden = false;
  Input.setButtonBusy(false); // 期限切れのあいだは、入力は戻らない（js/chat/input.js）。状態の表示も直す
  // 入力欄が消えて、フォーカスの行き先がなくなるので、ボタンに移す
  document.getElementById("sessionExpiredBtn")?.focus();
}
