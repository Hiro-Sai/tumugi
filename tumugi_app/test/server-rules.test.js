// =========================================
// test/server-rules.test.js
// サーバー（PHP）とアプリ（JS・画面の文）の2か所にある決まりが、同じかを確かめるテスト（実行：npm test）
//   - 社員の決まり：tumugi_server/includes/employee_admin.php と js/admin/employee-rules.js
//   - パスワードの決まり：tumugi_server/api/change_password.php と js/shared/password.js
//   - 同意画面の数：tumugi_server/includes/aggregate_rules.php と index.html
//   - PHP は動かさず、ファイルを文字として読んで、define('名前', 値) から値を取り出す
//   - 値だけでなく、エラーの文も確かめる（値を変えて、文の中の数を直し忘れたときに落ちるように）
//   - 感情の分類は、test/safety.test.js で確かめている
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");
const fs     = require("fs");
const path   = require("path");

const { CODE_PATTERN, TEXT_MAX_CHARS, validateEmployeeForm } = require("../js/admin/employee-rules");
const { MIN_CHARS, MAX_BYTES, validateNewPassword } = require("../js/shared/password");
const { readAppFile } = require("../test-helpers/source-code");

const SERVER_DIR = path.join(__dirname, "..", "..", "tumugi_server");

// -----------------------------------------
// PHP のファイルを読んで比べる道具
// -----------------------------------------

function readServerFile(...pathParts) {
  return fs.readFileSync(path.join(SERVER_DIR, ...pathParts), "utf8");
}

// PHP の define('名前', 値) から値を取り出す。値は、整数か '…' の文字列だけを読む
function phpConstant(phpSource, name) {
  const definePattern = new RegExp(
    String.raw`define\('` + name + String.raw`',\s*(?:'((?:[^'\\]|\\.)*)'|(-?\d+))\s*\)`
  );
  const match = phpSource.match(definePattern);
  assert.ok(match, `${name} が見つからない`);
  if (match[2] !== undefined) return Number(match[2]);
  // シングルクォートの文字列で意味を持つのは、\\ と \' だけ
  return match[1].replace(/\\([\\'])/g, "$1");
}

// PHP の正規表現の文字列（'/中身/印'）を、中身と印に分ける
function splitPhpPattern(phpPattern) {
  const match = phpPattern.match(/^\/(.*)\/([a-zA-Z]*)$/s);
  assert.ok(match, `区切りが / の正規表現ではない: ${phpPattern}`);
  return { body: match[1], modifiers: match[2] };
}

// 社員IDの長さ（正規表現の {最小,最大}）
function codeLengthRange(patternSource) {
  const match = patternSource.match(/\{(\d+),(\d+)\}/);
  assert.ok(match, `社員IDの長さ（{最小,最大}）が見つからない: ${patternSource}`);
  return { minChars: Number(match[1]), maxChars: Number(match[2]) };
}

// PHP のファイルに、その文が '…' の文字列として、そのままあるか
function assertPhpHasMessage(phpSource, message, fileName) {
  assert.ok(phpSource.includes(`'${message}'`), `${fileName} に「${message}」がない`);
}

// その文が、今の値を含むか（含むはずの部分がないケースは null）
function assertMessageHas(message, expectedPart) {
  if (expectedPart === null) return;
  assert.ok(message.includes(expectedPart), `「${message}」に「${expectedPart}」がない`);
}

// -----------------------------------------
// 社員の決まり
// -----------------------------------------

// 登録フォームの入力を確かめて、結果を返す。指定しなかった項目は、正しい値にする
function validateForm(overrides = {}) {
  return validateEmployeeForm({ code: "E049", name: "山田", department: "営業", isNew: true, ...overrides });
}

test("社員の決まり：社員IDの形・名前と部署の最大文字数・使えない社員IDが、サーバー（employee_admin.php）と同じ", () => {
  const phpSource = readServerFile("includes", "employee_admin.php");

  // 社員IDの形。中身が同じで、PHP は D（最後の改行を許さない）、JS は印なし（JS の $ は、もともと最後の改行の手前に当たらない）
  const { body, modifiers } = splitPhpPattern(phpConstant(phpSource, "EMPLOYEE_CODE_PATTERN"));
  assert.equal(CODE_PATTERN.source, body);
  assert.equal(modifiers, "D");
  assert.equal(CODE_PATTERN.flags, "");

  assert.equal(TEXT_MAX_CHARS, phpConstant(phpSource, "EMPLOYEE_TEXT_MAX_CHARS"));

  // 使えない社員ID。サーバーの値を（大文字にしても）JS の確かめに通すと、使えない社員IDとして断られる
  const reservedCode = phpConstant(phpSource, "EMPLOYEE_RESERVED_CODE");
  for (const employeeCode of [reservedCode, reservedCode.toUpperCase()]) {
    const result = validateForm({ code: employeeCode });
    assert.equal(result.ok, false, employeeCode);
    assertMessageHas(result.message, `「${reservedCode.toUpperCase()}」`);
  }
});

test("社員の決まり：エラーの文が、サーバーと同じで、今の値を含む", () => {
  const phpSource = readServerFile("includes", "employee_admin.php");
  const reservedCode = phpConstant(phpSource, "EMPLOYEE_RESERVED_CODE").toUpperCase();
  const { minChars, maxChars } = codeLengthRange(CODE_PATTERN.source);
  const tooLong = "あ".repeat(TEXT_MAX_CHARS + 1);

  // [入力, 文が含むはずの今の値]（「〜」は、文の中と同じ字で書く。似た「～」では当たらない）
  const cases = [
    [{ code: "E 001" }, `${minChars}〜${maxChars}文字`],
    [{ code: reservedCode }, `「${reservedCode}」`],
    [{ name: "" }, null],
    [{ name: tooLong }, `${TEXT_MAX_CHARS}文字まで`],
    [{ department: "" }, null],
    [{ department: tooLong }, `${TEXT_MAX_CHARS}文字まで`],
  ];
  const messages = [];
  for (const [overrides, expectedPart] of cases) {
    const result = validateForm(overrides);
    assert.equal(result.ok, false, JSON.stringify(overrides));
    assertPhpHasMessage(phpSource, result.message, "employee_admin.php");
    assertMessageHas(result.message, expectedPart);
    messages.push(result.message);
  }
  // 6つとも別の文（どのケースも、ねらった確かめで断られている）
  assert.equal(new Set(messages).size, cases.length);

  // ログインで形が違うときの知らせ（サーバーだけにある）も、今の最大の文字数を含む
  const loginMessageMatch = readServerFile("api", "login.php").match(/'(社員IDは、[^']*)'/);
  assert.ok(loginMessageMatch, "login.php に、社員IDの形の知らせがない");
  assertMessageHas(loginMessageMatch[1], `${maxChars}文字`);
});

// -----------------------------------------
// パスワードの決まり
// -----------------------------------------

test("パスワードの決まり：最小の文字数・最大のバイト数が、サーバー（change_password.php）と同じ", () => {
  const phpSource = readServerFile("api", "change_password.php");
  assert.equal(MIN_CHARS, phpConstant(phpSource, "MIN_PASSWORD_CHARS"));
  assert.equal(MAX_BYTES, phpConstant(phpSource, "MAX_PASSWORD_BYTES"));
});

test("パスワードの決まり：サーバーにもある3つの文が、サーバーと同じで、今の値を含む", () => {
  // 「現在のパスワードを入力してください」と「新しいパスワード（確認）が一致しません」は、アプリだけの確かめなので比べない
  const phpSource = readServerFile("api", "change_password.php");
  const passwordInUse = "current-pass-1";

  // [新しいパスワード, 文が含むはずの今の値]
  const cases = [
    ["a".repeat(MIN_CHARS - 1), `${MIN_CHARS}文字以上`],
    ["a".repeat(MAX_BYTES + 1), `${MAX_BYTES}バイトまで`],
    [passwordInUse, null], // 今と同じ
  ];
  const messages = [];
  for (const [newPassword, expectedPart] of cases) {
    const result = validateNewPassword({ current: passwordInUse, next: newPassword, confirm: newPassword });
    assert.equal(result.ok, false, newPassword);
    assertPhpHasMessage(phpSource, result.message, "change_password.php");
    assertMessageHas(result.message, expectedPart);
    messages.push(result.message);
  }
  assert.equal(new Set(messages).size, cases.length);
});

// -----------------------------------------
// 同意画面
// -----------------------------------------

test("同意画面の文：記録を消す日数と最低人数が、サーバー（aggregate_rules.php）の値と同じ", () => {
  // 同意画面の文は社員への約束なので、サーバーの値だけを変えると、約束が崩れる
  const phpSource = readServerFile("includes", "aggregate_rules.php");
  const html = readAppFile("index.html");
  const retentionDays = phpConstant(phpSource, "EMOTION_LOG_RETENTION_DAYS");
  const minDepartmentSize = phpConstant(phpSource, "MIN_DEPT_SIZE");
  assert.ok(html.includes(`${retentionDays}日を過ぎると消えます`), `同意画面に「${retentionDays}日を過ぎると消えます」がない`);
  assert.ok(html.includes(`${minDepartmentSize}名以上のグループ単位`), `同意画面に「${minDepartmentSize}名以上のグループ単位」がない`);
});
