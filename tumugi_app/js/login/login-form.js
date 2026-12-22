// =========================================
// js/login/login-form.js
// ログインのフォーム：社員IDとパスワードでログインし（1段目）、つむぎの記憶の鍵を作って、チャットに入る。
//   - 仮のパスワードでログインしたときは、チャットに入る前に、新しいパスワードを決めてもらう（2段目）
//   - ボタンとキーの登録は、入り口の js/login/page.js が行う
// =========================================

import * as Auth from "../shared/auth.js";
import * as Password from "../shared/password.js";

// -----------------------------------------
// ログインの1段目：社員IDとパスワードでログインする
// -----------------------------------------

// 「ログイン」：入力を確かめて login.php に送り、ログインの情報を保存して、チャットに入る。
// 仮のパスワードでログインしたときは、チャットに入らずに2段目を出す
export async function submitLogin() {
  const errorEl = document.getElementById("loginError");
  const btn     = document.getElementById("loginSubmitBtn");

  // 送っているあいだは、Enter キーでも二重に送らない（パスワードの間違いが、2回に数えられてしまうため）
  if (btn?.disabled) return;

  const credentials = readLoginInputs(errorEl);
  if (!credentials) return;

  setLoginButtonBusy(btn, true);
  const res = await window.electronAPI.netServer({
    path: "/login.php",
    method: "POST",
    body: { employee_code: credentials.employeeCode, password: credentials.password },
  });

  const loginResponse = readLoginResponse(res, errorEl);
  if (!loginResponse) {
    setLoginButtonBusy(btn, false);
    return;
  }

  await Auth.saveAuth(loginResponse);

  // 仮のパスワードでのログインは、ここで新しいパスワードを決めてもらう（2段目）。
  // 仮のパスワードから記憶の鍵は作らない（新しいパスワードが決まってから作る）
  if (loginResponse.must_change_password === true) {
    setLoginButtonBusy(btn, false);
    showPasswordChangeStep(credentials.password, loginResponse.employee_id);
    return;
  }

  await unlockMemoryAndEnterChat(loginResponse.employee_id, credentials.password);
}

// 1段目の入力を読み、{ employeeCode, password } を返す。どちらかが空なら、理由を出して null を返す
function readLoginInputs(errorEl) {
  const employeeCodeInput = document.getElementById("loginEmployeeCode");
  const passwordInput     = document.getElementById("loginPassword");

  // 社員IDは、全角の英数字・ハイフン・アンダーバー・空白を半角に直してから（NFKC）、前後の空白を除いて送る。
  // 日本語入力のままで打っても、ログインできるように。パスワードは、打ったとおりに送る（直すと、別のパスワードになるため）
  const employeeCode = employeeCodeInput?.value.normalize("NFKC").trim();
  const password     = passwordInput?.value ?? "";

  if (errorEl) errorEl.textContent = "";

  if (!employeeCode || !password) {
    if (errorEl) errorEl.textContent = "社員IDとパスワードを入力してください";
    return null;
  }
  return { employeeCode, password };
}

// login.php の返事が使えるなら、その中身（res.data）を返す。使えなければ、理由を出して null を返す
function readLoginResponse(res, errorEl) {
  if (!res.ok) {
    if (errorEl) {
      errorEl.textContent = res.reason === "connection_refused"
        ? "サーバーに接続できませんでした。サーバーが起動しているか確認してください"
        : (res.data?.error || "ログインに失敗しました");
    }
    return null;
  }

  const loginResponse = res.data;

  // 期限（秒数）が正の数でなければ、ログインを失敗として扱い、何も保存しない
  if (!Number.isFinite(loginResponse?.expires_in) || loginResponse.expires_in <= 0) {
    if (errorEl) errorEl.textContent = "ログインに失敗しました";
    return null;
  }
  return loginResponse;
}

// 「ログイン」のボタン：送っているあいだは押せなくして「ログイン中…」にし、終わったら戻す
function setLoginButtonBusy(btn, isBusy) {
  if (!btn) return;
  btn.disabled = isBusy;
  btn.textContent = isBusy ? "ログイン中…" : "ログイン";
}

// -----------------------------------------
// ログインの2段目：新しいパスワードを決める
// 仮のパスワードでログインした社員は、サーバーで「パスワードを変えるまで、ほかの操作はできない」ようにされている
// （tumugi_server/includes/db.php の verifyToken）。ここで change_password.php を呼んで新しいパスワードに変えてから、チャットに入る。
// -----------------------------------------

// 仮のパスワードと社員の id は、この2段目のあいだだけ持つ。
// 終わったら（変えられた・ログインが切れていた・キャンセル）必ず消す
let pendingTemporaryPassword = null;
let pendingEmployeeId        = null;

// 2段目を出す
function showPasswordChangeStep(temporaryPassword, employeeId) {
  pendingTemporaryPassword = temporaryPassword;
  pendingEmployeeId        = employeeId;

  const loginStep     = document.getElementById("loginStep");
  const changeStep    = document.getElementById("passwordChangeStep");
  const passwordInput = document.getElementById("loginPassword");
  const errorEl       = document.getElementById("firstPasswordError");
  const btn           = document.getElementById("firstPasswordSubmitBtn");
  const newInput      = document.getElementById("firstNewPassword");
  const confirmInput  = document.getElementById("firstConfirmPassword");

  // 1段目に打ったパスワードは、画面に残さない
  if (passwordInput) passwordInput.value = "";
  if (newInput) newInput.value = "";
  if (confirmInput) confirmInput.value = "";
  if (errorEl) errorEl.textContent = "";
  setChangeButtonBusy(btn, false);

  if (loginStep) loginStep.hidden = true;
  if (changeStep) changeStep.hidden = false;
  if (newInput) newInput.focus();
}

// 「変更して始める」：新しいパスワードを確かめて送り、変えられたら、新しいパスワードから記憶の鍵を作ってチャットに入る
export async function submitPasswordChangeStep() {
  const temporaryPassword = pendingTemporaryPassword;
  const employeeId        = pendingEmployeeId;
  if (temporaryPassword === null) return; // 2段目が出ていない

  const errorEl = document.getElementById("firstPasswordError");
  const btn     = document.getElementById("firstPasswordSubmitBtn");

  // 送っているあいだは、Enter キーでも二重に送らない
  if (btn?.disabled) return;

  const newPassword = readNewPassword(temporaryPassword, errorEl);
  if (newPassword === null) return;

  // 二重に送らないよう、最初の await より前にボタンを押せなくする
  setChangeButtonBusy(btn, true);

  try {
    const isChanged = await requestTemporaryPasswordChange(temporaryPassword, newPassword, errorEl);
    if (!isChanged) return;

    // 変えられた。仮のパスワードは使い終わったので消し、新しいパスワードから記憶の鍵を作ってチャットへ
    endPasswordChangeStep();
    await unlockMemoryAndEnterChat(employeeId, newPassword);
  } finally {
    // 2段目がまだ続いているとき（失敗したとき）だけ、ボタンを元に戻す。
    // 変えられた・ログインが切れていた・キャンセルのときは、2段目を終えているので、ボタンは「変更中…」のまま
    // （それぞれ、チャットの画面に移る・1段目に戻って2段目が隠れる・ログインの画面を読み直す）。
    // 次に2段目を出すときは、showPasswordChangeStep が戻す
    if (pendingTemporaryPassword !== null && btn) setChangeButtonBusy(btn, false);
  }
}

// 2段目の入力を確かめ、通れば新しいパスワードを返す。通らなければ、理由を出して null を返す
function readNewPassword(temporaryPassword, errorEl) {
  const newPassword     = document.getElementById("firstNewPassword")?.value ?? "";
  const confirmPassword = document.getElementById("firstConfirmPassword")?.value ?? "";

  if (errorEl) errorEl.textContent = "";

  const validation = Password.validateNewPassword({ current: temporaryPassword, next: newPassword, confirm: confirmPassword });
  if (!validation.ok) {
    if (errorEl) errorEl.textContent = validation.message;
    return null;
  }
  return newPassword;
}

// サーバーで、仮のパスワードを新しいパスワードに変える。変わったら true を返す。
// ログインが切れていたら1段目に戻し、ほかの失敗は理由を出して、false を返す。
// 返事を待っているあいだにキャンセルされていたら、何もせずに false を返す
async function requestTemporaryPasswordChange(temporaryPassword, newPassword, errorEl) {
  const token = await Auth.getStoredToken();
  if (!token) {
    // トークンが期限切れ（または消えている）
    await Auth.clearAuth();
    returnToLoginStep("もう一度ログインしてください");
    return false;
  }

  const res = await window.electronAPI.netServer({
    path: "/change_password.php",
    method: "POST",
    body: { current_password: temporaryPassword, new_password: newPassword },
    token,
  });

  // 返事を待っているあいだに「キャンセル」が押されていたら、何もしない
  if (pendingTemporaryPassword === null) return false;
  if (res.ok) return true;

  if (res.status === 401) {
    // サーバー側でトークンが無効になっている。保存したものも消して、1段目からやり直す
    await Auth.clearAuth();
    returnToLoginStep("もう一度ログインしてください");
    return false;
  }
  if (errorEl) {
    errorEl.textContent = res.reason === "connection_refused"
      ? "サーバーに接続できませんでした。サーバーが起動しているか確認してください"
      : (res.data?.error || "パスワードを変更できませんでした");
  }
  return false;
}

// 「変更して始める」のボタン：送っているあいだは押せなくして「変更中…」にし、終わったら戻す
function setChangeButtonBusy(btn, isBusy) {
  if (!btn) return;
  btn.disabled = isBusy;
  btn.textContent = isBusy ? "変更中…" : "変更して始める";
}

// 「キャンセル」：サーバーのトークンを消してログイン画面に戻る（Auth.logout() が画面を読み直す）
export function cancelPasswordChangeStep() {
  endPasswordChangeStep();
  return Auth.logout();
}

// 1段目に戻す。message があれば、ログインの下にエラーとして出す
function returnToLoginStep(message) {
  endPasswordChangeStep();

  const loginStep     = document.getElementById("loginStep");
  const changeStep    = document.getElementById("passwordChangeStep");
  const errorEl       = document.getElementById("loginError");
  const loginBtn      = document.getElementById("loginSubmitBtn");
  const passwordInput = document.getElementById("loginPassword");

  const firstError = document.getElementById("firstPasswordError");
  if (firstError) firstError.textContent = "";
  if (changeStep) changeStep.hidden = true;
  if (loginStep) loginStep.hidden = false;
  if (errorEl) errorEl.textContent = message || "";
  setLoginButtonBusy(loginBtn, false);
  if (passwordInput) {
    passwordInput.value = "";
    passwordInput.focus();
  }
}

// 2段目を終える：持っている値と、入力欄の中身を消す
function endPasswordChangeStep() {
  pendingTemporaryPassword = null;
  pendingEmployeeId        = null;
  for (const id of ["firstNewPassword", "firstConfirmPassword"]) {
    const input = document.getElementById(id);
    if (input) input.value = "";
  }
}

// -----------------------------------------
// チャットに入る（1段目と2段目の、最後の手順）
// -----------------------------------------

// つむぎの記憶の鍵を、パスワードから作ってから（main/memory-ipc.js・main/memory-crypto.js）、チャットの画面に移る。
// 鍵を作れなくても会話はできるので、チャットには入る（その場合、記憶は読み書きされない）
async function unlockMemoryAndEnterChat(employeeId, password) {
  try {
    await window.electronAPI.memoryUnlock(employeeId, password);
  } catch (err) {
    console.warn("[Memory] 記憶の鍵を作れませんでした:", err.message);
  }
  window.electronAPI.loginSuccess();
}
