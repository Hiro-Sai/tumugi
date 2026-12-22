// =========================================
// js/shared/auth.js
// ログインの情報（トークン・社員の id・部署・管理者か・期限）を、保存の IPC（preload.js の window.electronAPI.storeGet など）で読み書きする。
//   - ログインの情報は、main 側のメモリ（main/store-ipc.js）にだけ置き、ディスクには書かない（アプリを閉じると消える）
//   - 保存するのは、ログインのフォーム（js/login/login-form.js）だけ。読む・消すのは、3つの画面
//   - キーを足すときは、main/ipc-guard.js の STORE_KEYS と SESSION_KEYS にも足す（足し忘れると、test/ipc-guard.test.js が落ちる）
// =========================================

const AUTH_TOKEN_KEY      = "auth_token";
const AUTH_DEPARTMENT_KEY = "auth_department";
const AUTH_EXPIRES_KEY    = "auth_expires_at";
const AUTH_IS_ADMIN_KEY   = "auth_is_admin";

// 社員の id は、js/chat/emotion-log.js も読む（感情ログの同意を、社員ごとに持つため）
export const AUTH_EMPLOYEE_KEY = "auth_employee_id";

// -----------------------------------------
// 保存する（ログインしたとき）
// -----------------------------------------

// login.php の返事から、ログインの情報を保存する。
// 期限は、サーバーの時刻ではなく、この PC の時計で数える（getStoredToken と同じ時計になる）
export async function saveAuth(loginResponse) {
  await window.electronAPI.storeSet(AUTH_TOKEN_KEY, loginResponse.token);
  await window.electronAPI.storeSet(AUTH_EMPLOYEE_KEY, loginResponse.employee_id);
  await window.electronAPI.storeSet(AUTH_DEPARTMENT_KEY, loginResponse.department);
  await window.electronAPI.storeSet(AUTH_IS_ADMIN_KEY, !!loginResponse.is_admin);
  await window.electronAPI.storeSet(
    AUTH_EXPIRES_KEY,
    new Date(Date.now() + loginResponse.expires_in * 1000).toISOString()
  );
}

// -----------------------------------------
// 読む・消す（3つの画面が使う）
// -----------------------------------------

// 保存したトークンを返す。ないときと、期限が切れているときは null
export async function getStoredToken() {
  const token     = await window.electronAPI.storeGet(AUTH_TOKEN_KEY);
  const expiresAt = await window.electronAPI.storeGet(AUTH_EXPIRES_KEY);

  if (!token || !expiresAt) return null;

  const expiresDate = new Date(expiresAt);
  if (Number.isNaN(expiresDate.getTime()) || expiresDate.getTime() <= Date.now()) {
    return null;
  }
  return token;
}

// 管理者のボタンを出すかを決めるためだけの値を返す。管理者かの本当の確かめは、サーバー
// （tumugi_server/includes/admin_guard.php の requireAdmin）が DB を見て行うので、この値は守りにはならない
export async function getStoredIsAdmin() {
  const isAdmin = await window.electronAPI.storeGet(AUTH_IS_ADMIN_KEY);
  return !!isAdmin;
}

export async function clearAuth() {
  await window.electronAPI.storeDelete(AUTH_TOKEN_KEY);
  await window.electronAPI.storeDelete(AUTH_EMPLOYEE_KEY);
  await window.electronAPI.storeDelete(AUTH_DEPARTMENT_KEY);
  await window.electronAPI.storeDelete(AUTH_IS_ADMIN_KEY);
  await window.electronAPI.storeDelete(AUTH_EXPIRES_KEY);
}

// トークンを返す。ないとき（期限切れも）は、ログインの情報を消してログインの画面に戻し、null を返す
export async function requireAuthOrRedirect() {
  const token = await getStoredToken();
  if (!token) {
    await clearAuth();
    window.electronAPI.logout();
    return null;
  }
  return token;
}

// サーバーにトークンを無効にしてもらい（返事は待たない）、ログインの情報を消して、ログインの画面に戻る
export async function logout() {
  // 期限切れのトークンでも送るので、getStoredToken ではなく保存値を直接読む
  const token = await window.electronAPI.storeGet(AUTH_TOKEN_KEY);
  if (token) {
    // 返事は待たない（await しない）。中継は main 側で動くので、画面がログイン画面に
    // 切り替わっても送信は最後まで続く。サーバーが落ちていても、ログアウトはすぐ終わる
    // （その場合、サーバーのトークンは期限まで残る）
    window.electronAPI.netServer({ path: "/logout.php", method: "POST", token }).catch(() => {});
  }
  await clearAuth();
  window.electronAPI.logout();
}
