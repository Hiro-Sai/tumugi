// =========================================
// test/crisis-support.test.js
// 危機の案内（相談先。js/chat/crisis-support.js）のテスト（実行：npm test）
//   - 案内の文（CRISIS_SUPPORT_LINES）と、それを出す関数は、Electron の画面の中でしか動かないため、
//     js/ の下のソースの文字で、次のことを見る：
//       - 電話の窓口2つ（よりそいホットライン・#いのちSOS）の番号と、チャットの窓口（あなたのいばしょ）が入っている
//       - 3つの文を、すべて画面に出して読み、会話の履歴にも残す（showCrisisSupportMessages が3つとも渡す）
//   - 番号は命に関わるので、うっかり消したり、打ちまちがえたりしたときに、落ちるようにする
//   - 番号と時間は、厚生労働省「まもろうよ こころ」で確かめた（2026-12-02）。変わったときは、案内とこのテストを一緒に直す
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");
const vm     = require("vm");

const { readAppFile, listAppFiles, findFunction } = require("../test-helpers/source-code");

// CRISIS_SUPPORT_LINES の中身（Object.freeze([...]) の配列）を取り出して、文の配列にする。
// js/ の下の全部のファイルから探し、定義がちょうど1つでなければ落ちる
function crisisSupportLines() {
  const definitions = listAppFiles("js")
    .map((file) => readAppFile(file).match(/const CRISIS_SUPPORT_LINES = Object\.freeze\((\[[\s\S]*?\])\);/))
    .filter(Boolean);
  assert.equal(definitions.length, 1, `CRISIS_SUPPORT_LINES の定義が ${definitions.length} 個見つかった`);
  return Array.from(vm.runInNewContext(definitions[0][1]));
}

test("危機の案内：電話2つの番号と、チャットの窓口が入っている", () => {
  const lines = crisisSupportLines();
  assert.equal(lines.length, 3);
  const joinedLines = lines.join("");
  assert.ok(joinedLines.includes("よりそいホットライン（0120-279-338）"), "よりそいホットラインの番号がない");
  assert.ok(joinedLines.includes("#いのちSOS（0120-061-338）"), "#いのちSOS の番号がない");
  assert.ok(joinedLines.includes("「あなたのいばしょ」"), "あなたのいばしょ（チャット）がない");
});

test("危機の案内：3つの文を、すべて画面に出して読み、会話の履歴にも残す", () => {
  const functionSource = findFunction("showCrisisSupportMessages").source;
  assert.match(functionSource, /showAndSpeakReply\(CRISIS_SUPPORT_LINES\[0\], CRISIS_SUPPORT_LINES\[1\], CRISIS_SUPPORT_LINES\[2\]\)/);
  // 次の判定と返事が、案内したことを知ったうえで動けるように、3つをつないで履歴に足す
  assert.match(functionSource, /\bConversation\.addExchange\(conversation, userText, CRISIS_SUPPORT_LINES\.join\(/);
});
