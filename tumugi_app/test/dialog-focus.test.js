// =========================================
// test/dialog-focus.test.js
// 重ねる窓のキーボード操作（js/chat/dialog-focus.js）と、画面の読み上げの印のテスト（実行：npm test）
// 窓の動き（カーソルを移す・inert・Esc で閉じる）は Electron の画面の中でしか動かないため、
//   - 画面に触らない2つの関数（Tab で回る順番・Esc の見分け）は、関数を呼んで確かめる
//   - index.html・login.html・js/chat/ のファイルは、ソースの文字で見る（窓の印・入力欄の名前・開け閉めが部品を通ること・キーの受け取りの登録）
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const { nextFocusIndex, isCloseKey } = require("../js/chat/dialog-focus");
const { readAppFile, listAppFiles, findFunction } = require("../test-helpers/source-code");

const indexHtml = readAppFile("index.html");
const loginHtml = readAppFile("login.html");

// 会話の画面の JS（js/chat/ の下のフォルダまで）を、[道, 中身] の組で返す
function readChatSources() {
  return listAppFiles("js/chat").map((file) => [file, readAppFile(file)]);
}

// index.html の窓（.over のすぐ内側の role="dialog"）を、外側の id と、窓の属性の組で取り出す
function findDialogs() {
  return [...indexHtml.matchAll(/<div id="(\w+)" class="over"[^>]*>\s*<div ([^>]*role="dialog"[^>]*)>/g)]
    .map((match) => ({ id: match[1], attributes: match[2] }));
}

test("nextFocusIndex: Tab は次へ進み、最後の次は最初に戻る。Shift+Tab は逆に回る", () => {
  assert.equal(nextFocusIndex(0, 3, false), 1);
  assert.equal(nextFocusIndex(2, 3, false), 0);
  assert.equal(nextFocusIndex(1, 3, true), 0);
  assert.equal(nextFocusIndex(0, 3, true), 2);
});

test("nextFocusIndex: 窓そのもの（一覧にない所）からは、Tab で最初、Shift+Tab で最後。移れるものがなければ -1", () => {
  assert.equal(nextFocusIndex(-1, 3, false), 0);
  assert.equal(nextFocusIndex(-1, 3, true), 2);
  assert.equal(nextFocusIndex(5, 3, false), 0);
  assert.equal(nextFocusIndex(-1, 0, false), -1);
  assert.equal(nextFocusIndex(0, 0, true), -1);
});

test("isCloseKey: 閉じるのは Esc だけで、日本語の変換中の Esc では閉じない", () => {
  assert.equal(isCloseKey({ key: "Escape" }), true);
  assert.equal(isCloseKey({ key: "Escape", isComposing: true }), false);
  assert.equal(isCloseKey({ key: "Escape", keyCode: 229 }), false);
  assert.equal(isCloseKey({ key: "Enter" }), false);
  assert.equal(isCloseKey(null), false);
});

test("index.html: 5つの窓に、窓の印（aria-modal・題・カーソルの置き場）がそろっている", () => {
  const dialogs = findDialogs();
  assert.deepEqual(dialogs.map((dialog) => dialog.id), ["memoryModal", "promptModal", "creditModal", "noticeModal", "setupModal"]);
  // 窓を足したのに、窓の印を付け忘れた（findDialogs の形で拾えない）ときに落ちるように、.over の数とも比べる
  assert.equal((indexHtml.match(/class="over"/g) || []).length, dialogs.length);
  for (const { id, attributes } of dialogs) {
    assert.match(attributes, /aria-modal="true"/, `${id} に aria-modal がない`);
    assert.match(attributes, /tabindex="-1"/, `${id} に tabindex="-1" がない`);
    const titleMatch = attributes.match(/aria-labelledby="([^"]+)"/);
    assert.ok(titleMatch, `${id} に aria-labelledby がない`);
    assert.ok(indexHtml.includes(`id="${titleMatch[1]}"`), `${id} の題（${titleMatch[1]}）がない`);
  }
});

test("index.html・login.html: 入力欄には、どれも名前（label か aria-label）があり、ログインのエラーは出たときに読み上げる", () => {
  for (const [name, html] of [["index.html", indexHtml], ["login.html", loginHtml]]) {
    const labelledIds = new Set([...html.matchAll(/<label for="([^"]+)"/g)].map((match) => match[1]));
    const fields = [...html.matchAll(/<(input|textarea|select)\b([^>]*)>/g)];
    assert.ok(fields.length > 0, `${name} の入力欄が見つからない`);
    for (const [, tag, attributes] of fields) {
      if (/type="hidden"/.test(attributes)) continue;
      const id = (attributes.match(/\bid="([^"]+)"/) || [])[1];
      const hasAriaLabel = /aria-label="[^"]+"/.test(attributes);
      const hasLabelElement = id !== undefined && labelledIds.has(id);
      assert.ok(hasAriaLabel || hasLabelElement, `${name} の ${id || tag} に名前がない`);
    }
    for (const id of labelledIds) assert.ok(html.includes(`id="${id}"`), `${name} の label for="${id}" の先がない`);
  }
  for (const id of ["loginError", "firstPasswordError"]) {
    assert.match(loginHtml, new RegExp(`<p id="${id}"[^>]*role="alert"`), `${id} に role="alert" がない`);
  }
});

test("会話の画面：5つの窓の開け閉めは部品を通り、Esc で閉じるのは記憶・設定・クレジットの3つだけ", () => {
  const closerByOpener = { openMemoryModal: "closeMemoryModal", openSettingsModal: "closeSettingsModal", openCreditModal: "closeCreditModal" };
  for (const [open, close] of Object.entries(closerByOpener)) {
    assert.match(findFunction(open).source, new RegExp(`\\bDialogFocus\\.opened\\(modal, \\{ onEscape: ${close} \\}\\)`));
    assert.match(findFunction(close).source, /\bDialogFocus\.closing\(modal, Input\.focusTextInputWhenReady\)/);
  }
  // 同意と「はじめに」は、ボタンで選ぶまで閉じない（Esc を渡さない）
  for (const [show, hide] of [["showNoticeModal", "hideNoticeModal"], ["showSetupModal", "hideSetupModal"]]) {
    assert.match(findFunction(show).source, /\bDialogFocus\.opened\(modal\)/);
    assert.doesNotMatch(findFunction(show).source, /onEscape/);
    assert.match(findFunction(hide).source, /\bDialogFocus\.closing\(modal, Input\.focusTextInputWhenReady\)/);
  }
  const onEscapeCount = readChatSources().reduce((sum, [, source]) => sum + (source.match(/onEscape:/g) || []).length, 0);
  assert.equal(onEscapeCount, 3);
});

test("会話の画面：DialogFocus を使うファイルは dialog-focus.js を import で読み込み、窓のキーの受け取りは document に1回だけ登録する", () => {
  const chatSources = readChatSources();
  const dialogFocusUsers = chatSources.filter(([, source]) => /\bDialogFocus\./.test(source));
  assert.ok(dialogFocusUsers.length >= 1, "DialogFocus を使うファイルが見つからない");
  for (const [name, source] of dialogFocusUsers) {
    assert.match(source, /^import \* as DialogFocus from "(?:\.\/|(?:\.\.\/)+)dialog-focus\.js";$/m, `${name} が dialog-focus.js を読み込んでいない`);
  }
  // dialog-focus.js は自分では登録しない。この登録がないと、窓の Tab と Esc だけが黙って効かなくなる
  const registeringFiles = chatSources.flatMap(([name, source]) =>
    (source.match(/^document\.addEventListener\("keydown", DialogFocus\.onKeydown\);$/gm) || []).map(() => name));
  assert.equal(registeringFiles.length, 1, `窓のキーの受け取りの登録が ${registeringFiles.length} 個（${registeringFiles.join("・")}）`);
});
