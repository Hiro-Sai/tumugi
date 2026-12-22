// =========================================
// test/console-log.test.js
// アプリの JS の console に、社員の気持ち・発言・記憶・パスワード・トークンを渡していないかのテスト（実行：npm test）
//   - console に出さないのは、開発者ツールやターミナルを開いた人に、社員の気持ちや発言が見えてしまうため
//   - console の呼び出しの引数から、文字列の中身を除いた名前（変数・プロパティ）を拾い、下の一覧と照らす
//   - 名前で見るので、一覧にない名前の変数で渡すのは防げない（付け忘れ・戻し忘れの見張り）
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");
const fs     = require("fs");
const path   = require("path");

const { readAppFile, listAppFiles } = require("../test-helpers/source-code");

const appDir = path.join(__dirname, "..");

// console に渡さない名前
const SENSITIVE_NAMES = [
  // 気持ちと安全の判定（感情ログに送る値と、サーバーの返事のスコア）
  "emotion", "userEmotion", "currentEmotion", "isCrisis", "crisis", "harassment", "harassmentType",
  "safety", "record", "score", "harassmentMatch", "userEmotions", "emotionStreak", "latestEmotion",
  // 発言・返事・会話の履歴
  "userText", "text", "reply", "content", "line", "share", "question", "messages", "history",
  "summaryTarget", "conversation", "response", "receivedText", "pendingGreetingText", "audioQuery", "character",
  "assistantMessage", "pendingRebuild", "newRebuild", "replies", "previousLineAndQuestion", "recentReplyText",
  "assistantText", "conversationText", "bodyToSend", "requestPath", "parsedLine", "pendingText",
  // つむぎの記憶（value は、記憶の項目の中身。js/chat/memory.js の memoryToText）
  "memory", "userMemory", "facts", "currentMemory", "cleanedMemory", "value", "trimmedName", "greetingName",
  "exhibitMemory",
  // サーバーの返事（中身をまるごと出さない）
  "data", "loginResponse", "dashboardData", "rareEvent",
  // パスワードとトークン
  "password", "newPassword", "currentPassword", "confirmPassword", "token", "leftoverToken",
  "credentials", "temporaryPassword", "pendingTemporaryPassword", "shownPassword",
];

// 引用符の文字列（'…' か "…"）を飛ばし、閉じた引用符の次の位置を返す
function skipQuoted(source, start) {
  const quote = source[start];
  let position = start + 1;
  while (position < source.length && source[position] !== quote) {
    position += source[position] === "\\" ? 2 : 1;
  }
  return position + 1;
}

// start（開きの ` の位置）からテンプレートを読み、${…} の中のコードと、閉じの ` の次の位置を返す
function readTemplate(source, start) {
  let code = "";
  let position = start + 1;
  while (position < source.length && source[position] !== "`") {
    if (source[position] === "\\") {
      position += 2;
    } else if (source[position] === "$" && source[position + 1] === "{") {
      const inner = readUntilClose(source, position + 2, "}");
      code += ` ${inner.code} `;
      position = inner.end;
    } else {
      position++;
    }
  }
  return { code: `${code} `, end: position + 1 };
}

// start から、対応する閉じ括弧（close）の手前までを読み、文字列の中身を除いたコードと、閉じ括弧の次の位置を返す。
// テンプレート（`…`）は、${…} の中だけをコードとして読む
function readUntilClose(source, start, close) {
  const closingBracketOf = { "(": ")", "[": "]", "{": "}" };
  const expectedClosers = [close];
  let code = "";
  let position = start;
  while (position < source.length) {
    const character = source[position];
    if (character === '"' || character === "'") {
      position = skipQuoted(source, position);
      code += " ";
    } else if (character === "`") {
      const template = readTemplate(source, position);
      code += template.code;
      position = template.end;
    } else {
      if (closingBracketOf[character]) {
        expectedClosers.push(closingBracketOf[character]);
      } else if (character === expectedClosers[expectedClosers.length - 1]) {
        expectedClosers.pop();
        if (expectedClosers.length === 0) return { code, end: position + 1 };
      }
      code += character;
      position++;
    }
  }
  throw new Error(`閉じ括弧（${close}）が見つからない`);
}

// console の呼び出しごとに、引数で使っている名前の一覧を返す
function consoleArgumentNames(source) {
  const calls = [];
  for (const match of source.matchAll(/\bconsole\.(?:log|info|warn|error|debug|trace|table|dir)\s*\(/g)) {
    const { code } = readUntilClose(source, match.index + match[0].length, ")");
    calls.push(code.match(/[A-Za-z_$][\w$]*/g) ?? []);
  }
  return calls;
}

test("console の引数の読み方：文字列の中は見ず、テンプレートの ${…} の中と、何行かにまたがる呼び出しは見る", () => {
  const sample = [
    'console.log("[a] emotion（やあ）(x)", first);',
    "console.warn(`[b] ${second.score} (y)`, 'token', \"it's\");",
    "console.error(",
    '  "[c] " +',
    "  third(fourth)",
    ");",
    "myconsole.log(fifth);",
    "console.info(`[d] ${`${sixth}`}`);",
  ].join("\n");
  assert.deepEqual(consoleArgumentNames(sample), [
    ["first"],
    ["second", "score"],
    ["third", "fourth"],
    ["sixth"],
  ]);
});

test("アプリの JS の console に、気持ち・発言・記憶・パスワード・トークンを入れる名前を渡さない", () => {
  // 画面の JS と main/ は、下のフォルダまで読む。読めずに見張らないまま通るのを防ぐため、数も確かめる
  const screenFiles = listAppFiles("js");
  assert.ok(screenFiles.length >= 17, `画面の JS が ${screenFiles.length} 個しか見つからない`);
  const mainFiles = listAppFiles("main");
  assert.ok(mainFiles.length >= 15, `main/ の JS が ${mainFiles.length} 個しか見つからない`);
  const files = [
    // 直下の .js（main.js・preload.js）。下のフォルダには node_modules があるため、ここでは下までは読まない
    ...fs.readdirSync(appDir).filter(name => name.endsWith(".js")),
    ...mainFiles,
    ...screenFiles,
  ];

  let count = 0;
  for (const file of files) {
    const source = readAppFile(file);
    for (const names of consoleArgumentNames(source)) {
      count++;
      const found = names.filter(name => SENSITIVE_NAMES.includes(name));
      assert.deepEqual(found, [], `${file} の console に渡している: ${found.join("・")}`);
    }
  }
  // 読み方が変わって、1つも拾えないまま通るのを防ぐ（今は50個あまりある）
  assert.ok(count >= 40, `console の呼び出しが ${count} 個しか見つからない`);
});
