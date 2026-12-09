// =========================================
// js/chat/input.js
// 会話の入力欄：入力欄・送信・話題の例のボタンを使えるか、入力欄の高さと文字数、窓を閉じたあとの戻り先。
//   - 発言の処理中と、ログインの期限が切れたあとは、入力を止める（setButtonBusy）
// =========================================
import * as ChatView from "./chat-view.js";
import * as DialogFocus from "./dialog-focus.js";
import * as Messages from "./messages.js";
import * as Status from "./status.js";

// 窓を閉じたときに、会話の入力欄に移りたかったが、入力欄が止まっていて移れなかったか（focusTextInputWhenReady）。
// 立っていたら、入力欄が使えるようになったとき（setButtonBusy）に移る
let shouldFocusInputWhenEnabled = false;

// 発言の処理中か（isBusy）を変え、入力欄・送信・話題の例のボタンを、それに合わせて止めるか戻す。
// ログインの期限が切れたあとは、入力を戻さない。左の欄の状態の表示も直す
export function setButtonBusy(isBusy) {
  const textInput = document.getElementById("textInput");
  Status.setBusy(isBusy);
  if (!isBusy) Status.setReady(true); // 一度でも入力できるようになったら、準備は終わり
  const isLocked = isBusy || Status.isSessionExpired();
  if (textInput) textInput.disabled = isLocked;
  // 窓を閉じたときに移れなかった分（focusTextInputWhenReady）。窓が開いているあいだと、
  // 本人がほかの所にカーソルを置いたときは動かさない
  if (!isLocked && shouldFocusInputWhenEnabled && !DialogFocus.isOpen()) {
    shouldFocusInputWhenEnabled = false;
    if (textInput && isFocusNowhere()) textInput.focus();
  }
  // 話題の例も、入力できないあいだは押せない
  document.querySelectorAll("#starters button").forEach((btn) => { btn.disabled = isLocked; });
  // 送信ボタンは、入力が上限を超えているあいだも押せないので、updateInputLimit で決める
  updateInputLimit();
  Status.updateStatus();
}

// 入力欄の中身が変わったとき（打った・貼った・消した・送った・話題の例を入れた）に呼ぶ
export function onTextInputChange() {
  fitTextInputHeight();
  updateInputLimit();
}

// 入力欄の下の文字数の表示と、送信ボタンを押せるか（文と上限は js/chat/chat-view.js）。
// 入力が上限（1000文字）を超えているあいだは、送信ボタンを押せない。書いたものは消さない
function updateInputLimit() {
  const textInput = document.getElementById("textInput");
  const sendBtn   = document.getElementById("sendBtn");
  const counter   = document.getElementById("inputCount");
  const value     = textInput?.value ?? "";
  const isTooLong = ChatView.isInputTooLong(value);
  if (counter) {
    counter.textContent = ChatView.inputCountText(value);
    counter.classList.toggle("too-long", isTooLong); // "over" は窓の後ろの覆い（.over）の名前なので使わない
  }
  if (sendBtn) sendBtn.disabled = Status.isBusy() || Status.isSessionExpired() || isTooLong;
}

// 入力欄の高さを、書いた量に合わせる。5行より長いときは、欄の中でスクロールする（上限は css の max-height）。
// 入力欄が伸びると会話の欄が縮むので、会話の欄がいちばん下（最新の発言）を出していたときは、下を出したままにする
function fitTextInputHeight() {
  const textInput = document.getElementById("textInput");
  if (!textInput) return;
  const isAtBottom = Messages.isScrolledToBottom();
  textInput.style.height = "auto";
  // scrollHeight は枠を含まないので、枠の分を足す（box-sizing: border-box のため）
  const borderPx = textInput.offsetHeight - textInput.clientHeight;
  textInput.style.height = `${textInput.scrollHeight + borderPx}px`;
  if (isAtBottom) Messages.scrollToBottom();
}

// 話題の例のボタンを作る。押すと入力欄に書き出しが入るだけで、送信はしない
export function setupStarters() {
  const startersArea = document.getElementById("starters");
  const textInput = document.getElementById("textInput");
  if (!startersArea || !textInput) return;
  for (const starter of ChatView.STARTERS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = starter.label;
    btn.disabled = Status.isBusy();
    btn.addEventListener("click", () => {
      if (Status.isBusy() || textInput.disabled) return;
      textInput.value = starter.text;
      onTextInputChange(); // 前に長い文が入っていたときに、高さと文字数の表示を戻す
      textInput.focus();
      textInput.setSelectionRange(textInput.value.length, textInput.value.length);
    });
    startersArea.appendChild(btn);
  }
}

// -----------------------------------------
// 窓を閉じたあとの戻り先
// 窓は、閉じると開く前にいた所に戻る（js/chat/dialog-focus.js）。戻る所がないとき（起動のときに出る同意・「はじめに」の窓）は、
// 会話の入力欄に移る。入力欄がまだ止まっている（準備中・あいさつの途中）ときは、使えるようになったときに移る（setButtonBusy）。
// Esc で閉じるのは、「閉じる」がある記憶・設定・クレジットの3つだけ（同意と「はじめに」は、ボタンで選ぶまで閉じない）
// -----------------------------------------

export function focusTextInputWhenReady() {
  const textInput = document.getElementById("textInput");
  if (textInput && !textInput.disabled) {
    shouldFocusInputWhenEnabled = false;
    textInput.focus();
  } else {
    shouldFocusInputWhenEnabled = true;
  }
}

// カーソルがどこにもないか（閉じた窓の中や、見えない所に残っているときも、ないとみなす）
function isFocusNowhere() {
  const activeElement = document.activeElement;
  return !activeElement || activeElement === document.body || !!activeElement.closest(".over") || activeElement.getClientRects().length === 0;
}
