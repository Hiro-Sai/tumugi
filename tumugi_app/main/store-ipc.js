// =========================================
// main/store-ipc.js
// 保存の IPC（store:get・store:set・store:delete）：画面が、決まったキーの値だけを読み書きする。
//   - 使ってよいキーは、main/ipc-guard.js の STORE_KEYS だけ。社員ごとの記憶（memory_<社員の id>）などは読み書きさせない
//     （記憶は、main/memory-ipc.js だけが扱う）
//   - ログインの情報（SESSION_KEYS。トークン・社員の id など）は、ディスクに保存せず、このファイルのメモリにだけ置く
// =========================================
const { store, runInStoreQueue, wrapValue, unwrapValue } = require("./encrypted-store");
const { isAllowedStoreKey, isSessionKey } = require("./ipc-guard");
const { handleIpc } = require("./ipc-register");

// ログインの情報。アプリを閉じると消えるので、ログアウトせずに閉じても、トークンが保存のファイルに残らない。
// 前の版が保存のファイルに残した分は、起動のときに消す（main/leftover-auth.js）
const sessionValues = new Map();

// 使ってよいキーでなければ、例外にする（画面側の invoke も失敗する）。
// 例外の文には、キーの名前を40文字まで入れる（キーの名前は、秘密の値ではない）
function checkStoreKey(channel, key) {
  if (isAllowedStoreKey(key)) return;
  const shownKey = typeof key === "string" ? JSON.stringify(key.slice(0, 40)) : typeof key;
  throw new Error(`[ipc] 保存の IPC で、許可していないキーを断りました: ${channel} ${shownKey}`);
}

// 次の3つは、ログインの情報なら、順番待ち（runInStoreQueue）に入れずに、メモリだけですぐ終える

function getStoreValue(key) {
  checkStoreKey("store:get", key);
  if (isSessionKey(key)) return sessionValues.get(key);
  return runInStoreQueue(() => unwrapValue(store.get(key)));
}

function setStoreValue(key, value) {
  checkStoreKey("store:set", key);
  if (isSessionKey(key)) {
    sessionValues.set(key, value);
    return true;
  }
  return runInStoreQueue(async () => {
    store.set(key, await wrapValue(value));
    return true;
  });
}

function deleteStoreValue(key) {
  checkStoreKey("store:delete", key);
  if (isSessionKey(key)) {
    sessionValues.delete(key);
    return true;
  }
  return runInStoreQueue(() => {
    store.delete(key);
    return true;
  });
}

// ログインの情報を全部消す（ログアウトのとき。main/login-ipc.js）
function clearSessionValues() {
  sessionValues.clear();
}

function registerStoreIpc() {
  handleIpc("store:get", (event, key) => getStoreValue(key));
  handleIpc("store:set", (event, key, value) => setStoreValue(key, value));
  handleIpc("store:delete", (event, key) => deleteStoreValue(key));
}

module.exports = { clearSessionValues, registerStoreIpc };
