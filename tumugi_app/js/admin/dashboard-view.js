// =========================================
// js/admin/dashboard-view.js
// 管理者画面（集計）に出す、棒の幅・平均スコアの文・まれな事象の文を作る。
// 画面には触らず、値を返すだけ（js/admin/dashboard.js が画面に入れる）。
// 画面（import で読み込む）と、単体テスト（test/dashboard-view.test.js）の両方から使う。
// =========================================

// 数または数の文字列だけを数として読む。それ以外（null・空文字・真偽値など）は NaN
function toNumber(value) {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return NaN;
}

// 棒の幅（%）。0〜100 に収める。数でなければ 0
export function barPercent(averageScore) {
  const score = toNumber(averageScore);
  if (!Number.isFinite(score)) return 0;
  return Math.max(0, Math.min(100, score));
}

// 平均スコアの文。小数1桁。数でなければ "—"
export function scoreText(averageScore) {
  const score = toNumber(averageScore);
  if (!Number.isFinite(score)) return "—";
  return score.toFixed(1);
}

// まれな事象（危機的な発言・ハラスメントに関する発言）の文。
// サーバーが、該当した人数で3段階に分けて返す
// （tumugi_server/api/dashboard_data.php の rareEventDisplay）。
//   none → 「なし」、flag_only → 「あり（人数は非表示）」（人数も件数も出さない）、count → 件数
// 知らない値を「なし」にすると、あるものを無いと見せてしまうので "—" にする
export function rareEventText(display, count) {
  if (display === "none") return "なし";
  if (display === "flag_only") return "あり（人数は非表示）";
  if (display === "count") return `${count ?? 0}件`;
  return "—";
}
