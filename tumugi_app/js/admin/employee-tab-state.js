// =========================================
// js/admin/employee-tab-state.js
// 「社員」のタブの状態（場面・選んでいる社員・送っている途中・一覧を一度でも読めたか）と、
// それで決まる、右の欄の外のボタン（「社員を登録」・集計のタブ・「チャットに戻る」）を押せるかと、一覧の見た目。
//   - js/admin/employees.js と、一覧・右の欄・送る流れのファイル（employee-list.js・employee-detail.js・
//     employee-sending.js）が読み書きするので、ここにまとめた
//     （それらのファイルが、たがいに読み合う輪にならないように。js/chat/status.js と同じ考え）
// =========================================

const TAB_LOCKED_MESSAGE = "仮のパスワードの表示を閉じてから切り替えてください";
const BACK_LOCKED_MESSAGE = "仮のパスワードの表示を閉じてから戻ってください";

// 場面・選んでいる社員・送っている途中・一覧を読めたか。いくつものファイルが読み書きするので、
// ほかのファイルは下の関数を通す（syncControls は同じファイルなので、直に読む）
const state = {
  // 右の欄の場面（場面の一覧は js/admin/employees.js の先頭）
  mode: "none",
  // 選んでいる社員ID。登録中・何も選んでいないときは null
  // （「伝えたので閉じる」のあとの読み直しのあいだだけは、場面が none でも入っている）
  selectedCode: null,
  // サーバーに送る操作の途中か（成功したあとに一覧を読み直す操作では、それが終わるまで）
  isSending: false,
  // 一覧を一度でも読めたか（読めるまでは登録を始められない。部署の候補がないため）
  hasLoadedOnce: false,
};

export function getMode() {
  return state.mode;
}

export function setMode(mode) {
  state.mode = mode;
}

export function getSelectedCode() {
  return state.selectedCode;
}

export function setSelectedCode(code) {
  state.selectedCode = code;
}

export function isSending() {
  return state.isSending;
}

export function setSending(value) {
  state.isSending = value;
}

export function setLoadedOnce() {
  state.hasLoadedOnce = true;
}

// 「社員を登録」・集計のタブ・「チャットに戻る」を押せるかと、一覧の見た目（locked）を、今の状態に合わせる。
// 送っている途中と、仮のパスワードの表示中は、右の欄を替えたり隠したりさせず、ウィンドウも閉じさせない（仮のパスワードは二度と出せないため）。
// （ウィンドウの × は止めていない。beforeunload で止めると、ウィンドウを閉じられなくなるため）
export function syncControls() {
  const newBtn = document.getElementById("employeeNewBtn");
  const summaryTabBtn = document.getElementById("tabSummaryBtn");
  const backBtn = document.getElementById("adminBackBtn");
  const listEl = document.getElementById("employeeList");
  const isPasswordShown = state.mode === "password";
  newBtn.disabled = !state.hasLoadedOnce || state.isSending || isPasswordShown;
  summaryTabBtn.disabled = state.isSending || isPasswordShown;
  summaryTabBtn.title = isPasswordShown ? TAB_LOCKED_MESSAGE : "";
  backBtn.disabled = state.isSending || isPasswordShown;
  backBtn.title = isPasswordShown ? BACK_LOCKED_MESSAGE : "";
  listEl.classList.toggle("locked", isPasswordShown);
}
