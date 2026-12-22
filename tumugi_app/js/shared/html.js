// =========================================
// js/shared/html.js
// 値を innerHTML に入れる前に通す、HTML のエスケープ（会話の画面の記憶の窓と、管理者の画面が使う）。
// =========================================

export function escapeHtml(text) {
  if (text === null || text === undefined) return "";
  // & を最初に置きかえる。あとで置きかえた &lt; などの & を、もう一度置きかえないため。
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
