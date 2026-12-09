// =========================================
// tools/rewrite-check/test/check-modules.test.mjs
// check-modules.mjs（ES モジュールのつながりを確かめる道具）のテスト
// =========================================
import test from "node:test";
import assert from "node:assert/strict";
import { checkModules } from "../check-modules.mjs";

const page = (scriptPath) => `<!doctype html>\n<body>\n<script type="module" src="${scriptPath}"></script>\n</body>\n`;
const html = new Map([["index.html", page("js/chat/page.js")]]);
const okPage = 'import * as DialogFocus from "./dialog-focus.js";\nDialogFocus.opened();\n';
const files = (pageSource, focusSource = "export function opened() {}\n") => new Map([
  ["js/chat/page.js", pageSource],
  ["js/chat/dialog-focus.js", focusSource],
]);

test("決まりどおりのファイルは、エラーが出ない", () => {
  assert.deepEqual(checkModules(files(okPage), html, []).errors, []);
});

test("読み込んだファイルにない名前を使うと、エラーになる", () => {
  const { errors } = checkModules(files(okPage.replace("opened()", "opend()")), html, []);
  assert.match(errors.join("\n"), /opend/);
});

test("名前を並べる import は、エラーになる", () => {
  const { errors } = checkModules(files('import { opened } from "./dialog-focus.js";\nopened();\n'), html, []);
  assert.match(errors.join("\n"), /import \* as/);
});

test("付けた名前が、ファイルの名前と合わないか、ブラウザの名前と同じなら、エラーになる", () => {
  const wrong = checkModules(files(okPage.replaceAll("DialogFocus", "Focus")), html, []);
  assert.match(wrong.errors.join("\n"), /DialogFocus/);
  const browser = checkModules(new Map([
    ["js/chat/page.js", 'import * as History from "./history.js";\nHistory.ensure();\n'],
    ["js/chat/history.js", "export function ensure() {}\n"],
  ]), html, []);
  assert.match(browser.errors.join("\n"), /ブラウザ/);
});

test("読み込みが輪になると、エラーになる", () => {
  const { errors } = checkModules(files(okPage, 'import * as Page from "./page.js";\nexport function opened() { return Page; }\n'), html, []);
  assert.match(errors.join("\n"), /輪/);
});

test("page.js のほかで、上の段で document を使うと、エラーになる", () => {
  const focus = 'const box = document.getElementById("x");\nexport function opened() { return box; }\n';
  assert.match(checkModules(files(okPage, focus), html, []).errors.join("\n"), /上の段/);
});

test("HTML が page.js のほかも読み込むと、エラーになる", () => {
  const twoScripts = new Map([["index.html", page("js/chat/page.js") + '<script src="js/chat/dialog-focus.js"></script>\n']]);
  assert.match(checkModules(files(okPage), twoScripts, []).errors.join("\n"), /HTML/);
});

test("どこからも使われない export は、知らせに出る（テストが使う名前は除く）", () => {
  const focus = "export function opened() {}\nexport function closing() {}\nexport function isOpen() {}\n";
  const { errors, notes } = checkModules(files(okPage, focus), html, ['const { isOpen } = require("../js/chat/dialog-focus");']);
  assert.deepEqual(errors, []);
  assert.match(notes.join("\n"), /closing/);
  assert.doesNotMatch(notes.join("\n"), /isOpen/);
});
