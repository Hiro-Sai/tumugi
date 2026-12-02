// =========================================
// test/dialog-focus.test.js
// 重ねる窓のキーボード操作（js/dialog-focus.js）と、画面の読み上げの印のテスト（実行：npm test。レビューの D9）
// 窓の動き（カーソルを移す・inert・Esc で閉じる）は Electron の画面の中でしか動かないため、
//   - 画面に触らない2つの関数（Tab で回る順番・Esc の見分け）は、関数を呼んで確かめる
//   - index.html・login.html・script.js は、ソースの文字で見る（窓の印・入力欄の名前・開け閉めが部品を通ること）
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");
const fs     = require("fs");
const path   = require("path");

const { nextFocusIndex, isCloseKey } = require("../js/dialog-focus");

const appDir    = path.join(__dirname, "..");
const read      = (name) => fs.readFileSync(path.join(appDir, name), "utf8");
const indexHtml = read("index.html");
const loginHtml = read("login.html");
const script    = read("js/script.js");

// トップレベルの関数の中身（function name( から、行の頭の } まで）
function topLevelFunction(name) {
  const start = script.search(new RegExp(`^(?:async )?function ${name}\\(`, "m"));
  assert.ok(start >= 0, `${name} が見つからない`);
  return script.slice(start, script.indexOf("\n}", start) + 2);
}

// index.html の窓（.over のすぐ内側の role="dialog"）を、外側の id と、窓の属性の組で取り出す
function dialogs() {
  return [...indexHtml.matchAll(/<div id="(\w+)" class="over"[^>]*>\s*<div ([^>]*role="dialog"[^>]*)>/g)]
    .map((m) => ({ id: m[1], attrs: m[2] }));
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
  const list = dialogs();
  assert.deepEqual(list.map((d) => d.id), ["memoryModal", "promptModal", "creditModal", "noticeModal", "setupModal"]);
  // 窓を足したのに、窓の印を付け忘れた（上の形で拾えない）ときに落ちるように、.over の数とも比べる
  assert.equal((indexHtml.match(/class="over"/g) || []).length, list.length);
  for (const { id, attrs } of list) {
    assert.match(attrs, /aria-modal="true"/, `${id} に aria-modal がない`);
    assert.match(attrs, /tabindex="-1"/, `${id} に tabindex="-1" がない`);
    const title = attrs.match(/aria-labelledby="([^"]+)"/);
    assert.ok(title, `${id} に aria-labelledby がない`);
    assert.ok(indexHtml.includes(`id="${title[1]}"`), `${id} の題（${title[1]}）がない`);
  }
});

test("index.html・login.html: 入力欄には、どれも名前（label か aria-label）があり、ログインのエラーは出たときに読み上げる", () => {
  for (const [name, html] of [["index.html", indexHtml], ["login.html", loginHtml]]) {
    const labelFor = new Set([...html.matchAll(/<label for="([^"]+)"/g)].map((m) => m[1]));
    const fields = [...html.matchAll(/<(input|textarea|select)\b([^>]*)>/g)];
    assert.ok(fields.length > 0, `${name} の入力欄が見つからない`);
    for (const [, tag, attrs] of fields) {
      if (/type="hidden"/.test(attrs)) continue;
      const id = (attrs.match(/\bid="([^"]+)"/) || [])[1];
      assert.ok(/aria-label="[^"]+"/.test(attrs) || (id && labelFor.has(id)), `${name} の ${id || tag} に名前がない`);
    }
    for (const id of labelFor) assert.ok(html.includes(`id="${id}"`), `${name} の label for="${id}" の先がない`);
  }
  for (const id of ["loginError", "firstPasswordError"]) {
    assert.match(loginHtml, new RegExp(`<p id="${id}"[^>]*role="alert"`), `${id} に role="alert" がない`);
  }
});

test("script.js: 5つの窓の開け閉めは部品を通り、Esc で閉じるのは記憶・設定・クレジットの3つだけ", () => {
  const closeOnEscape = { openMemoryModal: "closeMemoryModal", openPromptModal: "closePromptModal", openCreditModal: "closeCreditModal" };
  for (const [open, close] of Object.entries(closeOnEscape)) {
    assert.match(topLevelFunction(open), new RegExp(`TumugiDialogFocus\\.opened\\(modal, \\{ onEscape: ${close} \\}\\)`));
    assert.match(topLevelFunction(close), /TumugiDialogFocus\.closing\(modal, focusTextInputWhenReady\)/);
  }
  // 同意と「はじめに」は、ボタンで選ぶまで閉じない（Esc を渡さない）
  for (const [show, hide] of [["showNoticeModal", "hideNoticeModal"], ["showSetupModal", "hideSetupModal"]]) {
    assert.match(topLevelFunction(show), /TumugiDialogFocus\.opened\(modal\)/);
    assert.doesNotMatch(topLevelFunction(show), /onEscape/);
    assert.match(topLevelFunction(hide), /TumugiDialogFocus\.closing\(modal, focusTextInputWhenReady\)/);
  }
  assert.equal((script.match(/onEscape:/g) || []).length, 3);
});

test("index.html: dialog-focus.js を script.js より先に読み込む", () => {
  const part = indexHtml.indexOf('<script src="js/dialog-focus.js"></script>');
  const main = indexHtml.indexOf('<script src="js/script.js"></script>');
  assert.ok(part >= 0, "dialog-focus.js を読み込んでいない");
  assert.ok(main > part, "dialog-focus.js が script.js より後ろにある");
});
