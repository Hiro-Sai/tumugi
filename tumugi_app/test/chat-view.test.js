// =========================================
// test/chat-view.test.js
// js/chat/chat-view.js の単体テスト（実行：npm test）
//   - 日付と時刻は、その PC の時刻（ローカル）で作る。chat-view.js が、ローカルの時刻で扱うため
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const {
  formatTime, formatHeaderDate, dayKey, dayLabel, needsDaySeparator, statusText, STARTERS,
  MAX_INPUT_CHARS, inputLength, isInputTooLong, inputCountText,
} = require("../js/chat/chat-view");

// その PC の時刻の Date を返す。new Date と違い、月は 1 から数える
const localDate = (year, month, day, hour = 0, minute = 0) => new Date(year, month - 1, day, hour, minute);

// -----------------------------------------
// 時刻・日付
// -----------------------------------------

test("formatTime: 24時間表記で、時と分をゼロ埋めする", () => {
  assert.equal(formatTime(localDate(2026, 11, 11, 9, 5)), "09:05");
  assert.equal(formatTime(localDate(2026, 11, 11, 0, 0)), "00:00");
  assert.equal(formatTime(localDate(2026, 11, 11, 18, 42)), "18:42");
  assert.equal(formatTime(localDate(2026, 11, 11, 23, 59)), "23:59");
});

test("formatHeaderDate: 月日と曜日を出す（水・日・土）", () => {
  assert.equal(formatHeaderDate(localDate(2026, 11, 11)), "11月11日（水）");
  assert.equal(formatHeaderDate(localDate(2026, 11, 15)), "11月15日（日）");
  assert.equal(formatHeaderDate(localDate(2026, 11, 14)), "11月14日（土）");
  assert.equal(formatHeaderDate(localDate(2027, 1, 1)), "1月1日（金）");
});

test("dayKey: その PC の日付を YYYY-MM-DD にする", () => {
  assert.equal(dayKey(localDate(2026, 11, 11, 18, 42)), "2026-11-11");
  assert.equal(dayKey(localDate(2026, 1, 5, 0, 0)), "2026-01-05");
  assert.equal(dayKey(localDate(2026, 12, 31, 23, 59)), "2026-12-31");
});

test("dayLabel: 同じ日は「今日」、前の日は「昨日」", () => {
  const now = localDate(2026, 11, 11, 18, 0);
  assert.equal(dayLabel(localDate(2026, 11, 11, 0, 1), now), "今日");
  assert.equal(dayLabel(localDate(2026, 11, 10, 23, 59), now), "昨日");
});

test("dayLabel: それより前は日付の表記、年をまたぐ昨日も「昨日」", () => {
  assert.equal(dayLabel(localDate(2026, 11, 9, 12, 0), localDate(2026, 11, 11, 18, 0)), "11月9日（月）");
  assert.equal(dayLabel(localDate(2026, 12, 31, 23, 0), localDate(2027, 1, 1, 10, 0)), "昨日");
  assert.equal(dayLabel(localDate(2026, 10, 31, 12, 0), localDate(2026, 11, 1, 9, 0)), "昨日");
});

test("needsDaySeparator: 最初の発言と、日が変わったときだけ true", () => {
  assert.equal(needsDaySeparator(null, localDate(2026, 11, 11, 18, 0)), true);
  assert.equal(needsDaySeparator("2026-11-11", localDate(2026, 11, 11, 18, 0)), false);
  assert.equal(needsDaySeparator("2026-11-11", localDate(2026, 11, 11, 23, 59)), false);
  assert.equal(needsDaySeparator("2026-11-11", localDate(2026, 11, 12, 0, 0)), true);
});

// -----------------------------------------
// 状態の文・話題の例
// -----------------------------------------
test("statusText: 話している・考えている・聞いている（両方 true なら話している）", () => {
  assert.equal(statusText({ isBusy: false, isSpeaking: false }), "話を聞いています");
  assert.equal(statusText({ isBusy: true, isSpeaking: false }), "考えています");
  assert.equal(statusText({ isBusy: false, isSpeaking: true }), "話しています");
  assert.equal(statusText({ isBusy: true, isSpeaking: true }), "話しています");
});

test("statusText: ログインの期限が切れたら、ログインを待っている（話しているあいだは、話している）", () => {
  assert.equal(statusText({ isBusy: false, isSpeaking: false, isSessionExpired: true }), "ログインを待っています");
  assert.equal(statusText({ isBusy: true, isSpeaking: false, isSessionExpired: true }), "ログインを待っています");
  assert.equal(statusText({ isBusy: false, isSpeaking: true, isSessionExpired: true }), "話しています");
});

test("STARTERS: 4つあり、label と text が空でなく、書き換えられない", () => {
  assert.equal(STARTERS.length, 4);
  for (const starter of STARTERS) {
    assert.equal(typeof starter.label, "string");
    assert.equal(typeof starter.text, "string");
    assert.ok(starter.label.length > 0);
    assert.ok(starter.text.length > 0);
    assert.ok(Object.isFrozen(starter));
  }
  assert.ok(Object.isFrozen(STARTERS));
  assert.deepEqual(STARTERS.map((starter) => starter.label), ["今日の出来事", "仕事の悩み", "人間関係", "雑談したい"]);
  assert.throws(() => { "use strict"; STARTERS.push({ label: "x", text: "y" }); }, TypeError);
});

// -----------------------------------------
// 入力の文字数（つむぎへの1回の発言は1000文字まで）
// -----------------------------------------
test("inputLength: 送るときと同じく前後の空白を除き、絵文字も1文字と数える", () => {
  assert.equal(inputLength("こんにちは"), 5);
  assert.equal(inputLength("  こんにちは\n"), 5);
  assert.equal(inputLength("　こんにちは　"), 5); // 全角の空白
  assert.equal(inputLength("一行目\n二行目"), 7); // 間の改行は1文字
  assert.equal(inputLength("😊"), 1);              // "😊".length は 2
  assert.equal(inputLength(""), 0);
  assert.equal(inputLength(undefined), 0);
});

test("isInputTooLong: 1000文字までは送れて、1001文字からは送れない", () => {
  assert.equal(MAX_INPUT_CHARS, 1000);
  assert.equal(isInputTooLong("あ".repeat(1000)), false);
  assert.equal(isInputTooLong("あ".repeat(1001)), true);
  assert.equal(isInputTooLong("あ".repeat(1000) + "  \n"), false); // 後ろの空白は数えない
  assert.equal(isInputTooLong("😊".repeat(1000)), false);          // JavaScript の長さでは 2000
});

test("inputCountText: 残りが200文字を切るまでは、何も出さない", () => {
  assert.equal(inputCountText(""), "");
  assert.equal(inputCountText("今日あったことを聞いてほしい。"), "");
  assert.equal(inputCountText("あ".repeat(800)), ""); // 残り200文字
});

test("inputCountText: 残りが200文字を切ったら、残りの文字数を出す", () => {
  assert.equal(inputCountText("あ".repeat(801)), "残り199文字");
  assert.equal(inputCountText("あ".repeat(1000)), "残り0文字");
});

test("inputCountText: 上限を超えたら、上限と、減らす文字数を出す", () => {
  assert.equal(inputCountText("あ".repeat(1001)), "1000文字までです（あと1文字減らしてください）");
  assert.equal(inputCountText("あ".repeat(1030)), "1000文字までです（あと30文字減らしてください）");
});
