// =========================================
// js/admin/elements.js
// 画面の部品（要素）を作る道具。「社員」のタブ（一覧・右の欄・知らせの欄）が使う。
// =========================================

// -----------------------------------------
// 部品を作る道具
// 文字は textContent と同じ扱い（子に文字を渡すと、文字だけの部品（text node）になり、HTML としては読まれない）
// -----------------------------------------

const PROPERTY_KEYS = new Set(["value", "checked", "disabled", "hidden", "selected"]);

// 部品（tag）を作って返す。attrs には、class と属性のほか、onclick などのイベントの動きと、value などのプロパティも書ける。
// attrs の値と子は、undefined・null・false なら飛ばす（条件で出す・出さないを、そのまま書けるように）。子は入れ子の配列でもよい
export function create(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (PROPERTY_KEYS.has(key)) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat(Infinity).filter((child) => child !== undefined && child !== null && child !== false));
  return node;
}
