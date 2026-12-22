// =========================================
// main/leftover-auth.js
// 起動のときに、前の版が保存のファイルに残したログインの情報を片付ける。
// 前の版は、ログインの情報を保存のファイルに書いていたので、ログアウトせずに閉じると、そのまま残っている。
//   - 保存のファイルから消し、トークンが残っていれば、サーバーにも送って無効にする（画面のログアウトと同じ形）
//   - サーバーに接続できないときは、消すだけになる（サーバーのトークンは、期限の24時間で切れる）
//   - トークンの値は、ログに出さない
// =========================================
const { store, runInStoreQueue, unwrapValue } = require("./encrypted-store");
const { SESSION_KEYS } = require("./ipc-guard");
const { requestServer } = require("./relay-ipc");

// 前の版がトークンを書いたキー（今の js/shared/auth.js の AUTH_TOKEN_KEY と同じ名前）
const LEFTOVER_TOKEN_KEY = "auth_token";

async function clearLeftoverAuth() {
  const leftoverToken = await runInStoreQueue(takeLeftoverToken);
  if (typeof leftoverToken !== "string" || leftoverToken === "") return;

  const res = await requestServer({ path: "/logout.php", method: "POST", token: leftoverToken });
  if (res.ok) {
    console.warn("[Auth] 残っていたトークンを、サーバーでも無効にしました");
  } else {
    console.warn("[Auth] 残っていたトークンを、サーバーで無効にできませんでした（期限の24時間で切れます）:",
      res.status ? `${res.reason} ${res.status}` : res.reason);
  }
}

// 残っていたログインの情報を、保存のファイルから消して、トークンを返す。何も残っていなければ undefined。
// 保存のファイルを読み書きするので、順番待ち（runInStoreQueue）の中で呼ぶ
async function takeLeftoverToken() {
  // ないキーは消さない（electron-store は、消すたびにファイルを書き直すため）
  const leftoverKeys = SESSION_KEYS.filter((key) => store.has(key));
  if (leftoverKeys.length === 0) return undefined;
  const token = await unwrapValue(store.get(LEFTOVER_TOKEN_KEY));
  for (const key of leftoverKeys) store.delete(key);
  console.warn("[Auth] 前の版が保存のファイルに残したログインの情報を消しました");
  return token;
}

module.exports = { clearLeftoverAuth };
