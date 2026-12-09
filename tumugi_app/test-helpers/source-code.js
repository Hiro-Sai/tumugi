// =========================================
// test-helpers/source-code.js
// ソースの文字を読むテストの手伝い（画面の中でしか動かない関数を、ソースの文字で確かめるテストが使う）
//   - 道は、どれも tumugi_app からの道で、区切りは /（"js/chat/page.js" の形）
//   - 関数は、どのファイルにあっても名前で探せる。ファイルを分けても、テストを直さずに済むようにするため
//   - test/ の外に置くのは、test/ の下の .js を、node --test がテストとして数えてしまうため
// =========================================

const fs   = require("fs");
const path = require("path");

const APP_DIR = path.join(__dirname, "..");

// tumugi_app からの道のファイルを、文字として読む
function readAppFile(relativePath) {
  return fs.readFileSync(path.join(APP_DIR, relativePath), "utf8");
}

// フォルダの下（下のフォルダも）の、extension で終わるファイルの道を、並べ替えて返す
function listAppFiles(relativeDir, extension = ".js") {
  return fs.readdirSync(path.join(APP_DIR, relativeDir), { recursive: true })
    .filter((name) => name.endsWith(extension))
    .map((name) => path.posix.join(relativeDir, name.split(path.sep).join("/")))
    .sort();
}

// 上の段の関数を、フォルダの下の全部のファイルから名前で探し、{ file, source } を返す。
// source は、定義の行から、次の行頭の「}」まで。見つからないときと、2つ以上あるときは、例外を投げる
function findFunction(name, relativeDir = "js") {
  const pattern = new RegExp(`^(?:export )?(?:async )?function ${name}\\(`, "gm");
  const found = [];
  for (const file of listAppFiles(relativeDir)) {
    const source = readAppFile(file);
    for (const match of source.matchAll(pattern)) {
      found.push({ file, source: source.slice(match.index, source.indexOf("\n}", match.index) + 2) });
    }
  }
  if (found.length === 0) {
    throw new Error(`${name} が ${relativeDir} の下に見つからない`);
  }
  if (found.length > 1) {
    throw new Error(`${name} が ${found.length} 個ある（${found.map((entry) => entry.file).join("・")}）`);
  }
  return found[0];
}

// position を中に含む、上の段の関数を返す（function・async function・export function・
// export async function で始まる行から、次の行頭の「}」まで）
function enclosingFunction(source, position) {
  const heads = ["\nfunction ", "\nasync function ", "\nexport function ", "\nexport async function "];
  const start = Math.max(...heads.map((head) => source.lastIndexOf(head, position))) + 1;
  return source.slice(start, source.indexOf("\n}", position) + 2);
}

module.exports = { readAppFile, listAppFiles, findFunction, enclosingFunction };
