// =========================================
// js/shared/password.js
// パスワードを変えるときの、入力の確かめ。
// 使う場面は2つ：「設定」の窓と、仮のパスワードでログインしたときの2段目（新しいパスワードを決める所）。
// 画面（import で読み込む）と、テスト（test/password.test.js・test/server-rules.test.js）から使う。
//
// サーバー（tumugi_server/api/change_password.php）も同じ決まりで確かめる。ここで先に確かめるのは、
// 送る前に理由を出すため（サーバーの確かめを省くためではない）。
//   - 文字数は、絵文字なども1文字と数える（サーバーは mb_strlen）
//   - 72バイトまで：bcrypt は72バイトを超えた分を無視するため（サーバーは strlen）
// =========================================

export const MIN_CHARS = 8;
export const MAX_BYTES = 72;

// 決まりは上から順に確かめ、最初に当てはまったものだけを返す。
// 通れば { ok: true }、通らなければ { ok: false, message }（message は画面に出す理由）。
export function validateNewPassword({ current, next, confirm } = {}) {
  const currentPassword = String(current ?? "");
  const newPassword = String(next ?? "");
  const confirmPassword = String(confirm ?? "");

  if (currentPassword === "") return { ok: false, message: "現在のパスワードを入力してください" };
  if (Array.from(newPassword).length < MIN_CHARS) return { ok: false, message: "新しいパスワードは8文字以上にしてください" };
  if (new TextEncoder().encode(newPassword).length > MAX_BYTES) {
    return { ok: false, message: "新しいパスワードが長すぎます（72バイトまで。全角なら24文字程度）" };
  }
  if (newPassword === currentPassword) return { ok: false, message: "現在と同じパスワードにはできません" };
  if (newPassword !== confirmPassword) return { ok: false, message: "新しいパスワード（確認）が一致しません" };
  return { ok: true };
}
