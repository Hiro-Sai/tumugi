// =========================================
// js/admin/employee-sending.js
// 「社員」のタブで、サーバーに送る操作の共通の流れ（送っているあいだは、右の欄を押せなくする）。
// =========================================

import * as EmployeeList from "./employee-list.js";
import * as EmployeeMessage from "./employee-message.js";
import * as EmployeeServer from "./employee-server.js";
import * as EmployeeTabState from "./employee-tab-state.js";

// サーバーに送る操作の共通の流れ。送っているあいだは、右の欄の部品をすべて押せなくする（ダブルクリックで2回送らないため）。
// 失敗したら、押せるように戻して右の欄に理由を出す（ログイン画面に戻すときは、押せないまま終える）。
//   request   : サーバーに送る処理（js/admin/employee-server.js の callServer の返事を返す）
//   onSuccess : 成功したあとの処理（右の欄を描き直す。js/admin/employees.js の finishWith か finishWithPassword）
export async function sendOperation(request, onSuccess) {
  if (EmployeeTabState.isSending()) return;
  EmployeeMessage.showMessage("");
  lockPanel();

  let res;
  let failure = null;   // 失敗したときに右の欄へ出す文章
  let isListStale = false;   // 404・409：ほかの管理者が先に変えたかもしれない（一覧が古い）
  try {
    res = await request();
    if (!res.ok) {
      isListStale = res.status === 404 || res.status === 409;
      failure = await EmployeeServer.explainFailure(res);
      if (failure === null) return;   // ログイン画面に戻る。画面は押せないままにしておく
    }
  } catch {
    // 途中で例外が出た（ログアウトの失敗など。js/admin/employee-server.js の callServer は例外を投げない）。
    // 理由は console に出さない（返事や仮のパスワードが記録に入らないように）
    failure = EmployeeServer.FAILED_MESSAGE;
  }

  if (failure !== null) {
    unlockPanel();
    EmployeeMessage.showMessage(failure, "error");
    // 一覧だけを読み直す。右の欄は描き直さない（出した知らせも、入れた中身も残すため）
    if (isListStale) await EmployeeList.reloadEmployees();
    return;
  }

  try {
    await onSuccess(res);
  } finally {
    endSending();
  }
}

function endSending() {
  EmployeeTabState.setSending(false);
  EmployeeTabState.syncControls();
}

// 右の欄の部品をすべて押せなくする。元から押せなかったものは、あとで押せないまま戻す
function lockPanel() {
  EmployeeTabState.setSending(true);
  for (const el of document.getElementById("employeeDetail").querySelectorAll("button, input, select")) {
    el.dataset.prevDisabled = el.disabled ? "1" : "";
    el.disabled = true;
  }
  EmployeeTabState.syncControls();
}

function unlockPanel() {
  for (const el of document.getElementById("employeeDetail").querySelectorAll("button, input, select")) {
    // lockPanel が印を付けていない部品（そのあとに描き直された部品）は、元の状態のままにする
    if (!("prevDisabled" in el.dataset)) continue;
    el.disabled = el.dataset.prevDisabled === "1";
    delete el.dataset.prevDisabled;
  }
  endSending();
}
