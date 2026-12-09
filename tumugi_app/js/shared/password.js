// =========================================
// js/shared/password.js
// 「設定」でパスワードを変えるときの、入力の確かめ。
// 画面（import で読み込む）と、単体テスト（test/password.test.js）の両方から使う。
//
// サーバー（tumugi_server/api/change_password.php）も同じ決まりで確かめる。ここで先に確かめるのは、
// 送る前に理由を出すため（サーバーの確かめを省くためではない）。
//   - 文字数は、絵文字なども1文字と数える（サーバーは mb_strlen）
//   - 72バイトまで：bcrypt は72バイトを超えた分を無視するため（サーバーは strlen）
// =========================================

export const MIN_CHARS = 8;
export const MAX_BYTES = 72;

// 決まりは上から順に確かめ、最初に当てはまったものだけを返す
export function validateNewPassword({ current, next, confirm } = {}) {
  const cur = String(current ?? "");
  const nxt = String(next ?? "");
  const again = String(confirm ?? "");

  if (cur === "") return { ok: false, message: "現在のパスワードを入力してください" };
  if (Array.from(nxt).length < MIN_CHARS) return { ok: false, message: "新しいパスワードは8文字以上にしてください" };
  if (new TextEncoder().encode(nxt).length > MAX_BYTES) {
    return { ok: false, message: "新しいパスワードが長すぎます（72バイトまで。全角なら24文字程度）" };
  }
  if (nxt === cur) return { ok: false, message: "現在と同じパスワードにはできません" };
  if (nxt !== again) return { ok: false, message: "新しいパスワード（確認）が一致しません" };
  return { ok: true };
}
