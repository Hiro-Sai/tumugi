// =========================================
// test/build-config.test.js
// 配る形（electron-builder）のビルドの対象（package.json の build.files）のテスト（実行：npm test）
//   - ないファイルを指していないか、自作のモジュールと画面（HTML）が読むファイルの付け忘れがないか、
//     node_modules（electron-store とフォント）を除いていないかを見る
//   - 付け忘れると、開発（npm start）では動くのに、配る形だけが動かなくなるため
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");
const fs     = require("fs");
const path   = require("path");
const { builtinModules } = require("module");

const { readAppFile, listAppFiles } = require("../test-helpers/source-code");

const appDir      = path.join(__dirname, "..");
const packageJson = JSON.parse(readAppFile("package.json"));
const buildFiles  = packageJson.build.files;

// パターン（! で始まる除外や、* などを含むもの）でない、ファイルそのものの名前
const plainFiles = buildFiles.filter((entry) => !entry.startsWith("!") && !/[*?{}[\]]/.test(entry));
// 自作のモジュール（1つずつ名前で書いた直下の .js と、main/ の中の .js）
const ownModules = [...plainFiles.filter((entry) => entry.endsWith(".js")), ...listAppFiles("main")];

// build.files に入っているか（名前がそのまま書いてあるか、「フォルダ/**」と書いたフォルダの中か）
const isPacked = (name) => buildFiles.some((entry) =>
  entry === name || (entry.endsWith("/**") && name.startsWith(entry.slice(0, -2))));

// require("…") で読む名前を、すべて取り出す
function requiredNames(source) {
  return [...source.matchAll(/require\("([^"]+)"\)/g)].map((match) => match[1]);
}

test("build.files: 書いたファイルと、Windows のアイコンが、すべてある", () => {
  assert.ok(plainFiles.length > 0);
  for (const entry of [...plainFiles, packageJson.build.win.icon]) {
    assert.ok(fs.existsSync(path.join(appDir, entry)), `${entry} がない`);
  }
});

test("build.files: 自作のモジュールが読むファイル・preload・開く HTML が、すべて入っている", () => {
  // モジュールどうしの読み込み（main/ipc-guard.js → main/net-policy.js など）も含める
  const localModules = ownModules.flatMap((name) =>
    requiredNames(readAppFile(name))
      .filter((required) => required.startsWith("."))
      .map((required) => path.posix.join(path.posix.dirname(name), required).replace(/(\.js)?$/, ".js"))
  );
  const ownSource = ownModules.map(readAppFile).join("\n");
  const preloads = [...ownSource.matchAll(/preload: path\.join\(APP_DIR, "([^"]+)"\)/g)].map((match) => match[1]);
  const pages    = [...ownSource.matchAll(/loadFile\("([^"]+)"\)/g)].map((match) => match[1]);

  // main 側の書き方が変わって、1つも拾えないまま通るのを防ぐ
  assert.ok(localModules.length >= 5, `自作のモジュールの読み込みが ${localModules.length} 個しか見つからない`);
  assert.ok(preloads.includes("preload.js"), "preload を読む所が見つからない");
  assert.ok(pages.length >= 3, `開く HTML が ${pages.length} 個しか見つからない`);

  for (const name of new Set([...ownModules, ...localModules, ...preloads, ...pages])) {
    assert.ok(isPacked(name), `${name} が build.files にない`);
    assert.ok(fs.existsSync(path.join(appDir, name)), `${name} がない`);
  }
});

test("build.files: 画面（HTML）が読む css・js・画像が、すべて入っている", () => {
  const pages = plainFiles.filter((entry) => entry.endsWith(".html"));
  const loadedFiles = pages.flatMap((page) =>
    [...readAppFile(page).matchAll(/\s(?:src|href)="([^"#]+)"/g)].map((match) => match[1])
  );

  // HTML の書き方が変わって、1つも拾えないまま通るのを防ぐ
  for (const folder of ["css/", "js/", "images/"]) {
    assert.ok(loadedFiles.some((name) => name.startsWith(folder)), `${folder} の下のファイルを読む所が見つからない`);
  }
  // 画像のファイルがあるかは見ない（公開しているリポジトリには、立ち絵を入れていないため）
  for (const name of new Set(loadedFiles)) {
    assert.ok(isPacked(name), `${name} が build.files にない`);
  }
});

test("build.files: node_modules を除かず、動いているときに読むパッケージは dependencies にある", () => {
  for (const entry of buildFiles) {
    assert.ok(!(entry.startsWith("!") && entry.includes("node_modules")), `${entry} で node_modules を除いている`);
  }

  // electron-builder が配る形に入れるのは dependencies だけ（devDependencies は入らない）
  const fromModules = ownModules.flatMap((name) =>
    requiredNames(readAppFile(name)).filter((required) =>
      !required.startsWith(".") && required !== "electron" && !builtinModules.includes(required.replace(/^node:/, "")))
  );
  const fromCss = listAppFiles("css", ".css").flatMap((name) =>
    [...readAppFile(name).matchAll(/node_modules\/((?:@[^/]+\/)?[^/]+)\//g)].map((match) => match[1])
  );

  // 今は electron-store とフォントのはず（拾えていることも確かめる）
  assert.ok(fromModules.includes("electron-store"), "electron-store を読む所が見つからない");
  assert.ok(fromCss.includes("@fontsource/biz-udpgothic"), "css のフォントが見つからない");
  for (const name of new Set([...fromModules, ...fromCss])) {
    assert.ok(packageJson.dependencies?.[name], `${name} が dependencies にない`);
  }
});
