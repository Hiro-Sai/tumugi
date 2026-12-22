// =========================================
// js/admin/page.js
// 管理者の画面（admin-dashboard.html）の入り口：読み込んだときに動くもの（「社員」のタブの用意、集計の読み込み、
// ボタンとタブの登録）は、ここにだけ置く。
//   - 「集計」のタブは js/admin/dashboard.js が描く。「社員」のタブの入口は js/admin/employees.js
//     （左の一覧は employee-list.js、右の欄は employee-detail.js が描く）
//   - ほかの js/admin のファイルは、関数と定数を出すだけ（読み込む順番で動きが変わらないように）
// =========================================

import * as Dashboard from "./dashboard.js";
import * as Employees from "./employees.js";

// -----------------------------------------
// タブ（集計／社員）
// 開いたときは「集計」。「社員」を初めて開いたときに、一覧を読み込む。
// 仮のパスワードの表示中・サーバーに送っている途中は、js/admin/employee-tab-state.js の syncControls が
// 「集計」のタブを押せなくする（右の欄を隠させないため）。ここでは何もしなくてよい。
// -----------------------------------------

let hasOpenedEmployeesTab = false;

function setTabState(buttonId, isOn) {
  const button = document.getElementById(buttonId);
  if (!button) return;
  button.classList.toggle("on", isOn);
  button.setAttribute("aria-selected", String(isOn));
}

function showTab(name) {
  const isEmployeesTab = name === "employees";
  document.getElementById("adminContent").hidden = isEmployeesTab;
  document.getElementById("employeesPanel").hidden = !isEmployeesTab;
  setTabState("tabSummaryBtn", !isEmployeesTab);
  setTabState("tabEmployeesBtn", isEmployeesTab);

  if (isEmployeesTab && !hasOpenedEmployeesTab) {
    hasOpenedEmployeesTab = true;
    Employees.loadEmployeesTab();
  }
}

// -----------------------------------------
// 読み込んだときに動くもの
// 3つは、この順番のまま置く（DOMContentLoaded の2つは、登録した順に呼ばれる。「社員」のタブの用意が先）。
// -----------------------------------------

// 「社員」のタブの部品を用意する（js/admin/employees.js の setupEmployeesTab）。DOMContentLoaded で動かすのは、
// setupEmployeesTab が失敗しても、あとの登録（集計の読み込み・タブ・ボタン）が止まらないようにするため
document.addEventListener("DOMContentLoaded", Employees.setupEmployeesTab);

// 集計を読んで出す（js/admin/dashboard.js）
window.onload = Dashboard.loadDashboard;

// 「チャットに戻る」ボタンとタブ（CSP で HTML の onclick が動かないため、ここで登録する）
document.addEventListener("DOMContentLoaded", () => {
  // 管理者の画面は、チャットとは別のウィンドウなので、閉じればチャットに戻る（main/windows.js の openAdminWindow）
  document.getElementById("adminBackBtn")?.addEventListener("click", () => {
    window.close();
  });

  document.getElementById("tabSummaryBtn")?.addEventListener("click", () => showTab("summary"));
  document.getElementById("tabEmployeesBtn")?.addEventListener("click", () => showTab("employees"));

  // 展示モードでは「社員」タブを出さない（来場者が共用のアカウントで社員を消せないように）。
  // 展示モードかどうか確かめられなかったときも出さない
  window.electronAPI.isExhibitMode()
    .catch(() => true)
    .then((isExhibit) => {
      if (!isExhibit) document.getElementById("tabEmployeesBtn").hidden = false;
    });
});
