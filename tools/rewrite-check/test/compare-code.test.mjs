// =========================================
// tools/rewrite-check/test/compare-code.test.mjs
// compare-code.mjs（書き直しの前と後で、文字・キー・名前を比べる道具）のテスト
// =========================================
import test from "node:test";
import assert from "node:assert/strict";
import { collectJs, collectPhp, collectHtml, compareBags, compareGroup } from "../compare-code.mjs";

test("コメントだけ変えても、違いは出ない", () => {
  const difference = compareBags(collectJs('// 古い説明\nconst a = "x";').strings, collectJs('// 新しい説明\nconst a = "x";').strings);
  assert.equal(difference.removed.size + difference.added.size, 0);
});

test("文字を別のファイルに移しても、同じまとまりの中なら違いは出ない", () => {
  const before = new Map([["a.js", 'export const A = "x";'], ["b.js", "export const B = 1;"]]);
  const after = new Map([["a.js", "export const A = 1;"], ["b.js", 'export const B = "x";']]);
  assert.equal(compareGroup("画面の JS", before, after, "js").differenceCount, 0);
});

test("文字を変えると、消えたものと増えたものに出る", () => {
  const difference = compareBags(collectJs('show("こんにちは");').strings, collectJs('show("こんばんは");').strings);
  assert.deepEqual([...difference.removed.keys()], ['"こんにちは"']);
  assert.deepEqual([...difference.added.keys()], ['"こんばんは"']);
});

test("短く書いたキーの変数の名前を変えると、キーの違いに出る", () => {
  const difference = compareBags(collectJs("send({ emotion });").keys, collectJs("send({ userEmotion });").keys);
  assert.deepEqual([...difference.removed.keys()], ["emotion"]);
  assert.deepEqual([...difference.added.keys()], ["userEmotion"]);
});

test("正規表現と、a.b の b の名前も比べる", () => {
  const before = collectJs("x.match(/TumugiOllama/); res.status;");
  const after = collectJs("x.match(/Ollama/); res.statusCode;");
  assert.equal(compareBags(before.strings, after.strings).removed.size, 1);
  assert.deepEqual([...compareBags(before.members, after.members).added.keys()], ["statusCode"]);
});

test("PHP の文字は、コメントの中を除いて拾う", () => {
  const { strings } = collectPhp("<?php\n// 'コメント'\n# \"これも\"\n/* 'まだ' */\n$a = 'x'; $b = \"y\\\"z\";\n");
  assert.deepEqual(strings, ["'x'", '"y\\"z"']);
});

test("HTML は、script の行とコメントを除いて、行で比べる", () => {
  const { lines } = collectHtml('<p>文</p>\n  <script src="js/a.js"></script>\n<!-- メモ\n  続き -->\n<p>次</p>\n');
  assert.deepEqual(lines, ["<p>文</p>", "<p>次</p>"]);
});

test("前にも後にもファイルがないまとまりは、エラーにする", () => {
  assert.throws(() => compareGroup("画面の JS", new Map(), new Map(), "js"), /ファイルが1つもない/);
});
