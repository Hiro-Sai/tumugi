// =========================================
// js/admin/employee-detail.js
// 「社員」のタブの右の欄（詳しい欄）を描く：場面（js/admin/employees.js の先頭）ごとの部品。
//   - ボタンの動きは js/admin/employees.js から handlers でもらう（読み込むと輪になるため）
//   - 仮のパスワードは、描くあいだだけ引数（shownPassword）でもらい、画面に入れるだけ（ここには残さない）
// =========================================

import * as Elements from "./elements.js";
import * as EmployeeList from "./employee-list.js";
import * as EmployeeMessage from "./employee-message.js";
import * as EmployeeRules from "./employee-rules.js";
import * as EmployeeTabState from "./employee-tab-state.js";

const SELF_TARGET_MESSAGE = "自分自身は、仮のパスワードの発行・退職にする・管理者から外すことができません。自分のパスワードは、チャット画面の『設定』から変更してください。";
const LAST_ADMIN_MESSAGE = "この人は在籍中の管理者の最後の1人のため、退職にすることも、管理者から外すこともできません。";
const NEW_DEPARTMENT_LABEL = "新しい部署…";

// 選んだ社員が要る場面
const MODES_WITH_TARGET = new Set(["detail", "confirmReset", "confirmDeactivate", "confirmDelete"]);

let focusEl = null;       // 場面を描いたあと、カーソルを置く欄（置かない場面では null）

// -----------------------------------------
// 右の欄を描く
// -----------------------------------------

// 右の欄を、今の場面で描き直す。選んだ社員が要る場面で、その社員が一覧にいなければ、何も選んでいない場面に戻す。
//   handlers      : 右の欄のボタンが呼ぶ関数（js/admin/employees.js の DETAIL_HANDLERS）
//   shownPassword : 仮のパスワードの表示で出すもの（js/admin/employees.js の shownPassword。ほかの場面では使わない）
export function render(handlers, shownPassword) {
  const detailEl = document.getElementById("employeeDetail");
  detailEl.replaceChildren();
  EmployeeMessage.forgetMessageEl();
  focusEl = null;

  const target = EmployeeList.findEmployee(EmployeeTabState.getSelectedCode());
  // 選んでいた社員が、読み直したらいなくなっていた（別の管理者が消したなど）
  if (MODES_WITH_TARGET.has(EmployeeTabState.getMode()) && !target) {
    EmployeeTabState.setSelectedCode(null);
    EmployeeTabState.setMode("none");
    EmployeeList.markSelected();
  }

  let nodes;
  switch (EmployeeTabState.getMode()) {
    case "new":               nodes = formView(null, handlers); break;
    case "detail":            nodes = formView(target, handlers); break;
    case "password":          nodes = passwordView(shownPassword, handlers); break;
    case "confirmReset":      nodes = resetConfirmView(target, handlers); break;
    case "confirmDeactivate": nodes = deactivateConfirmView(target, handlers); break;
    case "confirmDelete":     nodes = deleteConfirmView(target, handlers); break;
    default:                  nodes = noneView(); break;
  }

  detailEl.append(...nodes.flat(Infinity).filter(Boolean));
  EmployeeMessage.applyMessage();
  EmployeeTabState.syncControls();
  if (focusEl) focusEl.focus();
}

function noneView() {
  return [
    Elements.create("p", { class: "emp-empty" }, "社員を選んでください"),
    EmployeeMessage.makeMessageEl(),
  ];
}

// -----------------------------------------
// 登録と、社員を選んだとき
// -----------------------------------------

function field(label, control) {
  return Elements.create("label", { class: "emp-field" }, Elements.create("span", { class: "emp-label" }, label), control);
}

// 部署の欄：今ある部署から選ぶか、「新しい部署…」を選んで入れる
// （打ち間違いで部署が分かれると、集計の人数が足りずに表示されなくなるため、まず選ばせる）
function departmentField(current, isNew) {
  const departmentNames = EmployeeList.getDepartments().filter((department) => typeof department === "string");
  // 退職者だけの部署の社員を直すときも、今の部署を選んだままにする
  if (!isNew && current !== "" && !departmentNames.includes(current)) departmentNames.push(current);

  const departmentSelect = Elements.create("select", { class: "emp-input" },
    isNew ? Elements.create("option", { value: "", selected: true }, "部署を選んでください") : null,
    departmentNames.map((name) => Elements.create("option", { value: name, selected: !isNew && name === current }, name)),
    Elements.create("option", { "data-new": "1" }, NEW_DEPARTMENT_LABEL)
  );
  const newDepartmentInput = Elements.create("input", {
    type: "text", class: "emp-input", placeholder: "新しい部署名", autocomplete: "off", hidden: true,
  });

  const isNewDepartmentSelected = () => departmentSelect.selectedOptions[0]?.dataset.new === "1";
  departmentSelect.addEventListener("change", () => {
    newDepartmentInput.hidden = !isNewDepartmentSelected();
    if (isNewDepartmentSelected()) newDepartmentInput.focus();
  });

  return {
    node: Elements.create("label", { class: "emp-field" }, Elements.create("span", { class: "emp-label" }, "部署"), departmentSelect, newDepartmentInput),
    read: () => (isNewDepartmentSelected() ? newDepartmentInput.value : departmentSelect.value),
  };
}

// 登録（target が null）と、社員を選んだとき
function formView(target, handlers) {
  const isNew = target === null;
  const actions = isNew
    ? null
    : EmployeeRules.allowedActions(target, EmployeeList.getSelfCode(), EmployeeRules.countActiveAdmins(EmployeeList.getEmployees()));
  // 最後の在籍の管理者・自分自身は、管理者から外せない（チェックを外せなくする）
  const isAdminLocked = !isNew && Boolean(target.is_admin) && !actions.canUnsetAdmin;
  const form = formInputs(target, isAdminLocked);
  if (isNew) focusEl = form.codeInput;

  return [
    Elements.create("div", { class: "emp-title" }, isNew ? "社員を登録" : `${target.employee_code} ${target.display_name}`),
    codeField(target, form.codeInput),
    field("氏名", form.nameInput),
    form.departmentField.node,
    checkboxesView(form, isAdminLocked, actions),
    EmployeeMessage.makeMessageEl(),
    Elements.create("div", { class: "emp-actions" }, saveButton(target, form, handlers)),
    isNew ? null : operationsView(target, actions, handlers),
  ];
}

// 登録・直す欄の入力の部品。送るときに、js/admin/employees.js の submitCreate・submitUpdate が読む（社員IDの欄は、登録のときだけ）
function formInputs(target, isAdminLocked) {
  const isNew = target === null;
  return {
    codeInput: isNew
      ? Elements.create("input", { type: "text", class: "emp-input", maxlength: "20", autocomplete: "off", spellcheck: "false" })
      : null,
    nameInput: Elements.create("input", {
      type: "text", class: "emp-input", autocomplete: "off", value: isNew ? "" : target.display_name,
    }),
    departmentField: departmentField(isNew ? "" : target.department, isNew),
    newGradBox: Elements.create("input", { type: "checkbox", checked: !isNew && Boolean(target.is_new_grad) }),
    adminBox: Elements.create("input", {
      type: "checkbox", checked: !isNew && Boolean(target.is_admin), disabled: isAdminLocked,
    }),
  };
}

// 社員IDの欄：登録のときは入れる欄、直すときは変えられない文字
function codeField(target, codeInput) {
  if (target === null) return field("社員ID", codeInput);
  return Elements.create("div", { class: "emp-field" },
    Elements.create("span", { class: "emp-label" }, "社員ID"),
    Elements.create("div", { class: "emp-fixed" }, target.employee_code)
  );
}

// 「新卒」「管理者」のチェック。管理者から外せないときは、理由を横に出す
function checkboxesView(form, isAdminLocked, actions) {
  return Elements.create("div", { class: "emp-checks" },
    Elements.create("label", { class: "emp-check" }, form.newGradBox, "新卒"),
    Elements.create("label", { class: "emp-check" },
      form.adminBox,
      "管理者",
      isAdminLocked ? Elements.create("span", { class: "emp-hint" }, actions.isSelf ? "（自分自身は外せません）" : "（最後の1人のため外せません）") : null
    )
  );
}

function saveButton(target, form, handlers) {
  const isNew = target === null;
  return Elements.create("button", {
    type: "button",
    class: "emp-btn",
    onclick: () => (isNew ? handlers.submitCreate(form) : handlers.submitUpdate(target, form)),
  }, isNew ? "登録する" : "変更を保存");
}

// 在籍中なら「仮のパスワードを発行」「退職にする」、退職中なら「在籍に戻す」「削除」。
// できない操作は押せなくして、理由を出す
function operationsView(target, actions, handlers) {
  const buttons = target.is_active
    ? [
        Elements.create("button", { type: "button", class: "emp-btn sub", disabled: !actions.canReset, onclick: () => handlers.goTo("confirmReset") }, "仮のパスワードを発行"),
        Elements.create("button", { type: "button", class: "emp-btn warn", disabled: !actions.canDeactivate, onclick: () => handlers.goTo("confirmDeactivate") }, "退職にする"),
      ]
    : [
        Elements.create("button", { type: "button", class: "emp-btn sub", disabled: !actions.canReactivate, onclick: () => handlers.reactivate(target) }, "在籍に戻す"),
        Elements.create("button", { type: "button", class: "emp-btn warn", disabled: !actions.canRemove, onclick: () => handlers.goTo("confirmDelete") }, "削除"),
      ];

  let reason = "";
  if (actions.isSelf) reason = SELF_TARGET_MESSAGE;
  else if (target.is_active && target.is_admin && !actions.canDeactivate) reason = LAST_ADMIN_MESSAGE;

  return [
    Elements.create("div", { class: "emp-actions spaced" }, buttons),
    reason ? Elements.create("p", { class: "emp-note" }, reason) : null,
  ];
}

// -----------------------------------------
// 仮のパスワードの表示と、確認の場面
// -----------------------------------------

// 仮のパスワードの表示（登録・仮のパスワードの発行のあと）
function passwordView(shownPassword, handlers) {
  const title = shownPassword.kind === "create"
    ? `${shownPassword.code} ${shownPassword.name} を登録しました`
    : `${shownPassword.code} ${shownPassword.name} の仮のパスワードを発行しました`;
  return [
    Elements.create("div", { class: "emp-title" }, title),
    Elements.create("p", { class: "emp-hint" }, "仮のパスワード（この画面を閉じると、二度と表示されません）"),
    Elements.create("div", { class: "emp-pw" }, shownPassword.password),
    Elements.create("p", { class: "emp-note" }, "本人に直接伝えてください。本人は、最初のログイン時に新しいパスワードへ変更します。"),
    Elements.create("div", { class: "emp-actions right spaced" },
      Elements.create("button", { type: "button", class: "emp-btn", onclick: handlers.closePasswordPanel }, "伝えたので閉じる")
    ),
  ];
}

// 確認の場面の共通の形：見出し・何が起きるか・（間に入れるもの）・知らせ・ボタン
function confirmView(title, lines, middle, buttons) {
  return [
    Elements.create("div", { class: "emp-title" }, title),
    Elements.create("div", { class: "emp-alert" }, lines.map((line) => Elements.create("p", {}, line))),
    middle,
    EmployeeMessage.makeMessageEl(),
    Elements.create("div", { class: "emp-actions right" }, buttons),
  ];
}

function cancelButton(handlers) {
  return Elements.create("button", { type: "button", class: "emp-btn sub", onclick: () => handlers.goTo("detail") }, "キャンセル");
}

// 仮のパスワードの発行の確認
function resetConfirmView(target, handlers) {
  return confirmView(
    `${target.employee_code} ${target.display_name} の仮のパスワードを発行しますか？`,
    [
      "・この人の今のパスワードは使えなくなります。",
      "・この人のログインは、すべて切れます。",
      "・この人のつむぎの記憶は読めなくなり、削除されます（元に戻せません）。",
      "・新しいパスワードを決めてから7日間、この人の記録は集計に入りません。",
    ],
    null,
    [cancelButton(handlers), Elements.create("button", { type: "button", class: "emp-btn warn", onclick: () => handlers.resetPassword(target) }, "発行する")]
  );
}

// 退職の確認
function deactivateConfirmView(target, handlers) {
  return confirmView(
    `${target.employee_code} ${target.display_name} を退職にしますか？`,
    [
      "・この人は、すぐにログインできなくなります。",
      "・現在ログイン中の状態も、すべて切れます。",
      "・あとで「在籍に戻す」と、同じパスワードでまたログインできます。",
    ],
    null,
    [cancelButton(handlers), Elements.create("button", { type: "button", class: "emp-btn warn", onclick: () => handlers.deactivate(target) }, "退職にする")]
  );
}

// 削除の確認。社員IDを打ち込むと、初めて「削除する」が押せる
function deleteConfirmView(target, handlers) {
  const confirmCodeInput = Elements.create("input", {
    type: "text", class: "emp-input", autocomplete: "off", spellcheck: "false", "aria-label": "確認のための社員ID",
  });
  const removeBtn = Elements.create("button", {
    type: "button", class: "emp-btn danger", disabled: true, onclick: () => handlers.deleteEmployee(target, confirmCodeInput),
  }, "削除する");
  confirmCodeInput.addEventListener("input", () => {
    removeBtn.disabled = !EmployeeRules.canConfirmDelete(target, confirmCodeInput.value);
  });
  focusEl = confirmCodeInput;

  return confirmView(
    `${target.employee_code} ${target.display_name} を削除しますか？`,
    [
      "この人の社員情報と感情記録が、すべて削除されます。元に戻せません。",
      "集計の数値も変わります。",
      "直近7日間に感情記録がある社員は、削除できません。",
    ],
    Elements.create("div", { class: "emp-field" },
      Elements.create("span", { class: "emp-hint" }, `確認のため、社員ID「${target.employee_code}」を入力してください`),
      confirmCodeInput
    ),
    [cancelButton(handlers), removeBtn]
  );
}
