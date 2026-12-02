// =========================================
// js/dialog-focus.js
// 重ねる窓（index.html の .over）のキーボード操作（レビューの D9）。
//   - 開いたら、窓そのもの（tabindex="-1"）にカーソルを移す。読み上げソフトは、窓の題（aria-labelledby）を読む
//   - 開いているあいだは、ほかの画面を inert にする（クリックも Tab も届かず、読み上げソフトからも隠れる）。
//     Tab と Shift+Tab は、窓の中だけを回る（端まで行ったら、反対の端に戻る）
//   - onEscape を渡した窓だけ、Esc で閉じる。日本語の変換中の Esc では閉じない（変換の取り消しに使うため）
//   - 閉じたら、開く前にいた所に戻る。戻れないとき（起動のときに出る窓など）は、渡された fallback を呼ぶ
// 窓を出し入れするのは、今までどおり script.js（style.display）。この部品は、出したあとと、閉じるときに呼ばれるだけ。
// 画面（index.html から script.js より先に読み込む）と、単体テスト（test/dialog-focus.test.js）の両方から使う。
// テストでは、画面に触らない2つの関数（nextFocusIndex・isCloseKey）を呼んで確かめる。
// =========================================

(function () {
  "use strict";

  // Tab で移れるもの（見えていないものは、あとで除く）
  const FOCUSABLE = [
    "a[href]",
    "button:not([disabled])",
    'input:not([disabled]):not([type="hidden"])',
    "select:not([disabled])",
    "textarea:not([disabled])",
    '[tabindex]:not([tabindex="-1"])',
  ].join(",");

  // 開いている窓（あとから開いたものが末尾）。{ over, dialog, opener, onEscape }
  const stack = [];

  // 窓の中で Tab を押したときに、次に移る位置（0 から count - 1）。
  // current は今の位置（窓そのものなど、一覧にない所なら -1）。端まで行ったら、反対の端に戻る。
  // 移れるものが1つもなければ -1（窓そのものに留まる）。
  function nextFocusIndex(current, count, backwards) {
    if (!(count > 0)) return -1;
    if (!(current >= 0 && current < count)) return backwards ? count - 1 : 0;
    return backwards ? (current - 1 + count) % count : (current + 1) % count;
  }

  // 窓を閉じる Esc か。日本語の変換中（isComposing、または keyCode 229）の Esc は、変換の取り消しなので閉じない
  function isCloseKey(event) {
    if (!event || event.key !== "Escape") return false;
    return !event.isComposing && event.keyCode !== 229;
  }

  // ---- ここから下は、画面（DOM）を使う ----

  function topEntry() {
    return stack.length > 0 ? stack[stack.length - 1] : null;
  }

  // いちばん上の窓（の .over）だけを残して、body の下のほかの要素を inert にする。窓がなければ、すべて戻す
  function applyInert() {
    const top = topEntry();
    for (const el of document.body.children) {
      if (el.tagName === "SCRIPT") continue;
      el.inert = top ? el !== top.over : false;
    }
  }

  // 窓の中で Tab で移れるもの（display: none の中にあるものは、getClientRects が空なので除く）
  function focusablesIn(dialog) {
    return Array.from(dialog.querySelectorAll(FOCUSABLE))
      .filter((el) => el.getClientRects().length > 0);
  }

  // 戻る先として使えるか（まだ画面にあり、見えていて、押せる）
  function canReturnTo(el) {
    return !!el && el !== document.body && el.isConnected && !el.disabled
      && typeof el.focus === "function" && el.getClientRects().length > 0;
  }

  // 窓を出したあとに呼ぶ（over は .over の要素）
  function opened(over, { onEscape = null } = {}) {
    const dialog = over && over.querySelector('[role="dialog"]');
    if (!dialog) return;
    // 同じ窓を続けて開いたとき（ボタンを2回押したときなど）は、積まずにカーソルだけ移す
    if (!stack.some((entry) => entry.over === over)) {
      // 戻る先は、inert にする前に覚える（inert にすると、後ろにあったカーソルは外れる）
      stack.push({ over, dialog, opener: document.activeElement, onEscape });
      applyInert();
    }
    dialog.focus();
  }

  // 窓を閉じるときに呼ぶ（消える前のアニメーションを始める前でよい）。
  // fallback は、戻る所がないときに呼ぶ関数（script.js では、会話の入力欄に移る）
  function closing(over, fallback) {
    const index = stack.findIndex((entry) => entry.over === over);
    if (index < 0) return; // 開いていない窓（何もしない）
    const [entry] = stack.splice(index, 1);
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
  function isOpen() {
    return stack.length > 0;
  }

  function onKeydown(event) {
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

  if (typeof document !== "undefined") {
    document.addEventListener("keydown", onKeydown);
  }

  const api = Object.freeze({ nextFocusIndex, isCloseKey, opened, closing, isOpen });

  // テスト（Node）では module.exports、画面では window.TumugiDialogFocus として使う
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    globalThis.TumugiDialogFocus = api;
  }
})();
