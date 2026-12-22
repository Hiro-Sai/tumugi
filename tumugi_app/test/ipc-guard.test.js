// =========================================
// test/ipc-guard.test.js
// main/ipc-guard.js（画面から来た IPC を受けてよいかの確かめ）と、その使われ方のテスト（実行：npm test）
//   - IPC は、アプリの画面からだけ受ける（外の画面や iframe に、main 側の働きを使わせないため）
//   - 保存の IPC は、決まったキーだけ通す（社員ごとの記憶などを、この IPC で読み書きさせないため）
//   - ログインの情報は、ディスクに保存しない（ログアウトせずに閉じても、トークンが残らないように）
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");
const path   = require("path");
const { pathToFileURL } = require("url");

const { STORE_KEYS, SESSION_KEYS, isAllowedStoreKey, isSessionKey, isTrustedSender } = require("../main/ipc-guard");
const { readAppFile, listAppFiles, findFunction } = require("../test-helpers/source-code");

// main 側（main/app-dir.js）と同じく、アプリのフォルダ（このテストの1つ上）を使う。
// このフォルダの名前に日本語が入っていても、正しく確かめられることも見る
const appDir    = path.join(__dirname, "..");
// 道の部分をつないで、file: の URL にする
const toFileUrl = (...parts) => pathToFileURL(path.join(...parts)).href;
// いちばん外の枠（親のない枠）の偽物
const topFrame  = (url) => ({ url, parent: null });
// frame から送られた IPC のイベントの偽物
const eventFrom = (frame) => ({ senderFrame: frame });

// -----------------------------------------
// isTrustedSender（IPC の送り主の確かめ）
// -----------------------------------------
test("isTrustedSender: アプリのフォルダの HTML を開いた、いちばん外の枠からなら受け付ける", () => {
  for (const name of ["login.html", "index.html", "admin-dashboard.html"]) {
    assert.equal(isTrustedSender(eventFrom(topFrame(toFileUrl(appDir, name))), appDir), true, name);
  }
});

test("isTrustedSender: HTML の中の枠（iframe）からは断る", () => {
  const parent = topFrame(toFileUrl(appDir, "index.html"));
  const child  = { url: toFileUrl(appDir, "index.html"), parent };
  assert.equal(isTrustedSender(eventFrom(child), appDir), false);
});

test("isTrustedSender: アプリの外の画面や、HTML でないものからは断る", () => {
  for (const url of [
    "https://example.com/",
    "about:blank",
    "data:text/html,<p>x</p>",
    "devtools://devtools/bundled/inspector.html",
    toFileUrl(appDir, "js", "shared", "auth.js"),
    toFileUrl(appDir, "..", "outside.html"),
    pathToFileURL(appDir).href,
    "",
    undefined,
  ]) {
    assert.equal(isTrustedSender(eventFrom(topFrame(url)), appDir), false, String(url));
  }
});

test("isTrustedSender: 送り主の枠がない・読めないときは断る", () => {
  assert.equal(isTrustedSender(eventFrom(null), appDir), false);
  assert.equal(isTrustedSender({}, appDir), false);
  assert.equal(isTrustedSender(undefined, appDir), false);

  // 枠が先に消えていると、読むときに例外になることがある
  const throwDisposedError = () => { throw new Error("Render frame was disposed"); };
  assert.equal(isTrustedSender({ get senderFrame() { return throwDisposedError(); } }, appDir), false);
  assert.equal(isTrustedSender(eventFrom({ parent: null, get url() { return throwDisposedError(); } }), appDir), false);
});

// -----------------------------------------
// isAllowedStoreKey（保存の IPC で通すキー）
// -----------------------------------------
test("isAllowedStoreKey: 決めた6つのキーだけ通す", () => {
  assert.deepEqual([...STORE_KEYS].sort(), [
    "auth_department",
    "auth_employee_id",
    "auth_expires_at",
    "auth_is_admin",
    "auth_token",
    "emotion_consent_map",
  ]);
  for (const key of STORE_KEYS) assert.equal(isAllowedStoreKey(key), true, key);
});

test("isAllowedStoreKey: ほかのキーや、文字でないものは通さない", () => {
  for (const key of [
    "memory_1",
    "auth_",
    "auth_token2",
    "AUTH_TOKEN",
    " auth_token",
    "auth_token ",
    "",
    undefined,
    null,
    1,
    ["auth_token"],
    { toString: () => "auth_token" },
  ]) {
    assert.equal(isAllowedStoreKey(key), false, `${typeof key}: ${String(key)}`);
  }
});

// 画面側（js/ の下の .js。下のフォルダまで）をつないだソース。
// 下のフォルダを読めずに、見張らないまま通るのを防ぐため、読んだファイルの数も確かめる
function readScreenSource() {
  const files = listAppFiles("js");
  assert.ok(files.length >= 17, `画面の JS が ${files.length} 個しか見つからない`);
  return files.map(readAppFile).join("\n");
}

// 画面側が保存の IPC に渡すキーと、STORE_KEYS がちょうど同じか。
// キーを足して STORE_KEYS を直し忘れる（画面が動かなくなる）のと、使わなくなったキーを残すのを防ぐ
test("STORE_KEYS: 画面側が保存の IPC に渡すキーと、ちょうど同じ", () => {
  const source = readScreenSource();

  // 保存の IPC の呼び出しは、どれも1つ目にキーの定数（〜_KEY）を渡している
  const names = new Set();
  for (const match of source.matchAll(/electronAPI\.store(?:Get|Set|Delete)\(\s*([^\s,)]+)/g)) {
    // ほかのファイルの定数には、読み込んだ名前が前に付く（Auth.AUTH_EMPLOYEE_KEY）
    const name = match[1].replace(/^[A-Z][A-Za-z]*\./, "");
    assert.match(name, /^[A-Z][A-Z0-9_]*_KEY$/, `キーは定数で渡す: ${match[1]}`);
    names.add(name);
  }
  assert.ok(names.size > 0, "保存の IPC の呼び出しが見つからない");

  const values = new Set();
  for (const name of names) {
    const definition = source.match(new RegExp(`const\\s+${name}\\s*=\\s*"([^"]+)"`));
    assert.ok(definition, `定数の定義が見つからない: ${name}`);
    values.add(definition[1]);
  }
  assert.deepEqual([...values].sort(), [...STORE_KEYS].sort());
});

// -----------------------------------------
// isSessionKey（ディスクに保存せず、メモリにだけ置くキー）
// トークンなどのログインの情報を、保存のファイルに残さないため。
// -----------------------------------------
test("isSessionKey: ログインの情報の5つだけで、どれも保存の IPC で通すキー（同意などは入れない）", () => {
  assert.deepEqual([...SESSION_KEYS].sort(), [
    "auth_department",
    "auth_employee_id",
    "auth_expires_at",
    "auth_is_admin",
    "auth_token",
  ]);
  for (const key of SESSION_KEYS) {
    assert.equal(isAllowedStoreKey(key), true, key);
    assert.equal(isSessionKey(key), true, key);
  }
  for (const key of [
    "emotion_consent_map",
    "memory_1",
    "auth_",
    "AUTH_TOKEN",
    " auth_token",
    "",
    undefined,
    null,
    1,
    ["auth_token"],
    { toString: () => "auth_token" },
  ]) {
    assert.equal(isSessionKey(key), false, `${typeof key}: ${String(key)}`);
  }
});

// 画面側のログインの情報のキー（AUTH_*_KEY）と、SESSION_KEYS がちょうど同じか。
// ログインの情報を足して SESSION_KEYS を直し忘れる（その値だけディスクに書いてしまう）のを防ぐ
test("SESSION_KEYS: 画面側のログインの情報のキー（AUTH_*_KEY）と、ちょうど同じ", () => {
  const source = readScreenSource();

  const values = [...source.matchAll(/const\s+AUTH_[A-Z0-9_]*_KEY\s*=\s*"([^"]+)"/g)].map(match => match[1]);
  assert.ok(values.length > 0, "AUTH_*_KEY の定義が見つからない");
  assert.deepEqual(values.sort(), [...SESSION_KEYS].sort());
});

// -----------------------------------------
// main 側（IPC の登録のしかた）
// -----------------------------------------

// main 側（main.js と main/ の中）をつないだソース。読めずに通るのを防ぐため、読んだファイルの数も確かめる
function readMainSource() {
  const files = ["main.js", ...listAppFiles("main")];
  assert.ok(files.length >= 16, `main 側の JS が ${files.length} 個しか見つからない`);
  return files.map(readAppFile).join("\n");
}

test("main 側: IPC は handleIpc・onIpc でだけ登録する（送り主の確かめを付け忘れないように）", () => {
  const source = readMainSource();
  const count = (pattern) => (source.match(pattern) || []).length;
  // ipcMain を直接呼ぶのは、handleIpc・onIpc の中の1回ずつだけ
  assert.equal(count(/ipcMain\.handle\(/g), 1);
  assert.equal(count(/ipcMain\.on\(/g), 1);
  assert.equal(count(/ipcMain\.(?:once|handleOnce|addListener|prependListener|prependOnceListener)\(/g), 0);
});

test("main 側: 保存の IPC の3つの入口は、どれもストアより先に isSessionKey を見る（ログインの情報をディスクに書かないように）", () => {
  const source = readMainSource();
  // [チャンネル名, 受けたときに動く関数]
  const entries = [
    ["store:get",    "getStoreValue"],
    ["store:set",    "setStoreValue"],
    ["store:delete", "deleteStoreValue"],
  ];
  for (const [channel, name] of entries) {
    assert.match(source, new RegExp(`handleIpc\\("${channel}", \\(event, ([a-z, ]+)\\) => ${name}\\(\\1\\)\\);`), `${channel} の登録が見つからない`);
    const handler = findFunction(name, "main").source;
    const sessionCheckIndex = handler.indexOf("isSessionKey(key)");
    const storeAccessIndex = handler.indexOf("runInStoreQueue(");
    assert.ok(sessionCheckIndex >= 0, `${channel} が isSessionKey を見ていない`);
    assert.ok(storeAccessIndex >= 0, `${channel} の、ストアの読み書きが見つからない`);
    assert.ok(sessionCheckIndex < storeAccessIndex, `${channel} は、ストアより先に isSessionKey を見る`);
  }
});
