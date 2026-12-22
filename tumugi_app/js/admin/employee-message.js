// =========================================
// js/admin/employee-message.js
// 「社員」のタブの右の欄に出す知らせ（失敗の理由や「保存しました」など）と、それを出す欄。
// =========================================

import * as Elements from "./elements.js";

let message = { text: "", kind: "error" };  // 右の欄に出す知らせ（kind: "error" | "ok"）
let messageEl = null;     // 今の場面の知らせの欄

// 知らせを消す（欄から消えるのは、次に右の欄を描いたとき）
export function clearMessage() {
  message = { text: "", kind: "error" };
}

// 次に右の欄を描いたときに出す知らせを決める（js/admin/employees.js の finishWith が、描く前に使う）
export function setMessage(nextMessage) {
  message = nextMessage;
}

// 知らせの欄を作って返す。このあとの applyMessage と showMessage は、この欄に出す
export function makeMessageEl() {
  messageEl = Elements.create("p", { class: "emp-msg", role: "status" });
  return messageEl;
}

// 右の欄を描き直す前に呼ぶ（仮のパスワードの表示には知らせの欄がないので、そこでは知らせを出さない）
export function forgetMessageEl() {
  messageEl = null;
}

// 今の知らせを、知らせの欄に出す（文が空なら、欄を隠す）。欄がなければ何もしない
export function applyMessage() {
  if (!messageEl) return;
  messageEl.textContent = message.text;
  messageEl.className = `emp-msg ${message.kind}`;
  messageEl.hidden = message.text === "";
}

// 描き直さずに知らせだけ替える（入力した中身を消さないため）
export function showMessage(text, kind = "error") {
  message = { text, kind };
  applyMessage();
}
