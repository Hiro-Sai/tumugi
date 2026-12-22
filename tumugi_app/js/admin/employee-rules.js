// =========================================
// js/admin/employee-rules.js
// 管理者画面の「社員の管理」で使う、画面に触らない判定。
//   - 登録・編集フォームの入力の確かめ
//   - 一覧の並べ方と検索
//   - 在籍の管理者の数と、その社員に対して今できる操作
//
// 画面（import で読み込む）と、単体テスト（test/employee-rules.test.js）の両方から使う。
//
// ここは「送る前に理由を出す」「押せない操作を最初から押せなくする」ための確かめ。
// 最終的に確かめるのはサーバー（tumugi_server/api/admin_employee_*.php）で、ここを省くためのものではない。
// 文字数は、絵文字なども1文字と数える（サーバーは mb_strlen で数える）。
// =========================================

// 社員IDに使える文字と長さ。名前・部署の最大文字数
export const CODE_PATTERN   = /^[A-Za-z0-9_-]{1,20}$/;
export const TEXT_MAX_CHARS = 50;

// 登録できない社員ID（大文字・小文字を問わない）。
// 操作の記録（admin_audit_logs）では、管理者を作る道具（tumugi_server/tools/admin_setup.php）の
// 操作を admin_code = "CLI" で残す。同じ社員IDの社員がいると、記録の上で道具の操作と
// 見分けがつかなくなるため。
const RESERVED_CODE = "cli";
const RESERVED_CODE_MESSAGE = "社員ID「CLI」は、管理者を作る道具の記録に使うため、登録できません";

// 前後の空白（全角スペースを含む）を除いた文字列にする
function trimmedText(value) {
  return String(value ?? "").trim();
}

// 絵文字なども1文字と数える（JavaScript の length では2になる）
function charLength(text) {
  return Array.from(text).length;
}

// -----------------------------------------
// 登録・編集フォームの確かめ
// -----------------------------------------

// 確かめる順は 社員ID（形 → 使えない社員ID）→ 名前 → 部署。最初に当てはまったものだけを返す。
// 編集のとき（isNew が false）は、社員IDを変えられないので確かめない。
export function validateEmployeeForm({ code, name, department, isNew } = {}) {
  const values = { code: trimmedText(code), name: trimmedText(name), department: trimmedText(department) };

  if (isNew !== false) {
    if (!CODE_PATTERN.test(values.code)) {
      return { ok: false, message: "社員IDは英数字・-・_ の1〜20文字にしてください" };
    }
    if (values.code.toLowerCase() === RESERVED_CODE) {
      return { ok: false, message: RESERVED_CODE_MESSAGE };
    }
  }

  const nameLength = charLength(values.name);
  if (nameLength === 0) return { ok: false, message: "氏名を入力してください" };
  if (nameLength > TEXT_MAX_CHARS) return { ok: false, message: "氏名は50文字までにしてください" };

  const departmentLength = charLength(values.department);
  if (departmentLength === 0) return { ok: false, message: "部署を入力してください" };
  if (departmentLength > TEXT_MAX_CHARS) return { ok: false, message: "部署は50文字までにしてください" };

  return { ok: true, values };
}

// -----------------------------------------
// 一覧の並べ方と検索
// -----------------------------------------

// 在籍が先、そのあと退職。それぞれ社員IDの昇順（文字コード順）。元の配列は変えない
export function sortEmployees(employees) {
  const rank = (employee) => (employee.is_active ? 0 : 1);
  return [...employees].sort((first, second) => {
    if (rank(first) !== rank(second)) return rank(first) - rank(second);
    if (first.employee_code < second.employee_code) return -1;
    if (first.employee_code > second.employee_code) return 1;
    return 0;
  });
}

// 社員IDか名前の一部が当たる社員だけにする（大文字と小文字は区別しない）。空なら全員
export function filterEmployees(employees, query) {
  const keyword = trimmedText(query).toLowerCase();
  if (keyword === "") return [...employees];
  return employees.filter((employee) =>
    String(employee.employee_code ?? "").toLowerCase().includes(keyword) ||
    String(employee.display_name ?? "").toLowerCase().includes(keyword)
  );
}

// -----------------------------------------
// 管理者の数と、できる操作
// -----------------------------------------

// 在籍の管理者の人数（退職の管理者は数えない）
export function countActiveAdmins(employees) {
  return employees.filter((employee) => employee.is_active && employee.is_admin).length;
}

// その社員に対して、今できる操作。isSelf（自分自身か）と、can で始まる5つ（その操作が今できるか）を返す。すべて真偽値。
// 「最後の在籍の管理者」を退職にしたり管理者から外したりできないのは、管理者がいなくなるのを防ぐため。
// サーバーも同じ守りを持つ（tumugi_server/includes/employee_admin.php）。
// 2人の管理者が同時に相手を外すような操作は、サーバーが止める。
export function allowedActions(target, selfCode, activeAdminCount) {
  const isSelf = target.employee_code === selfCode;
  const isActive = Boolean(target.is_active);
  const isLastActiveAdmin = isActive && Boolean(target.is_admin) && activeAdminCount <= 1;

  return {
    isSelf,
    canReset:      isActive && !isSelf,
    canDeactivate: isActive && !isSelf && !isLastActiveAdmin,
    canReactivate: !isActive,
    canRemove:     !isActive,
    canUnsetAdmin: !isSelf && !isLastActiveAdmin,
  };
}

// 消すのは、削除の確認欄に社員IDを正しく打ち込んだときだけ（前後の空白は無視する）
export function canConfirmDelete(target, typedCode) {
  return trimmedText(typedCode) === target.employee_code;
}
