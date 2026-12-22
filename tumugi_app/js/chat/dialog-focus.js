// =========================================
// js/chat/dialog-focus.js
// 重ねる窓（index.html の class="over" の要素）のキーボード操作。
//   - 開いたら、窓そのもの（tabindex="-1"）にカーソルを移す。読み上げソフトは、窓の題（aria-labelledby）を読む
//   - 開いているあいだは、ほかの画面を inert にする（クリックも Tab も届かず、読み上げソフトからも隠れる）。
//     Tab と Shift+Tab は、窓の中だけを回る（端まで行ったら、反対の端に戻る）
//   - onEscape を渡した窓だけ、Esc で閉じる。日本語の変換中の Esc では閉じない（変換の取り消しに使うため）
//   - 閉じたら、開く前にいた所に戻る。戻れないとき（起動のときに出る窓など）は、渡された fallback を呼ぶ
// 窓を出し入れするのは、窓ごとのファイル（js/chat/ の credit-dialog.js・memory-dialog.js・settings-dialog.js・welcome.js。style.display）。この部品は、出したあとと、閉じるときに呼ばれるだけ。
// キーの受け取り（onKeydown）は、js/chat/page.js が document に登録する。
// 画面（import で読み込む）と、単体テスト（test/dialog-focus.test.js）の両方から使う。
// テストでは、画面に触らない2つの関数（nextFocusIndex・isCloseKey）を呼んで確かめる。
// =========================================

// Tab で移れるものを選ぶ CSS のセレクター（見えていないものは、あとで除く）
const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

// 開いている窓（あとから開いたものが末尾）。1件は { overlay, dialog, opener, onEscape }。
// overlay は窓の外側の要素（class="over"）、dialog はその中の role="dialog" の要素、opener は開く前にカーソルがあった要素
const openDialogs = [];

// -----------------------------------------
// 画面に触らない関数（単体テストから呼ぶ）
// -----------------------------------------

// 窓の中で Tab を押したときに、次に移る位置（0 から count - 1）。
// current は今の位置（窓そのものなど、一覧にない所なら -1）。端まで行ったら、反対の端に戻る。
// 移れるものが1つもなければ -1（窓そのものに留まる）。
export function nextFocusIndex(current, count, isBackwards) {
  if (!(count > 0)) return -1;
  if (!(current >= 0 && current < count)) return isBackwards ? count - 1 : 0;
  return isBackwards ? (current - 1 + count) % count : (current + 1) % count;
}

// 窓を閉じる Esc か。日本語の変換中（isComposing、または keyCode 229）の Esc は、変換の取り消しなので閉じない
export function isCloseKey(event) {
  if (!event || event.key !== "Escape") return false;
  return !event.isComposing && event.keyCode !== 229;
}

// -----------------------------------------
// 画面（DOM）を使う関数
// -----------------------------------------

function topEntry() {
  return openDialogs.length > 0 ? openDialogs[openDialogs.length - 1] : null;
}

// いちばん上の窓（の外側の要素）だけを残して、body の下のほかの要素を inert にする。窓がなければ、すべて戻す
function applyInert() {
  const top = topEntry();
  for (const el of document.body.children) {
    if (el.tagName === "SCRIPT") continue;
    el.inert = top ? el !== top.overlay : false;
  }
}

// 窓の中で Tab で移れるもの（display: none の中にあるものは、getClientRects が空なので除く）
function focusablesIn(dialog) {
  return Array.from(dialog.querySelectorAll(FOCUSABLE_SELECTOR))
    .filter((el) => el.getClientRects().length > 0);
}

// 戻る先として使えるか（まだ画面にあり、見えていて、押せる）
function canReturnTo(el) {
  return !!el && el !== document.body && el.isConnected && !el.disabled
    && typeof el.focus === "function" && el.getClientRects().length > 0;
}

// 窓を出したあとに呼ぶ（overlay は窓の外側の要素。class="over"）
export function opened(overlay, { onEscape = null } = {}) {
  const dialog = overlay && overlay.querySelector('[role="dialog"]');
  if (!dialog) return;
  // 同じ窓を続けて開いたとき（ボタンを2回押したときなど）は、積まずにカーソルだけ移す
  if (!openDialogs.some((entry) => entry.overlay === overlay)) {
    // 戻る先は、inert にする前に覚える（inert にすると、後ろにあったカーソルは外れる）
    openDialogs.push({ overlay, dialog, opener: document.activeElement, onEscape });
    applyInert();
  }
  dialog.focus();
}

// 窓を閉じるときに呼ぶ（消える前のアニメーションを始める前でよい）。
// fallback は、戻る所がないときに呼ぶ関数（会話の画面では、js/chat/input.js の focusTextInputWhenReady。会話の入力欄に移る）
export function closing(overlay, fallback) {
  const index = openDialogs.findIndex((entry) => entry.overlay === overlay);
  if (index < 0) return; // 開いていない窓（何もしない）
  const [entry] = openDialogs.splice(index, 1);
  applyInert();
  // まだ下に窓があれば、その窓に戻る
  const top = topEntry();
  if (top) {
    top.dialog.focus();
    return;
  }
  if (canReturnTo(entry.opener)) entry.opener.focus();
  else if (typeof fallback === "function") fallback();
}

// 窓が1つでも開いているか
export function isOpen() {
  return openDialogs.length > 0;
}

// 窓が開いているときの Esc（閉じる）と Tab（窓の中を回る）を受け取る。js/chat/page.js が document の keydown に登録する
export function onKeydown(event) {
  const top = topEntry();
  if (!top) return;
  if (isCloseKey(event)) {
    if (top.onEscape) {
      event.preventDefault();
      top.onEscape();
    }
    return;
  }
  if (event.key !== "Tab" || event.isComposing) return;
  // Tab は、窓の中だけを回す（後ろの画面は inert なので、窓の外へは出ない）
  event.preventDefault();
  const items = focusablesIn(top.dialog);
  const next = nextFocusIndex(items.indexOf(document.activeElement), items.length, event.shiftKey);
  (next >= 0 ? items[next] : top.dialog).focus();
}
