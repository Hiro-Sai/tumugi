// =========================================
// test/employee-rules.test.js
// js/admin/employee-rules.js の単体テスト（実行：npm test）
//   - 社員の管理の画面で使う決まり（入力の確かめ・一覧の並べ方と検索・できる操作）を確かめる
//   - 最後に確かめるのはサーバー。決まりがサーバーと同じかは、test/server-rules.test.js で見る
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const {
  validateEmployeeForm,
  sortEmployees,
  filterEmployees,
  countActiveAdmins,
  allowedActions,
  canConfirmDelete,
} = require("../js/admin/employee-rules");

const MESSAGE_CODE_FORMAT      = "社員IDは英数字・-・_ の1〜20文字にしてください";
const MESSAGE_RESERVED_CODE    = "社員ID「CLI」は、管理者を作る道具の記録に使うため、登録できません";
const MESSAGE_NAME_EMPTY       = "氏名を入力してください";
const MESSAGE_NAME_LONG        = "氏名は50文字までにしてください";
const MESSAGE_DEPARTMENT_EMPTY = "部署を入力してください";
const MESSAGE_DEPARTMENT_LONG  = "部署は50文字までにしてください";

// 登録フォームの入力を確かめて、結果を返す。指定しなかった項目は、正しい値にする
function validateForm(overrides = {}) {
  return validateEmployeeForm({ code: "E049", name: "山田", department: "営業", isNew: true, ...overrides });
}

// サーバーの一覧 API と同じ形の社員を返す。指定しなかった項目は「在籍の一般社員」にする
function makeEmployee(employeeCode, overrides = {}) {
  return {
    employee_code: employeeCode,
    display_name: "山田太郎",
    department: "営業",
    is_new_grad: false,
    is_admin: false,
    is_active: true,
    must_change_password: false,
    ...overrides,
  };
}

const employeeCodesOf = (employees) => employees.map((employee) => employee.employee_code);

test("社員IDは英数字・-・_ の1〜20文字（新しく登録するときだけ確かめる）", () => {
  assert.equal(validateForm({ code: "E049" }).ok, true);
  assert.equal(validateForm({ code: "a_b-1" }).ok, true);
  assert.equal(validateForm({ code: "A".repeat(20) }).ok, true);

  assert.deepEqual(validateForm({ code: "" }), { ok: false, message: MESSAGE_CODE_FORMAT });
  assert.deepEqual(validateForm({ code: "E 049" }), { ok: false, message: MESSAGE_CODE_FORMAT });
  assert.deepEqual(validateForm({ code: "あ" }), { ok: false, message: MESSAGE_CODE_FORMAT });
  assert.deepEqual(validateForm({ code: "A".repeat(21) }), { ok: false, message: MESSAGE_CODE_FORMAT });

  // 「CLI」は登録できない（大文字・小文字を問わない。形の確かめが先）
  assert.deepEqual(validateForm({ code: "CLI" }), { ok: false, message: MESSAGE_RESERVED_CODE });
  assert.deepEqual(validateForm({ code: "cli" }), { ok: false, message: MESSAGE_RESERVED_CODE });
  assert.deepEqual(validateForm({ code: "Cli" }), { ok: false, message: MESSAGE_RESERVED_CODE });
  assert.equal(validateForm({ code: "CLI2" }).ok, true);

  // 編集のとき（isNew が false）は、社員IDを確かめない
  assert.equal(validateForm({ code: "あ", isNew: false }).ok, true);
  assert.equal(validateForm({ code: "CLI", isNew: false }).ok, true);
});

test("名前と部署は、前後の空白を除いて1〜50文字（全角スペースだけは空）", () => {
  // 前後の空白（全角スペースを含む）を除いた値を返す
  assert.deepEqual(
    validateForm({ code: " E049 ", name: " 山田 ", department: "　営業　" }),
    { ok: true, values: { code: "E049", name: "山田", department: "営業" } }
  );

  // 名前
  assert.deepEqual(validateForm({ name: "　" }), { ok: false, message: MESSAGE_NAME_EMPTY });
  assert.equal(validateForm({ name: "あ".repeat(50) }).ok, true);
  assert.deepEqual(validateForm({ name: "あ".repeat(51) }), { ok: false, message: MESSAGE_NAME_LONG });
  // 空白を除いてから数える（前後に空白があっても、中身が50文字なら通る）
  assert.equal(validateForm({ name: " " + "あ".repeat(50) + "　" }).ok, true);

  // 部署
  assert.deepEqual(validateForm({ department: "　" }), { ok: false, message: MESSAGE_DEPARTMENT_EMPTY });
  assert.equal(validateForm({ department: "あ".repeat(50) }).ok, true);
  assert.deepEqual(validateForm({ department: "あ".repeat(51) }), { ok: false, message: MESSAGE_DEPARTMENT_LONG });

  // 絵文字は1つを1文字と数える（JavaScript の length では2になる）
  assert.equal(validateForm({ name: "😀".repeat(50) }).ok, true);
  assert.deepEqual(validateForm({ name: "😀".repeat(51) }), { ok: false, message: MESSAGE_NAME_LONG });
  assert.equal(validateForm({ department: "😀".repeat(50) }).ok, true);
  assert.deepEqual(validateForm({ department: "😀".repeat(51) }), { ok: false, message: MESSAGE_DEPARTMENT_LONG });
});

test("確かめる順番は 社員ID → 名前 → 部署", () => {
  // 3つとも不正なら、社員IDのことを言う
  assert.deepEqual(validateForm({ code: "", name: "", department: "" }), { ok: false, message: MESSAGE_CODE_FORMAT });
  // 社員IDだけ正しければ、名前のことを言う
  assert.deepEqual(validateForm({ code: "E049", name: "", department: "" }), { ok: false, message: MESSAGE_NAME_EMPTY });
  // 社員IDと名前が正しければ、部署のことを言う
  assert.deepEqual(validateForm({ code: "E049", name: "山田", department: "" }), { ok: false, message: MESSAGE_DEPARTMENT_EMPTY });
});

test("一覧は在籍が先、退職があと。それぞれ社員IDの順", () => {
  const employees = [
    makeEmployee("E013", { is_active: false }),
    makeEmployee("E002"),
    makeEmployee("A001"),
    makeEmployee("E001", { is_active: false }),
  ];
  const codesBeforeSort = employeeCodesOf(employees);

  const sorted = sortEmployees(employees);

  assert.deepEqual(employeeCodesOf(sorted), ["A001", "E002", "E001", "E013"]);
  // 元の配列は変えない
  assert.notEqual(sorted, employees);
  assert.deepEqual(employeeCodesOf(employees), codesBeforeSort);
});

test("検索は社員ID・名前の一部で、大文字と小文字を区別しない。空なら全員", () => {
  const employees = [
    makeEmployee("E001", { display_name: "山田太郎" }),
    makeEmployee("E002", { display_name: "佐藤花子" }),
    makeEmployee("E013", { display_name: "鈴木一郎" }),
  ];

  // 社員IDの一部（小文字でも当たる）
  assert.deepEqual(employeeCodesOf(filterEmployees(employees, "e00")), ["E001", "E002"]);
  // 名前の一部
  assert.deepEqual(employeeCodesOf(filterEmployees(employees, "山田")), ["E001"]);
  // 前後の空白は無視する
  assert.deepEqual(employeeCodesOf(filterEmployees(employees, " e00 ")), ["E001", "E002"]);
  // 空（空白だけを含む）なら全員
  assert.deepEqual(employeeCodesOf(filterEmployees(employees, "")), ["E001", "E002", "E013"]);
  assert.deepEqual(employeeCodesOf(filterEmployees(employees, "  ")), ["E001", "E002", "E013"]);
  // 当たらなければ空
  assert.deepEqual(filterEmployees(employees, "zzz"), []);
});

test("在籍の管理者の数は、退職の管理者を数えない", () => {
  const employees = [
    makeEmployee("A001", { is_admin: true }),
    makeEmployee("A002", { is_admin: true }),
    makeEmployee("A003", { is_admin: true, is_active: false }),
    makeEmployee("E001"),
    makeEmployee("E002", { is_active: false }),
  ];
  assert.equal(countActiveAdmins(employees), 2);
  assert.equal(countActiveAdmins([]), 0);
});

test("自分自身には、リセット・退職・管理者を外す操作ができない", () => {
  const myself = makeEmployee("A001", { is_admin: true });
  const actions = allowedActions(myself, "A001", 2);

  assert.equal(actions.isSelf, true);
  assert.equal(actions.canReset, false);
  assert.equal(actions.canDeactivate, false);
  assert.equal(actions.canUnsetAdmin, false);

  // 自分ではない人は isSelf が偽
  assert.equal(allowedActions(makeEmployee("E001"), "A001", 2).isSelf, false);
});

test("在籍の管理者が1人だけのとき、その人を退職にしたり管理者から外したりできない", () => {
  // 自分ではない、在籍の管理者（2人の管理者が同時に相手を外す場合への守り）
  const otherAdmin = makeEmployee("A002", { is_admin: true });

  const lastAdminActions = allowedActions(otherAdmin, "A001", 1);
  assert.equal(lastAdminActions.canDeactivate, false);
  assert.equal(lastAdminActions.canUnsetAdmin, false);
  // パスワードのリセットは、管理者の数に関わらずできる
  assert.equal(lastAdminActions.canReset, true);

  const oneOfTwoAdminsActions = allowedActions(otherAdmin, "A001", 2);
  assert.equal(oneOfTwoAdminsActions.canDeactivate, true);
  assert.equal(oneOfTwoAdminsActions.canUnsetAdmin, true);

  // 管理者ではない人は、管理者が1人でも退職にできる
  assert.equal(allowedActions(makeEmployee("E001"), "A001", 1).canDeactivate, true);
});

test("退職の社員だけ、在籍に戻す・消すができる", () => {
  const retiredActions = allowedActions(makeEmployee("E013", { is_active: false }), "A001", 2);
  assert.equal(retiredActions.canReactivate, true);
  assert.equal(retiredActions.canRemove, true);
  assert.equal(retiredActions.canReset, false);
  assert.equal(retiredActions.canDeactivate, false);

  const activeActions = allowedActions(makeEmployee("E001"), "A001", 2);
  assert.equal(activeActions.canReactivate, false);
  assert.equal(activeActions.canRemove, false);
  assert.equal(activeActions.canReset, true);
  assert.equal(activeActions.canDeactivate, true);
});

test("消すのは、社員IDを正しく打ち込んだときだけ", () => {
  const target = makeEmployee("E013", { is_active: false });

  assert.equal(canConfirmDelete(target, "E013"), true);
  assert.equal(canConfirmDelete(target, " E013 "), true);

  assert.equal(canConfirmDelete(target, "e013"), false);
  assert.equal(canConfirmDelete(target, ""), false);
  assert.equal(canConfirmDelete(target, undefined), false);
  assert.equal(canConfirmDelete(target, null), false);
});
