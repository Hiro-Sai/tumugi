// =========================================
// tools/rewrite-check/compare-code.mjs
// 書き直しの前と後で、コードの中の「文字・キー・a.b の b の名前」を比べる道具。
//   - 動きにかかわるもの（画面の文、API の道、送るキー、呼ぶ名前）が、知らないうちに変わっていないかを見る
//   - まとまり（画面の JS など）ごとに、まとめて数えて比べる。ファイルをまたいで移しただけなら、違いに出ない
//   - コメントと空白は見ない
// 使い方（リポジトリのルートで）：node tools/rewrite-check/compare-code.mjs <前の rev> [<後の rev>]
//   - 後を省くと、作業中のファイル（まだ Git に入れていないファイルも）と比べる
//   - 終わりのコード：違いなし 0、違いあり 1、読めない 2
// =========================================
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// espree は、tumugi_app に ESLint と一緒に入っている。道具のために部品を足さないよう、そこから読む。
const appRequire = createRequire(path.join(REPO_ROOT, "tumugi_app", "package.json"));
const espree = appRequire("espree");

// 画面の JS は module、main 側とテストは CommonJS。読めた形で読む。
const SOURCE_TYPES = ["module", "script", "commonjs"];
const STRING_TOKEN_TYPES = new Set(["String", "Template", "RegularExpression"]);

// 読み方ごとに、拾う一覧の名前
const LIST_NAMES = {
  js: ["strings", "keys", "members"],
  php: ["strings"],
  html: ["lines"],
};

const LIST_LABELS = {
  strings: "文字",
  keys: "キー",
  members: "a.b の b",
  lines: "行",
};

// まとまりごとの、読むファイル（リポジトリのルートからの道）と読み方
const GROUPS = [
  { name: "画面の JS", kind: "js", pattern: /^tumugi_app\/js\/.+\.js$/ },
  { name: "main 側", kind: "js", pattern: /^tumugi_app\/([^/]+\.(js|mjs)|main\/.+\.js)$/ },
  { name: "アプリのテスト", kind: "js", pattern: /^tumugi_app\/(test|test-helpers)\/.+\.js$/ },
  { name: "サーバー", kind: "php", pattern: /^tumugi_server\/.+\.php$/ },
  { name: "サーバーのテスト（JS）", kind: "js", pattern: /^tests\/server\/.+\.js$/ },
  { name: "サーバーのテスト（PHP）", kind: "php", pattern: /^tests\/server\/.+\.php$/ },
  { name: "HTML", kind: "html", pattern: /^tumugi_app\/[^/]+\.html$/ },
];

// -----------------------------------------
// 拾う
// -----------------------------------------

// JS のソースから、文字（書いたまま）・オブジェクトの {} のキー・a.b の b を拾う。
// 読めないときは、例外を投げる。
export function collectJs(source) {
  const syntaxTree = parseJs(source);
  const strings = syntaxTree.tokens
    .filter((token) => STRING_TOKEN_TYPES.has(token.type))
    .map((token) => token.value);
  const keys = [];
  const members = [];
  walk(syntaxTree, (node) => {
    if (node.type === "Property" && !node.computed) keys.push(propertyKeyName(node.key));
    if (node.type === "MemberExpression" && !node.computed) members.push(node.property.name);
  });
  return { strings, keys, members };
}

// PHP のソースから、文字（'…' と "…"、書いたまま）を拾う。コメント（//・#・/* */）の中は拾わない。
export function collectPhp(source) {
  const strings = [];
  let position = 0;
  while (position < source.length) {
    const twoChars = source.slice(position, position + 2);
    if (twoChars === "/*") {
      position = positionAfter(source, "*/", position + 2);
    } else if (twoChars === "//" || source[position] === "#") {
      position = positionAfter(source, "\n", position + 1);
    } else if (source[position] === "'" || source[position] === '"') {
      const closePosition = findClosingQuote(source, position);
      strings.push(source.slice(position, closePosition + 1));
      position = closePosition + 1;
    } else {
      position += 1;
    }
  }
  return { strings };
}

// HTML のソースから、前後の空白を取った行を拾う。空の行、<script の行、コメント（<!-- から --> まで）は除く。
export function collectHtml(source) {
  const lines = source
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("<script"));
  return { lines };
}

function parseJs(source) {
  let lastError = null;
  for (const sourceType of SOURCE_TYPES) {
    try {
      return espree.parse(source, { ecmaVersion: "latest", sourceType, tokens: true });
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

function propertyKeyName(key) {
  return key.type === "Identifier" ? key.name : String(key.value);
}

// 構文の木を、上から順にたどる
function walk(node, visit) {
  visit(node);
  for (const childKey of espree.VisitorKeys[node.type] ?? []) {
    for (const child of [node[childKey]].flat()) {
      if (child && typeof child.type === "string") walk(child, visit);
    }
  }
}

// start から mark を探し、mark の次の位置を返す。見つからなければ、ソースの終わり。
function positionAfter(source, mark, start) {
  const foundPosition = source.indexOf(mark, start);
  return foundPosition === -1 ? source.length : foundPosition + mark.length;
}

// 開く引用符の位置から、閉じる引用符の位置を返す（\ の次の1文字は飛ばす）。閉じていなければ、ソースの最後。
function findClosingQuote(source, openPosition) {
  const quote = source[openPosition];
  let position = openPosition + 1;
  while (position < source.length && source[position] !== quote) {
    position += source[position] === "\\" ? 2 : 1;
  }
  return Math.min(position, source.length - 1);
}

// -----------------------------------------
// 比べる
// -----------------------------------------

// 2つの一覧を、値ごとの数で比べる。前より減った値は removed、増えた値は added に、違う数を入れて返す。
export function compareBags(before, after) {
  const counts = new Map();
  for (const value of before) counts.set(value, (counts.get(value) ?? 0) + 1);
  for (const value of after) counts.set(value, (counts.get(value) ?? 0) - 1);
  const removed = new Map();
  const added = new Map();
  for (const [value, count] of counts) {
    if (count > 0) removed.set(value, count);
    if (count < 0) added.set(value, -count);
  }
  return { removed, added };
}

// 1つのまとまりの、前と後のファイル（Map<道, ソース>）を、kind（"js"・"php"・"html"）の読み方で比べる。
// 前も後もファイルが0個なら、読む場所の間違いとみて、例外を投げる。
export function compareGroup(name, beforeFiles, afterFiles, kind) {
  if (beforeFiles.size === 0 && afterFiles.size === 0) {
    throw new Error(`${name}：前にも後にも、ファイルが1つもない（読む場所が違うかもしれない）`);
  }
  const beforeLists = collectFiles(beforeFiles, kind);
  const afterLists = collectFiles(afterFiles, kind);
  const lists = {};
  let differenceCount = 0;
  for (const listName of LIST_NAMES[kind]) {
    const difference = compareBags(beforeLists[listName], afterLists[listName]);
    lists[listName] = difference;
    for (const count of [...difference.removed.values(), ...difference.added.values()]) differenceCount += count;
  }
  return { fileCounts: [beforeFiles.size, afterFiles.size], lists, differenceCount };
}

function collectFiles(files, kind) {
  const collectors = { js: collectJs, php: collectPhp, html: collectHtml };
  const lists = Object.fromEntries(LIST_NAMES[kind].map((listName) => [listName, []]));
  for (const [filePath, source] of files) {
    let collected;
    try {
      collected = collectors[kind](source);
    } catch (err) {
      throw new Error(`${filePath} を読めない：${err.message}`, { cause: err });
    }
    for (const listName of LIST_NAMES[kind]) {
      for (const value of collected[listName]) lists[listName].push(value);
    }
  }
  return lists;
}

// -----------------------------------------
// コマンドとして動かす
// -----------------------------------------

function runGit(args, options = {}) {
  return execFileSync("git", args, { cwd: REPO_ROOT, maxBuffer: 256 * 1024 * 1024, ...options });
}

// rev のファイルを読む関数を返す（pattern に合うファイルを、Map<道, ソース> で返す）
function revReader(rev) {
  const filePaths = runGit(["ls-tree", "-r", "-z", "--name-only", rev], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
  return (pattern) => readRevFiles(rev, filePaths.filter((filePath) => pattern.test(filePath)));
}

// git cat-file --batch で、まとめて読む（1ファイルずつ git show を動かすより速いため）
function readRevFiles(rev, filePaths) {
  const files = new Map();
  if (filePaths.length === 0) return files;
  const input = filePaths.map((filePath) => `${rev}:${filePath}\n`).join("");
  const output = runGit(["cat-file", "--batch"], { input });
  let offset = 0;
  for (const filePath of filePaths) {
    const headerEnd = output.indexOf(0x0a, offset);
    const header = output.subarray(offset, headerEnd).toString("utf8");
    const match = /^\S+ blob (\d+)$/.exec(header);
    if (!match) throw new Error(`${rev}:${filePath} を読めない（${header}）`);
    const contentStart = headerEnd + 1;
    const contentEnd = contentStart + Number(match[1]);
    files.set(filePath, output.subarray(contentStart, contentEnd).toString("utf8"));
    offset = contentEnd + 1;
  }
  return files;
}

// 作業中のファイルを読む関数を返す（まだ Git に入れていないファイルも読む。消したファイルは除く）
function workingTreeReader() {
  const listed = runGit(["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
  const filePaths = [...new Set(listed)].filter((filePath) => fs.existsSync(path.join(REPO_ROOT, filePath)));
  return (pattern) => new Map(filePaths
    .filter((filePath) => pattern.test(filePath))
    .map((filePath) => [filePath, fs.readFileSync(path.join(REPO_ROOT, filePath), "utf8")]));
}

function printGroup(name, result) {
  const [beforeCount, afterCount] = result.fileCounts;
  console.log(`■ ${name}（ファイル 前 ${beforeCount}・後 ${afterCount}）：違い ${result.differenceCount}`);
  for (const [listName, difference] of Object.entries(result.lists)) {
    printValues(`${LIST_LABELS[listName]}・消えた`, difference.removed);
    printValues(`${LIST_LABELS[listName]}・増えた`, difference.added);
  }
}

function printValues(label, values) {
  for (const [value, count] of values) {
    const shownValue = value.replaceAll("\n", "\\n");
    console.log(`    ${label}：${shownValue}${count > 1 ? `（×${count}）` : ""}`);
  }
}

function main(args) {
  const [beforeRev, afterRev] = args;
  if (!beforeRev) {
    console.error("使い方：node tools/rewrite-check/compare-code.mjs <前の rev> [<後の rev>]");
    return 2;
  }
  try {
    const readBefore = revReader(beforeRev);
    const readAfter = afterRev ? revReader(afterRev) : workingTreeReader();
    let total = 0;
    for (const group of GROUPS) {
      const result = compareGroup(group.name, readBefore(group.pattern), readAfter(group.pattern), group.kind);
      printGroup(group.name, result);
      total += result.differenceCount;
    }
    console.log(total === 0 ? "違いはない。" : `違いは、あわせて ${total} 個。1つずつ、理由を確かめる。`);
    return total === 0 ? 0 : 1;
  } catch (err) {
    console.error(`読めなかった：${err.message}`);
    return 2;
  }
}

// テストから import したときは動かさず、コマンドとして動かしたときだけ動かす
function isRunDirectly() {
  const scriptPath = process.argv[1];
  return Boolean(scriptPath) && path.resolve(scriptPath).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
}

if (isRunDirectly()) process.exitCode = main(process.argv.slice(2));
