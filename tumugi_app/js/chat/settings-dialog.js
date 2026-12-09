// =========================================
// js/chat/settings-dialog.js
// 設定の窓：感情ログを送ることへの同意の確認・取り消しと、パスワードの変更。知らせの履歴も出す（js/chat/notices.js）。
//   - 展示モードでは、パスワードの変更と知らせの履歴を出さない
//   - 窓の id（promptModal）と、結果の欄の CSS の名前（model-check-result）は、前にプロンプトとモデルを設定する窓だったころの名残
//     （HTML と CSS の名前は変えない）
// =========================================
import * as Auth from "../shared/auth.js";
import * as DialogFocus from "./dialog-focus.js";
import * as EmotionLog from "./emotion-log.js";
import * as Input from "./input.js";
import * as Notices from "./notices.js";
import * as Password from "../shared/password.js";

// -----------------------------------------
// 窓の開け閉め
// -----------------------------------------

// 開くたびに、同意の状態と知らせの履歴を読み直し、パスワードの欄を空にする
export async function openSettingsModal() {
  refreshConsentStatus();
  // 展示モードでは、パスワードの変更欄を出さない（来場者が共用のアカウントのパスワードを変えられないように）
  const passwordBlock = document.getElementById("passwordSettingBlock");
  const historyBlock  = document.getElementById("noticeHistoryBlock");
  const isExhibit = await window.electronAPI.isExhibitMode().catch(() => true);
  if (passwordBlock) passwordBlock.style.display = isExhibit ? "none" : "";
  // 知らせの履歴の欄も、展示モードでは出さない（API も呼ばない）
  if (historyBlock) historyBlock.style.display = isExhibit ? "none" : "";
  clearPasswordInputs();
  showPasswordChangeResult("");
  const modal = document.getElementById("promptModal");
  if (modal) {
    modal.style.display = "flex";
    DialogFocus.opened(modal, { onEscape: closeSettingsModal });
  }
  if (!isExhibit) Notices.refreshNoticeHistory();
}

export function closeSettingsModal() {
  const modal = document.getElementById("promptModal");
  if (!modal) return;
  DialogFocus.closing(modal, Input.focusTextInputWhenReady);
  modal.style.display = "none";
}

// -----------------------------------------
// 感情ログの同意
// -----------------------------------------

// 今の同意の状態を、文とボタンの名前に出す
async function refreshConsentStatus() {
  const statusEl = document.getElementById("consentStatusText");
  const btn = document.getElementById("consentToggleBtn");
  if (!statusEl || !btn) return;

  const isConsented = await EmotionLog.isEmotionLoggingConsented();
  statusEl.textContent = isConsented
    ? "現在、感情記録を送信しています"
    : "現在、感情記録を送信していません";
  btn.textContent = isConsented ? "送信を停止" : "送信を開始";
}

// 「送信を停止」「送信を開始」：同意を反対にして、出している状態を直す
export async function toggleEmotionConsent() {
  const isConsented = await EmotionLog.isEmotionLoggingConsented();
  await EmotionLog.setConsentForCurrentEmployee(!isConsented);
  await refreshConsentStatus();
}

// -----------------------------------------
// パスワードの変更（change_password.php）
// サーバーで変わったあとに、記憶の鍵を付け替える（逆にすると、サーバーで失敗したときに記憶が読めなくなる）。
// 今のパスワードを間違えたときは 403 が返るので、ログアウトしない（401 のときだけログアウトする）。
// -----------------------------------------

const PASSWORD_INPUT_IDS = ["currentPasswordInput", "newPasswordInput", "confirmPasswordInput"];

function clearPasswordInputs() {
  for (const id of PASSWORD_INPUT_IDS) {
    const input = document.getElementById(id);
    if (input) input.value = "";
  }
}

// kind："ok"（緑）・"ng"（赤）・省略（ふつうの色）
function showPasswordChangeResult(message, kind) {
  const resultEl = document.getElementById("passwordChangeResult");
  if (!resultEl) return;
  resultEl.textContent = message;
  resultEl.className = kind ? `model-check-result ${kind}` : "model-check-result";
}

// 「変更」：入力を確かめ、サーバーで変えてから、記憶の鍵を付け替える
export async function changePassword() {
  const [currentPassword, newPassword, confirmPassword] = PASSWORD_INPUT_IDS.map(id => document.getElementById(id)?.value ?? "");

  const validation = Password.validateNewPassword({ current: currentPassword, next: newPassword, confirm: confirmPassword });
  if (!validation.ok) {
    showPasswordChangeResult(validation.message, "ng");
    return;
  }

  // 二重に送らないよう、最初の await より前にボタンを押せなくする
  const btn = document.getElementById("passwordChangeBtn");
  if (btn) btn.disabled = true;
  showPasswordChangeResult("");

  try {
    const isChanged = await requestPasswordChange(currentPassword, newPassword);
    if (isChanged) await rekeyMemoryAndShowResult(newPassword);
  } finally {
    if (btn) btn.disabled = false;
  }
}

// サーバーでパスワードを変える。変わったら true を返す。
// ログインが切れていればログアウトし、ほかの失敗は理由を窓に出して false を返す
async function requestPasswordChange(currentPassword, newPassword) {
  const token = await Auth.getStoredToken();
  if (!token) {
    await Auth.logout();
    return false;
  }

  const res = await window.electronAPI.netServer({
    path: "/change_password.php",
    method: "POST",
    body: { current_password: currentPassword, new_password: newPassword },
    token,
  });
  if (res.ok) return true;

  if (res.status === 401) {
    await Auth.logout();
    return false;
  }
  showPasswordChangeResult(
    res.reason === "connection_refused"
      ? "サーバーに接続できませんでした"
      : (res.data?.error || "パスワードを変更できませんでした"),
    "ng"
  );
  return false;
}

// 記憶の鍵を新しいパスワードに付け替えて、結果を出す。
// 付け替えられなくても、パスワードは変わっている（次のログインで記憶が消えることがある、と知らせる）
async function rekeyMemoryAndShowResult(newPassword) {
  let isRekeyed = false;
  try {
    isRekeyed = await window.electronAPI.memoryRekey(newPassword);
  } catch (err) {
    console.warn("[Memory] 記憶の鍵を付け替えられませんでした:", err.message);
  }

  clearPasswordInputs();
  if (isRekeyed) {
    showPasswordChangeResult("変更しました。ほかの PC でのログインは切れました", "ok");
  } else {
    showPasswordChangeResult("パスワードは変更しました。記憶の暗号化の鍵を更新できなかったため、次回のログイン時に記憶が削除されることがあります", "ng");
  }
}
