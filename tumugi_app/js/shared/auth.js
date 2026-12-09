// =========================================
// js/shared/auth.js
// トークン管理（preload.js の window.electronAPI の保存の IPC 経由。
// ログインの情報は、main.js のメモリにだけ置き、ディスクには保存しない。アプリを閉じると消える。レビューの B9）
// サーバー通信はすべて window.electronAPI.netServer() 経由（main.js側で固定URLに限定）
// ログインの画面の処理（フォームの送信・新しいパスワードを決める2段目・先読み）は js/login/page.js にある。
// =========================================

export const AUTH_TOKEN_KEY      = "auth_token";
export const AUTH_EMPLOYEE_KEY   = "auth_employee_id";
export const AUTH_DEPARTMENT_KEY = "auth_department";
export const AUTH_EXPIRES_KEY    = "auth_expires_at";
export const AUTH_IS_ADMIN_KEY   = "auth_is_admin";

// =========================
// 共通ヘルパー（3つの画面から import で使う）
// =========================

export async function getStoredToken() {
  const token     = await window.electronAPI.storeGet(AUTH_TOKEN_KEY);
  const expiresAt = await window.electronAPI.storeGet(AUTH_EXPIRES_KEY);

  if (!token || !expiresAt) return null;

  const expiresDate = new Date(expiresAt.replace(" ", "T"));
  if (Number.isNaN(expiresDate.getTime()) || expiresDate.getTime() <= Date.now()) {
    return null;
  }
  return token;
}

// UI表示切替（管理者ボタンの表示/非表示）専用のヒント値。
// 実際の認可はサーバー側（requireAdmin()。includes/admin_guard.php）のDB照会で行われるため、
// この値はセキュリティ境界ではない。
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

export async function requireAuthOrRedirect() {
  const token = await getStoredToken();
  if (!token) {
    await clearAuth();
    window.electronAPI.logout();
    return null;
  }
  return token;
}

export async function logout() {
  // 期限切れのトークンでも送るので、getStoredToken ではなく保存値を直接読む
  const token = await window.electronAPI.storeGet(AUTH_TOKEN_KEY);
  if (token) {
    // 返事は待たない（await しない）。中継は main.js で動くので、画面がログイン画面に
    // 切り替わっても送信は最後まで続く。サーバーが落ちていても、ログアウトはすぐ終わる
    // （その場合、サーバーのトークンは期限まで残る）
    window.electronAPI.netServer({ path: "/logout.php", method: "POST", token }).catch(() => {});
  }
  await clearAuth();
  window.electronAPI.logout();
}
