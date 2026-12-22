// =========================================
// test/password.test.js
// js/shared/password.js の単体テスト（実行：npm test）
//   - 文字数は絵文字も1文字と数える。長さの上限はバイト数（bcrypt は72バイトを超えた分を無視するため）
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const { validateNewPassword } = require("../js/shared/password");

const PASSWORD_IN_USE = "current-pass-1";

// 「もう一度」は、指定しなければ新しいパスワードと同じにする
function checkNewPassword(next, confirm = next, current = PASSWORD_IN_USE) {
  return validateNewPassword({ current, next, confirm });
}

test("今のパスワードが空なら、入れるように言う", () => {
  assert.deepEqual(checkNewPassword("new-pass-123", "new-pass-123", ""), { ok: false, message: "現在のパスワードを入力してください" });
  assert.deepEqual(validateNewPassword({}), { ok: false, message: "現在のパスワードを入力してください" });
});

test("新しいパスワードは8文字以上（7文字はだめ、8文字は通る）", () => {
  assert.deepEqual(checkNewPassword("abcdefg"), { ok: false, message: "新しいパスワードは8文字以上にしてください" });
  assert.deepEqual(checkNewPassword("abcdefgh"), { ok: true });
});

test("絵文字は1つを1文字と数える（JavaScript の length では2になる）", () => {
  assert.deepEqual(checkNewPassword("😀😀😀😀😀😀😀a"), { ok: true });
  assert.deepEqual(checkNewPassword("😀😀😀😀😀😀a"), { ok: false, message: "新しいパスワードは8文字以上にしてください" });
});

test("72バイトまで（全角24文字は通り、25文字は長すぎる）", () => {
  assert.deepEqual(checkNewPassword("あ".repeat(24)), { ok: true });
  assert.deepEqual(checkNewPassword("あ".repeat(25)), { ok: false, message: "新しいパスワードが長すぎます（72バイトまで。全角なら24文字程度）" });
});

test("今と同じパスワードにはできない", () => {
  assert.deepEqual(checkNewPassword(PASSWORD_IN_USE), { ok: false, message: "現在と同じパスワードにはできません" });
});

test("「もう一度」が違えば、一致しないと言う", () => {
  assert.deepEqual(checkNewPassword("new-pass-123", "new-pass-124"), { ok: false, message: "新しいパスワード（確認）が一致しません" });
});

test("決まりは上から順に確かめる（短くて一致しないときは、8文字の方を言う）", () => {
  assert.deepEqual(checkNewPassword("short", "other"), { ok: false, message: "新しいパスワードは8文字以上にしてください" });
});
