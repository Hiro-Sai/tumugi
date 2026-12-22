// =========================================
// js/admin/employee-server.js
// 「社員」のタブから、サーバー（tumugi_server/api/admin_employee*.php）を呼ぶ。失敗した返事は、画面に出す文章にする。
// =========================================

import * as Auth from "../shared/auth.js";

const NO_CONNECTION_MESSAGE = "サーバーに接続できませんでした";
export const FAILED_MESSAGE = "操作できませんでした。もう一度お試しください";

// -----------------------------------------
// サーバーとのやりとり
// -----------------------------------------

// サーバーを呼び、返事を返す（形は main/safe-fetch.js の safeFetch と同じ。成功は { ok: true, status, data }）。
// 期限切れなどでトークンがないときは、ログイン画面に戻して { ok: false, loggedOut: true } を返す。
// 例外は投げない（途中で例外が出たときは { ok: false, reason: "unknown" }）
export async function callServer(path, method, body) {
  try {
    const token = await Auth.requireAuthOrRedirect();
    if (!token) return { ok: false, loggedOut: true };
    return await window.electronAPI.netServer({ path, method, body, token });
  } catch {
    return { ok: false, reason: "unknown" };
  }
}

// 失敗した返事を、画面に出す文章にする（右の欄の知らせと、左の一覧を読めなかった理由に使う）。
// ログイン画面に戻すときは null を返す（トークンがなかったときと、401 のとき。401 のときは、ここでログアウトする）
export async function explainFailure(res) {
  if (res.loggedOut) return null;
  if (res.status === 401) {
    await Auth.logout();
    return null;
  }
  if (res.reason === "connection_refused") return NO_CONNECTION_MESSAGE;
  // DB のデッドロックなどで JSON ではない 500 が返ると、data は null になる
  const text = res.data && typeof res.data.error === "string" ? res.data.error : "";
  return text || FAILED_MESSAGE;
}
