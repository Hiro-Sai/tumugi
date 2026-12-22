// =========================================
// main/ipc-guard.js
// 画面から来た IPC を受けてよいかの確かめ。
//   - 送り主が、アプリの画面か（isTrustedSender。すべての IPC で確かめる）
//   - 保存の IPC（store:*）のキーが、使ってよいものか（STORE_KEYS）、メモリにだけ置くものか（SESSION_KEYS）
// Electron に依存しない関数だけを置く（テストから、そのまま呼べるように）。
// =========================================
const { isAllowedNavigation } = require("./net-policy");

// ログインの情報のキー（js/shared/auth.js の AUTH_*_KEY）。値は、ディスクに保存せず、main/store-ipc.js のメモリにだけ置く。
// ログインの情報のキーを足すときは、下の STORE_KEYS ではなく、ここに足す（STORE_KEYS には、自動で入る）。
// STORE_KEYS に直に足すと、その値がディスクに書かれてしまう（test/ipc-guard.test.js が落ちる）。
const SESSION_KEYS = Object.freeze([
  "auth_token",
  "auth_employee_id",
  "auth_department",
  "auth_expires_at",
  "auth_is_admin",
]);

// 保存の IPC で、画面側が読み書きしてよいキー。ログインの情報と、感情ログを送ることへの同意（js/chat/emotion-log.js の CONSENT_MAP_KEY）。
// ここにないキーは断るので、ディスクに保存するキーを足すときは、ここにも足す（忘れると、test/ipc-guard.test.js が落ちる）。
// 社員ごとの記憶（memory_<社員の id>）は入れない。記憶は memory:* の IPC だけが、ログインした社員の分を扱う。
const STORE_KEYS = Object.freeze([...SESSION_KEYS, "emotion_consent_map"]);

// 保存の IPC で通すキーか。文字でないもの（配列や、toString を持つオブジェクトなど）は、通さない
function isAllowedStoreKey(key) {
  return typeof key === "string" && STORE_KEYS.includes(key);
}

// ディスクに保存せず、メモリにだけ置くキーか
function isSessionKey(key) {
  return typeof key === "string" && SESSION_KEYS.includes(key);
}

// IPC の送り主が、アプリの中の画面（アプリのフォルダの HTML を開いた、いちばん外の枠）か。
// HTML の中の枠（iframe）と、アプリの外の画面は、false になる。
// 送り主の枠（event.senderFrame）は、もうないときは null になり、消えたあとに url などを読むと例外になることもある。
// どちらも false にする（例外は投げない）
function isTrustedSender(event, appDir) {
  try {
    const frame = event?.senderFrame;
    return !!frame && frame.parent === null && isAllowedNavigation(frame.url, appDir);
  } catch {
    return false;
  }
}

module.exports = { STORE_KEYS, SESSION_KEYS, isAllowedStoreKey, isSessionKey, isTrustedSender };
