// =========================================
// js/admin/employee-list.js
// 「社員」のタブの左の一覧：サーバーから社員を読み、並べて描く。選んでいる行の色と、見える所までの移動も。
// =========================================

import * as Elements from "./elements.js";
import * as EmployeeRules from "./employee-rules.js";
import * as EmployeeServer from "./employee-server.js";
import * as EmployeeTabState from "./employee-tab-state.js";

// -----------------------------------------
// 一覧の状態
// -----------------------------------------

let employees = [];       // サーバーから読んだ全社員
let departments = [];     // 部署の候補（在籍の社員の部署）
let selfCode = "";        // 操作している管理者の社員ID
let listError = "";       // 一覧を読めなかったときの理由
const state = {
  isLoading: false,               // 一覧を読んでいる途中
  shouldShowLoadingNote: false,   // 読んでいるあいだ、一覧に「読み込み中…」を出す
};
let listLoadNumber = 0;   // 一覧を読み直すたびに増やす番号（古い返事を捨てるため）

// 一覧の状態を読む関数（clearListError だけは、読めなかった理由を消す）。
// 右の欄（js/admin/employee-detail.js）と入口（js/admin/employees.js）は、状態を直に触らず、ここを通す
export function getEmployees() {
  return employees;
}

export function getDepartments() {
  return departments;
}

export function getSelfCode() {
  return selfCode;
}

export function isLoading() {
  return state.isLoading;
}

export function clearListError() {
  listError = "";
}

// 社員IDの社員を一覧から探す。いないとき（code が null のときも）は null を返す
export function findEmployee(code) {
  if (code === null) return null;
  return employees.find((employee) => employee.employee_code === code) || null;
}

// -----------------------------------------
// 一覧を読み直す
// -----------------------------------------

// 一覧を読み直して、左の一覧を描き直す。読めたら true（もっと新しい読み直しが始まっていたときも true）。
// 読めなかったら false で、理由と「再読み込み」を一覧に出す（ログイン画面に戻すときは出さない）
//   shouldShowLoadingNote：「読み込み中…」を出す（「社員」のタブを初めて開いたときと、「再読み込み」を押したとき）。
//     一覧が空のあいだは、いつも出す。操作のあとの読み直しでは出さない（一覧が一瞬ずれるため）
export async function reloadEmployees({ shouldShowLoadingNote = false } = {}) {
  const loadNumber = ++listLoadNumber;
  state.isLoading = true;
  state.shouldShowLoadingNote = shouldShowLoadingNote || employees.length === 0;
  if (state.shouldShowLoadingNote) renderList();

  const res = await EmployeeServer.callServer("/admin_employees.php", "GET");
  // もっと新しい読み直しが始まっている。この返事は古いので捨てる（新しい方が描く）
  if (loadNumber !== listLoadNumber) return true;
  state.isLoading = false;

  if (!res.ok) {
    const failureText = await EmployeeServer.explainFailure(res);
    if (failureText !== null) showListError(failureText);
    return false;
  }

  const listData = res.data;
  if (!listData || !Array.isArray(listData.employees)) {
    showListError(EmployeeServer.FAILED_MESSAGE);
    return false;
  }

  applyLoadedList(listData);
  return true;
}

function showListError(text) {
  listError = text;
  renderList();
}

// 読めた一覧に入れかえて、左の一覧と、右の欄の外のボタン（「社員を登録」など）を合わせる
function applyLoadedList(listData) {
  employees = listData.employees;
  departments = Array.isArray(listData.departments) ? listData.departments : [];
  selfCode = typeof listData.self_code === "string" ? listData.self_code : "";
  listError = "";
  EmployeeTabState.setLoadedOnce();
  renderList();
  EmployeeTabState.syncControls();
}

// -----------------------------------------
// 左の一覧
// -----------------------------------------

function tag(text, kind) {
  return Elements.create("span", { class: `emp-tag ${kind}` }, text);
}

function rowFor(employee) {
  const tags = [];
  if (employee.is_new_grad) tags.push(tag("新卒", "grad"));
  if (employee.is_admin) tags.push(tag("管理者", "adm"));
  if (!employee.is_active) tags.push(tag("退職", "off"));
  if (employee.must_change_password) tags.push(tag("仮のパスワード", "temp"));

  const classes = ["emp-row"];
  if (employee.employee_code === EmployeeTabState.getSelectedCode()) classes.push("sel");
  if (!employee.is_active) classes.push("off");

  return Elements.create("button", { type: "button", class: classes.join(" "), "data-code": employee.employee_code },
    Elements.create("span", { class: "emp-id" }, employee.employee_code),
    Elements.create("span", { class: "emp-name", title: employee.display_name }, employee.display_name),
    Elements.create("span", { class: "emp-dept", title: employee.department }, employee.department),
    Elements.create("span", { class: "emp-tags" }, tags)
  );
}

// 左の一覧を、今の状態と検索の文字で描き直す（検索の欄に入力するたびにも呼ばれる）。
// 一覧を読めなかったときの「再読み込み」を押したことは、js/admin/employees.js の setupEmployeesTab が、
// 一覧のクリックで受け取る（このファイルから js/admin/employees.js を読み込むと、輪になるため）
export function renderList() {
  const searchEl = document.getElementById("employeeSearch");
  const listEl = document.getElementById("employeeList");
  const nodes = [];
  if (listError) {
    nodes.push(Elements.create("div", { class: "emp-list-note error" },
      Elements.create("div", {}, listError),
      Elements.create("button", { type: "button", class: "emp-btn sub" }, "再読み込み")
    ));
  } else if (state.isLoading && state.shouldShowLoadingNote) {
    nodes.push(Elements.create("div", { class: "emp-list-note" }, "読み込み中…"));
  } else if (employees.length === 0) {
    nodes.push(Elements.create("div", { class: "emp-list-note" }, "社員が登録されていません"));
  }

  const rows = EmployeeRules.filterEmployees(EmployeeRules.sortEmployees(employees), searchEl.value);
  if (rows.length === 0 && employees.length > 0) {
    nodes.push(Elements.create("div", { class: "emp-list-note" }, "該当する社員がいません"));
  }
  for (const employee of rows) nodes.push(rowFor(employee));

  const savedScrollTop = listEl.scrollTop;
  listEl.replaceChildren(...nodes);
  listEl.scrollTop = savedScrollTop;
}

// 一覧を描き直さずに、選んでいる行の色だけ替える（押した行からフォーカスが外れないように）
export function markSelected() {
  const listEl = document.getElementById("employeeList");
  for (const row of listEl.querySelectorAll(".emp-row")) {
    row.classList.toggle("sel", row.dataset.code === EmployeeTabState.getSelectedCode());
  }
}

// 選んでいる行が見える所まで、一覧を動かす（もう見えていれば動かさない。選んでいる行がなければ何もしない）
export function revealSelected() {
  document.getElementById("employeeList").querySelector(".emp-row.sel")?.scrollIntoView({ block: "nearest" });
}
