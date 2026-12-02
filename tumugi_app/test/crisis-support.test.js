// =========================================
// test/crisis-support.test.js
// 危機の案内（相談先）のテスト（実行：npm test。レビューの D2）
// 案内の文（js/script.js の CRISIS_SUPPORT_LINES）は Electron の画面の中でしか動かないため、ソースの文字で、次のことを見る：
//   - 電話の窓口2つ（よりそいホットライン・#いのちSOS）の番号と、チャットの窓口（あなたのいばしょ）が入っている
//   - 3つの文を、すべて画面に出して読む（showCrisisSupportMessages が3つとも渡す）
// 番号は命に関わるので、うっかり消したり、打ちまちがえたりしたときに、落ちるようにする。
// 番号と時間は、厚生労働省「まもろうよ こころ」で確かめた（2026-12-02）。変わったときは、案内とこのテストを一緒に直す。
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");
const fs     = require("fs");
const path   = require("path");
const vm     = require("vm");

const script = fs.readFileSync(path.join(__dirname, "..", "js/script.js"), "utf8");

// CRISIS_SUPPORT_LINES の中身（Object.freeze([...]) の配列）を取り出して、文の配列にする
function crisisSupportLines() {
  const m = script.match(/const CRISIS_SUPPORT_LINES = Object\.freeze\((\[[\s\S]*?\])\);/);
  assert.ok(m, "CRISIS_SUPPORT_LINES が見つからない");
  return Array.from(vm.runInNewContext(m[1]));
}

// トップレベルの関数の中身（function name( から、行の頭の } まで）
function topLevelFunction(name) {
  const start = script.search(new RegExp(`^(?:async )?function ${name}\\(`, "m"));
  assert.ok(start >= 0, `${name} が見つからない`);
  return script.slice(start, script.indexOf("\n}", start) + 2);
}

test("危機の案内：電話2つの番号と、チャットの窓口が入っている", () => {
  const lines = crisisSupportLines();
  assert.equal(lines.length, 3);
  const all = lines.join("");
  assert.ok(all.includes("よりそいホットライン（0120-279-338）"), "よりそいホットラインの番号がない");
  assert.ok(all.includes("#いのちSOS（0120-061-338）"), "#いのちSOS の番号がない");
  assert.ok(all.includes("「あなたのいばしょ」"), "あなたのいばしょ（チャット）がない");
});

test("危機の案内：3つの文を、すべて画面に出して読み、会話の履歴にも残す", () => {
  const body = topLevelFunction("showCrisisSupportMessages");
  assert.match(body, /showTwoPartResponse\(CRISIS_SUPPORT_LINES\[0\], CRISIS_SUPPORT_LINES\[1\], CRISIS_SUPPORT_LINES\[2\]\)/);
  // 次の判定と返事が、案内したことを知ったうえで動けるように、3つをつないで履歴に足す
  assert.match(body, /TumugiConversation\.addExchange\(conv, userText, CRISIS_SUPPORT_LINES\.join\(/);
});
