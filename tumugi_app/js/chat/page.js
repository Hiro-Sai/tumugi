// =========================================
// js/chat/page.js
// 会話の画面（index.html）の入り口：読み込んだときに動くもの（ボタンなどの登録、まばたき、起動のときの処理）は、ここにだけ置く。
//   - ほかの js/chat のファイルは、関数と定数を出すだけ（読み込む順番で動きが変わらないように）
//   - 起動のときは、ログインを確かめ、この社員の記憶を読み込み、つむぎの準備を確かめてから、
//     同意の窓・「はじめに」の窓・あいさつのどれかに進む（js/chat/welcome.js）
// =========================================
import * as Auth from "../shared/auth.js";
import * as ChatView from "./chat-view.js";
import * as Connections from "./connections.js";
import * as CreditDialog from "./credit-dialog.js";
import * as DialogFocus from "./dialog-focus.js";
import * as EmotionLog from "./emotion-log.js";
import * as Face from "./face.js";
import * as Input from "./input.js";
import * as Memory from "./memory.js";
import * as MemoryDialog from "./memory-dialog.js";
import * as Notices from "./notices.js";
import * as SettingsDialog from "./settings-dialog.js";
import * as Status from "./status.js";
import * as Turn from "./turn.js";
import * as Welcome from "./welcome.js";

// -----------------------------------------
// 読み込んだときに始めるもの
// -----------------------------------------

// 重ねる窓のキーボード操作（Tab で窓の中を回り、Esc で閉じる。js/chat/dialog-focus.js）。
// dialog-focus.js は自分では登録しないので、ここで1回だけ登録する
document.addEventListener("keydown", DialogFocus.onKeydown);

// 口パク用の絵を先に読み込み、まばたきを始める（js/chat/face.js）
Face.preloadTalkImages();
Face.startBlinking();

// 記憶の窓の一覧の保存・削除ボタン（js/chat/memory-dialog.js の onMemoryListClick）。行は作り直すので、document で受け取る
document.addEventListener("click", MemoryDialog.onMemoryListClick);

// -----------------------------------------
// 管理者ボタン
// 出すのは管理者のときだけ。is_admin は、ログインのときに login.php が返したもの（js/shared/auth.js の saveAuth が残し、Auth.getStoredIsAdmin で読む）。
// これは見た目だけで、本当に管理者かは、管理の画面が呼ぶ API（dashboard_data.php など）が DB で確かめる。
// -----------------------------------------

async function applyAdminNavVisibility() {
  const isAdmin  = await Auth.getStoredIsAdmin();
  const adminBtn = document.getElementById("adminNavBtn");
  if (adminBtn) adminBtn.style.display = isAdmin ? "" : "none";
}

// -----------------------------------------
// ボタンなどの登録
// CSP（script-src 'self'）で HTML の onclick が動かないため、ここでまとめて登録する。キーは index.html の要素の id。
// -----------------------------------------

const CLICK_HANDLERS = {
  adminNavBtn:      () => window.electronAPI.openAdmin(), // 別のウィンドウで開く（ページを移ると会話が消えるため）
  memoryBtn:        MemoryDialog.openMemoryModal,
  privacyBtn:       SettingsDialog.openSettingsModal,
  promiseDetailBtn: SettingsDialog.openSettingsModal, // 「詳細」も、設定の窓（送信の状態と説明がある）を開く
  logoutBtn:        Notices.logoutAndClearNotices,
  sessionExpiredBtn: Notices.logoutAndClearNotices, // ログインの期限が切れたときの知らせ。ログアウトのボタンと同じ
  noticeConfirmBtn: Notices.confirmNotices,
  creditBtn:        CreditDialog.openCreditModal,
  sendBtn:          Turn.sendTextInput,
  memoryCloseBtn:   MemoryDialog.closeMemoryModal,
  memoryResetBtn:   () => MemoryDialog.showResetConfirm(true),
  memoryResetYesBtn: MemoryDialog.resetAllMemory,
  memoryResetNoBtn: () => MemoryDialog.showResetConfirm(false),
  privacyCloseBtn:  SettingsDialog.closeSettingsModal,
  consentToggleBtn: SettingsDialog.toggleEmotionConsent,
  passwordChangeBtn: SettingsDialog.changePassword,
  creditCloseBtn:   CreditDialog.closeCreditModal,
  noticeAgreeBtn:   () => Welcome.handleNoticeConsent(true),
  noticeDeclineBtn: () => Welcome.handleNoticeConsent(false),
  setupSubmitBtn:   Welcome.submitSetup,
  setupSkipBtn:     Welcome.skipSetup,
};

document.addEventListener("DOMContentLoaded", () => {
  for (const [id, handler] of Object.entries(CLICK_HANDLERS)) {
    // どの関数も、引数なしで呼ぶ（click イベントを渡さない）
    document.getElementById(id)?.addEventListener("click", () => handler());
  }
  const textInput = document.getElementById("textInput");
  textInput?.addEventListener("keydown", Turn.onTextInputKeydown);
  textInput?.addEventListener("input", Input.onTextInputChange);

  const headerDate = document.getElementById("headerDate");
  if (headerDate) headerDate.textContent = ChatView.formatHeaderDate(new Date());
  Input.setupStarters();
  Status.updateStatus();
});

// -----------------------------------------
// 起動のとき
// 発言を送れるのは、あいさつの準備ができてから（greetOnLogin が送れるようにする）。
// システムプロンプトは会話のあいだ変えないので、記憶を読み込む前に送ると、記憶なしの会話が最後まで残ってしまう。
// greetOnLogin を呼ぶのは、同意の窓（handleNoticeConsent）・「はじめに」の窓（submitSetup・skipSetup）・ここの4つの道。
// 途中で例外が起きたときは、止めたままにしない。会話は、最初の発言のときに ensureConversation で作られる。
// ログイン画面に移るときは、このページごと入れ替わるので戻さなくてよい。
// -----------------------------------------

window.onload = async () => {
  Input.setButtonBusy(true);

  try {
    const token = await Auth.requireAuthOrRedirect();
    if (!token) return;

    // 会話や「はじめに」の窓の判定より先に、この社員の記憶を読み込んでおく
    await Memory.loadMemoryFromStore();

    await applyAdminNavVisibility();

    // 知らせは、待たずに読みこむ（失敗しても、つむぎの準備・同意の窓の出方は変わらない）
    Notices.loadNoticePanel();

    await Connections.checkConnections();

    const hasDecision = await EmotionLog.hasConsentDecision();
    if (!hasDecision) {
      Welcome.showNoticeModal();
      return;
    }

    if (!Memory.hasSavedMemory()) {
      Welcome.showSetupModal();
    } else {
      Welcome.greetOnLogin();
    }
  } catch (err) {
    console.error("[起動]", err);
    Input.setButtonBusy(false);
  }
};
