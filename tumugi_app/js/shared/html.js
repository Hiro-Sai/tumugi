// =========================================
// js/shared/html.js
// 共通ユーティリティ（HTMLエスケープ等）
// js/chat/memory-dialog.js / js/admin/page.js の両方から使う
// =========================================

export function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
