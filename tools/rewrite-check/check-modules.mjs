// =========================================
// tools/rewrite-check/check-modules.mjs
// 画面の JS（ES モジュール）が、決まり（docs/coding-rules.md の2章・3章）どおりにつながっているかを確かめる道具。
//   - めったに通らない道（危機の案内、時間切れなど）で、ない名前を呼んで止まるのを、動かす前に見つける（`名前.x` を全部確かめる）
//   - エラーは、ファイルと名前を日本語で出す。知らせは、どこからも使われていない export
// 使い方（リポジトリのルートで）：node tools/rewrite-check/check-modules.mjs（エラーがあれば、終わりのコード1）
// =========================================
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const APP_ROOT = path.join(REPO_ROOT, "tumugi_app");

// espree と globals は、tumugi_app に ESLint と一緒に入っている。道具のために部品を足さないよう、そこから読む。
const appRequire = createRequire(path.join(APP_ROOT, "package.json"));
const espree = appRequire("espree");
const globals = appRequire("globals");

const BROWSER_NAMES = new Set(Object.keys(globals.browser));
const PAGE_SCRIPT_PATTERN = /^js\/(chat|login|admin)\/page\.js$/;

// page.js のほかで、上の段に置いてよい文（読み込んだだけでは、何も動かないもの）
const TOP_LEVEL_STATEMENTS = new Set([
  "ImportDeclaration", "ExportNamedDeclaration", "FunctionDeclaration", "ClassDeclaration", "VariableDeclaration",
]);

// 上の段の初期化で使うと、読み込んだだけで画面や時計にさわってしまう名前
const LOAD_TIME_NAMES = new Set([
  "document", "window", "navigator", "localStorage", "sessionStorage",
  "setTimeout", "setInterval", "requestAnimationFrame", "fetch", "Image", "Audio",
]);

// 中身が、読み込んだときには動かないもの
const FUNCTION_TYPES = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

// -----------------------------------------
// 確かめる
// -----------------------------------------

// 画面の JS のつながりを確かめ、{ errors, notes } を返す。
//   jsFiles：Map<tumugi_app からの道（"js/chat/page.js"）, ソース>、htmlFiles：Map<"index.html", ソース>、
//   testSources：テストのソースの配列（ここに出てくる名前は、使われている export とみる）
export function checkModules(jsFiles, htmlFiles, testSources) {
  const errors = [];
  const modules = readModules(jsFiles, errors);
  for (const jsModule of modules.values()) {
    collectImports(jsModule, jsFiles, errors);
    collectExports(jsModule, errors);
  }
  for (const jsModule of modules.values()) {
    checkAliasUses(jsModule, modules, errors);
    if (!isPageScript(jsModule.filePath)) checkTopLevel(jsModule, errors);
    checkWindowAssignments(jsModule, errors);
    checkDynamicImports(jsModule, errors);
  }
  checkCycles(modules, errors);
  checkHtml(htmlFiles, jsFiles, errors);
  return { errors, notes: findUnusedExports(modules, testSources) };
}

function readModules(jsFiles, errors) {
  const modules = new Map();
  for (const [filePath, source] of jsFiles) {
    try {
      const syntaxTree = espree.parse(source, { ecmaVersion: "latest", sourceType: "module", loc: true });
      modules.set(filePath, { filePath, syntaxTree, imports: [], exportNames: new Set(), usedNames: new Set() });
    } catch (err) {
      errors.push(`${filePath}：モジュールとして読めない（${err.message}）`);
    }
  }
  return modules;
}

function isPageScript(filePath) {
  return path.posix.basename(filePath) === "page.js";
}

// -----------------------------------------
// import と export
// -----------------------------------------

// import を読み、読み込む先・形・付けた名前を確かめる（決まり1〜3）
function collectImports(jsModule, jsFiles, errors) {
  for (const statement of jsModule.syntaxTree.body) {
    if (statement.type !== "ImportDeclaration") continue;
    const importPath = statement.source.value;
    const target = resolveImport(jsModule.filePath, importPath, jsFiles, errors);
    const [specifier] = statement.specifiers;
    if (statement.specifiers.length !== 1 || specifier.type !== "ImportNamespaceSpecifier") {
      errors.push(`${jsModule.filePath}：「${importPath}」は、import * as 名前 の形で読み込む`);
      jsModule.imports.push({ alias: null, target });
      continue;
    }
    checkAliasName(jsModule.filePath, importPath, specifier.local.name, errors);
    jsModule.imports.push({ alias: specifier.local.name, target });
  }
}

// 読み込む先を確かめ、tumugi_app からの道を返す（決まりに合わないか、ないときは null）
function resolveImport(filePath, importPath, jsFiles, errors) {
  if (!importPath.startsWith("./") && !importPath.startsWith("../")) {
    errors.push(`${filePath}：「${importPath}」は、./ か ../ で始める`);
    return null;
  }
  if (!importPath.endsWith(".js")) {
    errors.push(`${filePath}：「${importPath}」は、.js まで書く`);
    return null;
  }
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(filePath), importPath));
  if (!jsFiles.has(target)) {
    errors.push(`${filePath}：「${importPath}」のファイル（${target}）がない`);
    return null;
  }
  return target;
}

function checkAliasName(filePath, importPath, alias, errors) {
  const expectedAlias = pascalCase(path.posix.basename(importPath, ".js"));
  if (alias !== expectedAlias) {
    errors.push(`${filePath}：「${importPath}」に付ける名前は ${expectedAlias}（今は ${alias}）`);
  }
  if (BROWSER_NAMES.has(alias)) {
    errors.push(`${filePath}：${alias} は、ブラウザにもとからある名前と同じ（ファイルの名前を変える）`);
  }
}

// "dialog-focus" → "DialogFocus"
function pascalCase(fileName) {
  return fileName
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");
}

// export した名前を集め、定義の所でない export を見つける（決まり5）
function collectExports(jsModule, errors) {
  for (const statement of jsModule.syntaxTree.body) {
    const line = statement.loc.start.line;
    if (statement.type === "ExportDefaultDeclaration") {
      errors.push(`${jsModule.filePath}：export default は使わない（${line}行目）`);
    } else if (statement.type === "ExportAllDeclaration" || (statement.type === "ExportNamedDeclaration" && !statement.declaration)) {
      errors.push(`${jsModule.filePath}：export は、定義の所に付ける（export { … } の形は使わない、${line}行目）`);
    } else if (statement.type === "ExportNamedDeclaration") {
      for (const name of declaredNames(statement.declaration)) jsModule.exportNames.add(name);
    }
  }
}

function declaredNames(declaration) {
  if (declaration.type !== "VariableDeclaration") return [declaration.id.name];
  return declaration.declarations.flatMap((declarator) => patternNames(declarator.id));
}

// const { a, b: [c] } = … のような形から、作られる名前（a・c）を取り出す
function patternNames(pattern) {
  switch (pattern.type) {
    case "Identifier":
      return [pattern.name];
    case "ObjectPattern":
      return pattern.properties.flatMap((property) => patternNames(property.type === "RestElement" ? property.argument : property.value));
    case "ArrayPattern":
      return pattern.elements.filter(Boolean).flatMap(patternNames);
    case "AssignmentPattern":
      return patternNames(pattern.left);
    case "RestElement":
      return patternNames(pattern.argument);
    default:
      return [];
  }
}

// -----------------------------------------
// 読み込んだ名前の使い方（決まり4）
// -----------------------------------------

function checkAliasUses(jsModule, modules, errors) {
  const targetsByAlias = new Map(jsModule.imports
    .filter((importInfo) => importInfo.alias)
    .map((importInfo) => [importInfo.alias, modules.get(importInfo.target)]));
  walk(jsModule.syntaxTree, (node, parent) => {
    if (node.type !== "Identifier" || !targetsByAlias.has(node.name) || !isReference(node, parent)) return;
    checkAliasUse(jsModule.filePath, node, parent, targetsByAlias.get(node.name), errors);
  });
}

// 1か所の「名前」の使い方を確かめる。名前.x の形なら、x が読み込んだファイルの export にあるかを見る。
function checkAliasUse(filePath, node, parent, target, errors) {
  const line = node.loc.start.line;
  if (parent?.type !== "MemberExpression" || parent.object !== node) {
    errors.push(`${filePath}：${node.name} を、そのまま値として使っている（${line}行目）。${node.name}.名前 の形で使う`);
    return;
  }
  if (parent.computed) {
    errors.push(`${filePath}：${node.name}[…] の形で使っている（${line}行目）。${node.name}.名前 の形で使う`);
    return;
  }
  const name = parent.property.name;
  if (!target) return;
  target.usedNames.add(name);
  if (!target.exportNames.has(name)) {
    errors.push(`${filePath}：${node.name}.${name} は、${target.filePath} の export にない（${line}行目）`);
  }
}

// 名前が、値を指す所に出ているか（a.b の b や、{ b: 1 } の b は、値を指さない）
function isReference(node, parent) {
  switch (parent?.type) {
    case "MemberExpression":
      return parent.object === node || parent.computed;
    case "Property":
    case "MethodDefinition":
    case "PropertyDefinition":
      return parent.computed || parent.key !== node;
    case "ImportNamespaceSpecifier":
    case "ImportSpecifier":
    case "ImportDefaultSpecifier":
    case "ExportSpecifier":
      return false;
    default:
      return true;
  }
}

// -----------------------------------------
// 読み込んだだけで動くコード（決まり7・8）と、import()
// -----------------------------------------

function checkTopLevel(jsModule, errors) {
  for (const statement of jsModule.syntaxTree.body) {
    if (!TOP_LEVEL_STATEMENTS.has(statement.type)) {
      errors.push(`${jsModule.filePath}：上の段に、宣言のほかの文がある（${statement.loc.start.line}行目）。読み込んだだけで動くコードは page.js に置く`);
      continue;
    }
    walk(statement, (node, parent) => {
      if (FUNCTION_TYPES.has(node.type)) return false;
      // クラスの static でない欄は、作るときに動く（読み込んだときではない）
      if (node.type === "PropertyDefinition" && !node.static) return false;
      if (node.type === "Identifier" && LOAD_TIME_NAMES.has(node.name) && isReference(node, parent)) {
        errors.push(`${jsModule.filePath}：上の段の初期化で ${node.name} を使っている（${node.loc.start.line}行目）。関数の中か page.js で使う`);
      }
      return true;
    });
  }
}

function checkWindowAssignments(jsModule, errors) {
  walk(jsModule.syntaxTree, (node) => {
    if (node.type !== "AssignmentExpression" || !isWindowMember(node.left)) return;
    const name = node.left.computed ? "[…]" : node.left.property.name;
    if (isPageScript(jsModule.filePath) && name === "onload") return;
    errors.push(`${jsModule.filePath}：window.${name} に入れている（${node.loc.start.line}行目）。ファイルどうしは import でつなぐ`);
  });
}

function isWindowMember(node) {
  return node.type === "MemberExpression" && node.object.type === "Identifier" && node.object.name === "window";
}

function checkDynamicImports(jsModule, errors) {
  walk(jsModule.syntaxTree, (node) => {
    if (node.type === "ImportExpression") {
      errors.push(`${jsModule.filePath}：import() で読み込んでいる（${node.loc.start.line}行目）。import * as 名前 の形にする`);
    }
  });
}

// 構文の木を、上から順にたどる。visit が false を返すと、その下には入らない。
function walk(node, visit, parent = null) {
  if (visit(node, parent) === false) return;
  for (const childKey of espree.VisitorKeys[node.type] ?? []) {
    for (const child of [node[childKey]].flat()) {
      if (child && typeof child.type === "string") walk(child, visit, node);
    }
  }
}

// -----------------------------------------
// 読み込みの輪（決まり6）と HTML（決まり9）
// -----------------------------------------

function checkCycles(modules, errors) {
  const reported = new Set();
  const states = new Map();
  const stack = [];
  const visit = (filePath) => {
    states.set(filePath, "visiting");
    stack.push(filePath);
    for (const { target } of modules.get(filePath).imports) {
      if (!modules.has(target)) continue;
      if (states.get(target) === "visiting") reportCycle(stack.slice(stack.indexOf(target)), reported, errors);
      else if (!states.has(target)) visit(target);
    }
    stack.pop();
    states.set(filePath, "done");
  };
  for (const filePath of modules.keys()) {
    if (!states.has(filePath)) visit(filePath);
  }
}

// 同じ輪を2回出さないよう、名前の順でいちばん前のファイルから始めた形にそろえる
function reportCycle(cycle, reported, errors) {
  const startIndex = cycle.indexOf([...cycle].sort()[0]);
  const ordered = [...cycle.slice(startIndex), ...cycle.slice(0, startIndex)];
  const route = [...ordered, ordered[0]].join(" → ");
  if (reported.has(route)) return;
  reported.add(route);
  errors.push(`読み込みが輪になっている：${route}`);
}

function checkHtml(htmlFiles, jsFiles, errors) {
  for (const [htmlPath, source] of htmlFiles) {
    const scriptTags = source.replace(/<!--[\s\S]*?-->/g, "").match(/<script\b[^>]*>/gi) ?? [];
    if (scriptTags.length !== 1) {
      errors.push(`HTML（${htmlPath}）：<script> は、page.js を読む1つだけにする（今は ${scriptTags.length} 個）`);
    }
    for (const tag of scriptTags) checkScriptTag(htmlPath, tag, jsFiles, errors);
  }
}

function checkScriptTag(htmlPath, tag, jsFiles, errors) {
  if (!/\stype\s*=\s*["']module["']/i.test(tag)) {
    errors.push(`HTML（${htmlPath}）：type="module" がない（${tag}）`);
  }
  const scriptPath = /\ssrc\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? "";
  if (!PAGE_SCRIPT_PATTERN.test(scriptPath)) {
    errors.push(`HTML（${htmlPath}）：読み込むのは js/chat・js/login・js/admin の page.js だけ（今は「${scriptPath}」）`);
  } else if (!jsFiles.has(scriptPath)) {
    errors.push(`HTML（${htmlPath}）：${scriptPath} がない`);
  }
}

// -----------------------------------------
// 知らせ：どこからも使われていない export
// -----------------------------------------

function findUnusedExports(modules, testSources) {
  const testWords = new Set(testSources.flatMap((source) => source.match(/[A-Za-z_$][\w$]*/g) ?? []));
  const notes = [];
  for (const jsModule of modules.values()) {
    for (const name of jsModule.exportNames) {
      if (jsModule.usedNames.has(name) || testWords.has(name)) continue;
      notes.push(`${jsModule.filePath} の ${name} は、export しているが、ほかのファイルからもテストからも使われていない`);
    }
  }
  return notes;
}

// -----------------------------------------
// コマンドとして動かす
// -----------------------------------------

// tumugi_app の下のフォルダを、下のフォルダまで読む（Map<tumugi_app からの道, ソース>）。フォルダがなければ、空。
function readAppTree(relativeDir, extension) {
  const files = new Map();
  const absoluteDir = path.join(APP_ROOT, relativeDir);
  if (!fs.existsSync(absoluteDir)) return files;
  for (const entry of fs.readdirSync(absoluteDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(extension)) continue;
    const absolutePath = path.join(entry.parentPath, entry.name);
    files.set(path.relative(APP_ROOT, absolutePath).split(path.sep).join("/"), fs.readFileSync(absolutePath, "utf8"));
  }
  return files;
}

function main() {
  const jsFiles = readAppTree("js", ".js");
  const htmlFiles = new Map(fs.readdirSync(APP_ROOT)
    .filter((name) => name.endsWith(".html"))
    .map((name) => [name, fs.readFileSync(path.join(APP_ROOT, name), "utf8")]));
  const testSources = [...readAppTree("test", ".js").values(), ...readAppTree("test-helpers", ".js").values()];
  if (jsFiles.size === 0 || htmlFiles.size === 0 || testSources.length === 0) {
    console.error(`読むファイルが見つからない（画面の JS ${jsFiles.size}・HTML ${htmlFiles.size}・テスト ${testSources.length}）`);
    return 2;
  }
  console.log(`読んだファイル：画面の JS ${jsFiles.size}・HTML ${htmlFiles.size}・テスト ${testSources.length}`);
  const { errors, notes } = checkModules(jsFiles, htmlFiles, testSources);
  for (const error of errors) console.log(`エラー：${error}`);
  for (const note of notes) console.log(`知らせ：${note}`);
  console.log(`エラー ${errors.length}・知らせ ${notes.length}`);
  return errors.length > 0 ? 1 : 0;
}

// テストから import したときは動かさず、コマンドとして動かしたときだけ動かす
function isRunDirectly() {
  const scriptPath = process.argv[1];
  return Boolean(scriptPath) && path.resolve(scriptPath).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
}

if (isRunDirectly()) process.exitCode = main();
