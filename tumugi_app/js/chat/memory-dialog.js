// =========================================
// js/chat/memory-dialog.js
// 記憶の窓：つむぎが覚えていることを、本人が見て、直して、消す（記憶そのものの読み書きは js/chat/memory.js）。
//   - 直したり消したりしたら、会話の作り直しを頼む（返事のシステムプロンプトに入っている古い記憶を入れ替えるため）
//   - 記憶の key と値は、会話から取り出した、何が入るか分からない文字列。innerHTML で組むときは必ず Html.escapeHtml を通し、
//     文と値は DOM（textContent・value）で入れる
//   - 保存・削除のボタンは、行の data-key と、document で受け取るクリック（js/chat/page.js）で扱う。
//     onclick の文字列に key を入れると、属性の値が HTML として戻されたあとに JS として読まれ、抜け道になるため
// =========================================
import * as CurrentConversation from "./current-conversation.js";
import * as DialogFocus from "./dialog-focus.js";
import * as Html from "../shared/html.js";
import * as Input from "./input.js";
import * as Memory from "./memory.js";
import * as MemoryRules from "./memory-rules.js";

const SAVED_LABEL_MS = 1200;   // 「保存しました」をボタンに出しておく時間

// -----------------------------------------
// 窓の開け閉め
// -----------------------------------------

// 開くたびに、記憶を読み直して並べる
export function openMemoryModal() {
  showResetConfirm(false); // 前に開いたときの確認の行が残らないようにする
  renderMemoryList();
  const modal = document.getElementById("memoryModal");
  if (!modal) return;
  modal.style.display = "flex";
  DialogFocus.opened(modal, { onEscape: closeMemoryModal });
}

export function closeMemoryModal() {
  const modal = document.getElementById("memoryModal");
  if (!modal) return;
  DialogFocus.closing(modal, Input.focusTextInputWhenReady);
  modal.style.display = "none";
}

// -----------------------------------------
// 記憶の一覧（見る・直す・消す）
// -----------------------------------------

function renderMemoryList() {
  const list = document.getElementById("memoryList");
  if (!list) return;
  const memory = Memory.loadMemory();
  const entries = Object.entries(memory);

  // 30項目いっぱいのときは、新しいことを覚えないと知らせる（js/chat/memory-rules.js）
  const fullNote = document.getElementById("memoryFullNote");
  if (fullNote) fullNote.hidden = !MemoryRules.isFull(memory);

  if (entries.length === 0) {
    list.innerHTML = '<p class="memory-empty">記憶している内容はありません</p>';
    return;
  }

  list.innerHTML = entries.map(([key]) => `
    <div class="memory-item" data-key="${Html.escapeHtml(key)}">
      <span class="memory-key"></span>
      <input class="memory-value-input">
      <button class="btn quiet small memory-save-btn" type="button">保存</button>
      <button class="btn danger small memory-delete-btn" type="button">削除</button>
    </div>
  `).join("");

  // key の文字と値は、innerHTML ではなく DOM で入れる
  list.querySelectorAll(".memory-item").forEach(item => {
    const key   = item.dataset.key;
    const value = memory[key] ?? "";
    item.querySelector(".memory-key").textContent = key;
    const input = item.querySelector(".memory-value-input");
    input.maxLength = MemoryRules.MAX_VALUE_CHARS; // 本人が直すときも100文字まで（今ある長い値は、そのまま出す）
    input.value = value;
    input.setAttribute("aria-label", key);
    input.dataset.original = value;
  });
}

// 一覧の保存・削除のボタン（page.js が document で受け取ったクリック）。どの記憶かは、行の data-key で知る
export function onMemoryListClick(event) {
  const btn = event.target.closest(".memory-save-btn, .memory-delete-btn");
  if (!btn) return;
  const item = btn.closest(".memory-item");
  if (!item) return;
  const key = item.dataset.key;

  if (btn.classList.contains("memory-save-btn")) {
    saveMemoryItem(key, btn);
  } else if (btn.classList.contains("memory-delete-btn")) {
    deleteMemoryItem(key);
  }
}

// 行の入力欄の値で保存する。空のときは何もしない
function saveMemoryItem(key, btn) {
  const item  = btn.closest(".memory-item");
  const input = item.querySelector(".memory-value-input");
  const value = input.value.trim();
  if (!value) return;
  const memory = Memory.loadMemory();
  memory[key] = value;
  Memory.saveMemory(memory);
  CurrentConversation.requestRebuildAfterMemoryChange();
  input.dataset.original = value;
  btn.textContent = "保存しました";
  setTimeout(() => { btn.textContent = "保存"; }, SAVED_LABEL_MS);
}

function deleteMemoryItem(key) {
  const memory = Memory.loadMemory();
  delete memory[key];
  Memory.saveMemory(memory);
  CurrentConversation.requestRebuildAfterMemoryChange();
  renderMemoryList();
}

// -----------------------------------------
// 全部忘れる
// 確認は、画面の中で行う（「全部忘れる」ボタンと確認の行を入れ替える）。
// confirm() を使うと、Windows の Electron では閉じたあと入力欄に文字が入らなくなり、
// ログアウトしたあとのログイン画面にも引き継がれるため。
// -----------------------------------------

// true で確認の行を出し、false で「全部忘れる」ボタンに戻す
export function showResetConfirm(isVisible) {
  const resetBtn   = document.getElementById("memoryResetBtn");
  const confirmRow = document.getElementById("memoryResetConfirm");
  if (resetBtn)   resetBtn.style.display   = isVisible ? "none" : "";
  if (confirmRow) confirmRow.style.display = isVisible ? "flex" : "none";
}

// 確認の行の「はい」。消すのはログイン中の社員の記憶だけ。次にログインしたとき、「はじめに」の窓がまた出る
export function resetAllMemory() {
  Memory.forgetAll();
  window.electronAPI.memoryDelete().catch(err => console.warn("[Memory] 削除失敗:", err.message));
  CurrentConversation.requestRebuildAfterMemoryChange();
  showResetConfirm(false);
  renderMemoryList();
  closeMemoryModal();
}
