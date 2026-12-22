// =========================================
// js/admin/employees.js
// 管理者の画面の「社員」のタブの入口：場面の切り替えと、操作（登録・直す・仮のパスワードの発行・退職・在籍に戻す・削除）。
// js/admin/page.js が、読み込んだときに setupEmployeesTab を、「社員」のタブを初めて開いたときに loadEmployeesTab を呼ぶ。
//   左：社員の一覧（検索・選ぶ）、右：詳しい欄（登録・直す・仮のパスワードを発行・退職・在籍に戻す・削除）
//
// 右の欄は、場面（mode。持つのは js/admin/employee-tab-state.js）を切り替えて出す。
//   none               何も選んでいない
//   new                登録
//   detail             社員を選んだとき（直す・各操作のボタン）
//   password           仮のパスワードの表示（登録・仮のパスワードの発行のあと）
//   confirmReset       仮のパスワードの発行の確認
//   confirmDeactivate  退職の確認
//   confirmDelete      削除の確認
//
// ほかのファイルの役割（どれも js/admin/ の下）
//   employee-list.js       左の一覧（読む・描く）
//   employee-detail.js     右の欄（場面ごとの部品を描く）
//   employee-sending.js    送る操作の共通の流れ（送っているあいだ、右の欄を押せなくする）
//   employee-server.js     サーバーを呼ぶ・失敗した返事を文章にする
//   employee-message.js    右の欄の知らせ
//   employee-tab-state.js  いくつものファイルが読み書きする状態と、右の欄の外のボタンを押せるか
//   employee-rules.js      入力の確かめ・一覧の並べ方と検索・今できる操作の判定（画面に触らない）
//   elements.js            画面の部品を作る道具
//
// 決まり
//   - 氏名など DB から来た文字は、HTML として読まれない形で出す（部品は Elements.create で作り、知らせは textContent に入れる）。
//     innerHTML は使わない。
//   - 仮のパスワードは、画面に出すだけ。持つのは下の shownPassword だけで、「伝えたので閉じる」で、一覧を読み直す前に捨てる。
//     console にも、ほかのファイルの状態にも残さない（右の欄には、描くあいだだけ引数で渡す）。
//   - 仮のパスワードの表示中は、一覧の読み直しを始めない（読み直しで 401 になるとログアウトでウィンドウが閉じ、
//     仮のパスワードが消えるため）。一覧は「伝えたので閉じる」を押したときに読み直す。
//   - 送っている途中と、仮のパスワードの表示中は、「社員を登録」・集計のタブ・「チャットに戻る」を押せなくする
//     （employee-tab-state.js の syncControls）。送っている途中は、右の欄の部品もすべて押せない（employee-sending.js の lockPanel）。
//     一覧は、仮のパスワードの表示中だけ見た目を変える（locked）。どちらのときも、行や「再読み込み」を押しても何も起きない
//     （selectEmployee と loadEmployeesTab が、先に戻る）。検索の欄は、いつでも使える（一覧を絞るだけなので）。
//   - 入力の確かめや「今できる操作」の判定は employee-rules.js に任せる（ここには書かない）。
//     画面で確かめるのは、送る前に理由を出すため（最後に決めるのはサーバー）。
//   - 確認は画面の中で行う（confirm()・alert() は使わない）。
// =========================================

import * as EmployeeDetail from "./employee-detail.js";
import * as EmployeeList from "./employee-list.js";
import * as EmployeeMessage from "./employee-message.js";
import * as EmployeeRules from "./employee-rules.js";
import * as EmployeeSending from "./employee-sending.js";
import * as EmployeeServer from "./employee-server.js";
import * as EmployeeTabState from "./employee-tab-state.js";

// 仮のパスワードの表示で出すもの { kind: "create" | "reset", code, name, password }。表示していないときは null
let shownPassword = null;

// -----------------------------------------
// 場面の切り替え
// -----------------------------------------

// 右の欄のボタンが呼ぶ関数（js/admin/employee-detail.js の render に渡す）
const DETAIL_HANDLERS = { goTo, closePasswordPanel, submitCreate, submitUpdate, resetPassword, deactivate, reactivate, deleteEmployee };

function renderDetail() {
  EmployeeDetail.render(DETAIL_HANDLERS, shownPassword);
}

function selectEmployee(code) {
  if (EmployeeTabState.isSending() || EmployeeTabState.getMode() === "password") return;
  if (code === EmployeeTabState.getSelectedCode() && EmployeeTabState.getMode() === "detail") return;
  EmployeeTabState.setSelectedCode(code);
  EmployeeTabState.setMode("detail");
  EmployeeMessage.clearMessage();
  EmployeeList.markSelected();
  renderDetail();
}

function startNew() {
  if (EmployeeTabState.isSending() || EmployeeTabState.getMode() === "password") return;
  if (EmployeeTabState.getMode() === "new") return;   // 入れかけの中身を消さない
  EmployeeTabState.setSelectedCode(null);
  EmployeeTabState.setMode("new");
  EmployeeMessage.clearMessage();
  EmployeeList.markSelected();
  renderDetail();
}

// 選んだ社員のまま、別の場面（確認など）に移る
function goTo(nextMode) {
  if (EmployeeTabState.isSending()) return;
  EmployeeTabState.setMode(nextMode);
  EmployeeMessage.clearMessage();
  renderDetail();
}

// 仮のパスワードの表示にする。「伝えたので閉じる」を押すまで、この場面のまま
function openPasswordPanel(kind, code, name, temporaryPassword) {
  shownPassword = { kind, code, name, password: temporaryPassword };
  EmployeeTabState.setSelectedCode(code);
  EmployeeTabState.setMode("password");
  EmployeeMessage.clearMessage();
  EmployeeList.markSelected();
  renderDetail();
}

// 「伝えたので閉じる」：仮のパスワードを捨てて、一覧を読み直し、対象の社員の詳しい欄を出す。
// 仮のパスワードの表示中は一覧を読み直していないので、登録したばかりの社員は、ここで初めて一覧に出る。
// 読み直しのあいだ、右の欄は「社員を選んでください」にしておく（その間に別の社員を選んでもよい）
async function closePasswordPanel() {
  if (EmployeeTabState.getMode() !== "password" || shownPassword === null) return;
  const code = shownPassword.code;
  shownPassword = null;   // 仮のパスワードを捨てる
  EmployeeTabState.setSelectedCode(code);
  EmployeeTabState.setMode("none");
  EmployeeMessage.clearMessage();
  EmployeeList.markSelected();
  renderDetail();

  // 読めなかったときは、js/admin/employee-list.js の reloadEmployees が、一覧にその理由と「再読み込み」を出す。
  // 401 のときはログアウトでウィンドウが閉じる（仮のパスワードの表示を閉じたあとなので、伝える前に消えることはない）
  await EmployeeList.reloadEmployees();

  // 読み直しのあいだに、別の社員を選んだり、登録を始めたり、操作を始めたりしていたら、右の欄は触らない
  if (EmployeeTabState.getSelectedCode() !== code || EmployeeTabState.getMode() !== "none" || EmployeeTabState.isSending()) return;
  EmployeeTabState.setMode(EmployeeList.findEmployee(code) ? "detail" : "none");
  if (EmployeeTabState.getMode() === "none") EmployeeTabState.setSelectedCode(null);
  EmployeeList.markSelected();
  renderDetail();
  EmployeeList.revealSelected();
}

// 操作が成功したあと、仮のパスワードを出さないときの流れ：一覧を読み直し、対象の社員を選んだままにする
// （code が null なら「何も選んでいない」。kind は知らせの種類で、ふつうは "ok"）
async function finishWith(code, text, kind = "ok") {
  EmployeeTabState.setSelectedCode(code);
  EmployeeTabState.setMode(code === null ? "none" : "detail");
  const isReloaded = await EmployeeList.reloadEmployees();
  EmployeeMessage.setMessage(isReloaded
    ? { text, kind }
    : { text: `${text}（一覧を再読み込みできませんでした）`, kind: "error" });
  EmployeeList.markSelected();
  renderDetail();
  EmployeeList.revealSelected();
}

// 登録・仮のパスワードの発行のあと。仮のパスワードは、この返事でしか手に入らない。
// 一覧を読み直さずに、先に出す（読み直しで 401 になると、ログアウトでウィンドウが閉じて、
// 仮のパスワードが失われるため）。一覧は「伝えたので閉じる」で読み直す
async function finishWithPassword(res, kind, code, name) {
  const temporaryPassword = res.data && typeof res.data.temp_password === "string" ? res.data.temp_password : "";
  if (temporaryPassword === "") {
    // サーバーの不具合で、仮のパスワードが入っていない。操作は済んでいるので、やり直しを案内する
    await finishWith(code, "操作はできましたが、仮のパスワードを受け取れませんでした。もう一度「仮のパスワードを発行」を押してください", "error");
    return;
  }
  // 「送っている途中」は、呼び出し元の js/admin/employee-sending.js の sendOperation が終わらせる
  // （sendOperation が右の欄を押せなくするのは送る前なので、ここで描く「伝えたので閉じる」は押せる）
  openPasswordPanel(kind, code, name, temporaryPassword);
}

// -----------------------------------------
// 操作
// サーバーに送り、成功したら finishWith か finishWithPassword で、右の欄を描き直す（入力があるものは、送る前に確かめる）。
// form は、js/admin/employee-detail.js の formInputs が作る入力の部品
// -----------------------------------------

function submitCreate(form) {
  const validation = EmployeeRules.validateEmployeeForm({
    code: form.codeInput.value,
    name: form.nameInput.value,
    department: form.departmentField.read(),
    isNew: true,
  });
  if (!validation.ok) {
    EmployeeMessage.showMessage(validation.message, "error");
    return;
  }
  const formValues = validation.values;
  EmployeeSending.sendOperation(
    () => EmployeeServer.callServer("/admin_employee_create.php", "POST", {
      employee_code: formValues.code,
      display_name: formValues.name,
      department: formValues.department,
      is_new_grad: form.newGradBox.checked,
      is_admin: form.adminBox.checked,
    }),
    (res) => finishWithPassword(res, "create", formValues.code, formValues.name)
  );
}

function submitUpdate(target, form) {
  const validation = EmployeeRules.validateEmployeeForm({
    code: target.employee_code,
    name: form.nameInput.value,
    department: form.departmentField.read(),
    isNew: false,
  });
  if (!validation.ok) {
    EmployeeMessage.showMessage(validation.message, "error");
    return;
  }
  const formValues = validation.values;
  EmployeeSending.sendOperation(
    () => EmployeeServer.callServer("/admin_employee_update.php", "POST", {
      employee_code: target.employee_code,
      display_name: formValues.name,
      department: formValues.department,
      is_new_grad: form.newGradBox.checked,
      is_admin: form.adminBox.checked,
    }),
    () => finishWith(target.employee_code, "保存しました")
  );
}

function resetPassword(target) {
  EmployeeSending.sendOperation(
    () => EmployeeServer.callServer("/admin_employee_reset.php", "POST", { employee_code: target.employee_code }),
    (res) => finishWithPassword(res, "reset", target.employee_code, target.display_name)
  );
}

function deactivate(target) {
  EmployeeSending.sendOperation(
    () => EmployeeServer.callServer("/admin_employee_status.php", "POST", { employee_code: target.employee_code, is_active: false }),
    () => finishWith(target.employee_code, "退職にしました")
  );
}

function reactivate(target) {
  EmployeeSending.sendOperation(
    () => EmployeeServer.callServer("/admin_employee_status.php", "POST", { employee_code: target.employee_code, is_active: true }),
    () => finishWith(target.employee_code, "在籍に戻しました")
  );
}

// confirmCodeInput は、削除の確認で社員IDを打ち込む欄（js/admin/employee-detail.js の deleteConfirmView が作る）
function deleteEmployee(target, confirmCodeInput) {
  if (!EmployeeRules.canConfirmDelete(target, confirmCodeInput.value)) return;
  const confirmCode = confirmCodeInput.value.trim();
  EmployeeSending.sendOperation(
    () => EmployeeServer.callServer("/admin_employee_delete.php", "POST", { employee_code: target.employee_code, confirm_code: confirmCode }),
    () => finishWith(null, `${target.employee_code} ${target.display_name} を削除しました`)
  );
}

// -----------------------------------------
// 入口
// -----------------------------------------

// 「社員」のタブの一覧を読む（「読み込み中…」を出す）。js/admin/page.js が、「社員」のタブを初めて開いたときに呼ぶ。
// 一覧を読めなかったときの「再読み込み」も、これを呼ぶ
export async function loadEmployeesTab() {
  // 送っている途中・読んでいる途中・仮のパスワードの表示中の押し直しは受けない
  // （送っている途中に読み直すと、操作のあとの描き直しが古い一覧で行われるため。
  //   仮のパスワードの表示中は、読み直しで 401 になるとログアウトでウィンドウが閉じ、仮のパスワードが消えるため。
  //   一覧は「伝えたので閉じる」で読み直す）
  if (EmployeeTabState.isSending() || EmployeeList.isLoading() || EmployeeTabState.getMode() === "password") return;
  EmployeeList.clearListError();   // 前の失敗を消す（「読み込み中…」を出し、「再読み込み」を押し直せなくする）
  await EmployeeList.reloadEmployees({ shouldShowLoadingNote: true });
  // 選んでいた社員がいなくなっていたら、何も選んでいない場面に戻す（仮のパスワードの表示中は触らない）
  if (EmployeeTabState.getMode() !== "password" && EmployeeTabState.getSelectedCode() !== null && !EmployeeList.findEmployee(EmployeeTabState.getSelectedCode())) {
    EmployeeTabState.setSelectedCode(null);
    EmployeeTabState.setMode("none");
    EmployeeList.markSelected();
    renderDetail();
  }
}

// 検索の入力と、「社員を登録」・一覧を押したときの動きを登録し、右の欄を描く
// （js/admin/page.js が、読み込んだとき（DOMContentLoaded）に1回だけ呼ぶ）
export function setupEmployeesTab() {
  const searchEl = document.getElementById("employeeSearch");
  const newBtn = document.getElementById("employeeNewBtn");
  const listEl = document.getElementById("employeeList");

  searchEl.addEventListener("input", EmployeeList.renderList);
  newBtn.addEventListener("click", startNew);
  listEl.addEventListener("click", (event) => {
    const row = event.target.closest(".emp-row");
    if (row) selectEmployee(row.dataset.code);
    // 一覧を読めなかったときの「再読み込み」（js/admin/employee-list.js の renderList が作る）
    else if (event.target.closest(".emp-list-note .emp-btn")) loadEmployeesTab();
  });

  // 「社員を選んでください」を出す（render が syncControls も呼ぶので、「社員を登録」は、一覧を読めるまで押せない）
  renderDetail();
}
