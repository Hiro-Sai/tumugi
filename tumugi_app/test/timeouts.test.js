// =========================================
// test/timeouts.test.js
// 時間切れ（レビューの E2）のつなぎのテスト（実行：npm test）
// 画面のコード（js/ の下）は Electron の画面の中でしか動かず、main.js も Electron がないと動かないため、
// ソースの文字で、次のことを見る：
//   - 画面が待つ呼び出し（安全の判定・返事・起動のときの確かめ・声の作成）は、待つ長さを付けて頼む
//   - 裏の呼び出し（整え・記憶の抽出・要約・ログイン画面の先読み）は、長さを付けない（今のまま、Node の fetch の既定）
//   - 判定が時間切れなら返事を頼まずに知らせ、声が時間切れなら、その返事の残りは声を作らない（ユーザーが選んだ）
//   - main.js は、受け取った長さを readTimeoutMs で確かめてから部品に渡し、API サーバーへの中継には付けない
// 時間切れそのものの動きは、test/safe-fetch.test.js と test/ollama-relay.test.js が確かめる。
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const { readAppFile, findFunction, enclosingFunction } = require("../test-helpers/source-code");

const main = readAppFile("main.js");

// 画面の上の段の関数の中身（js/ の下のどのファイルにあっても、名前で探す）
const screenFunction = (name) => findFunction(name).source;

// main.js の上の段の関数の中身（findFunction は js/ の下を探すので、main.js は定義の位置から取り出す）
function mainFunction(name) {
  const start = main.search(new RegExp(`^(?:async )?function ${name}\\(`, "m"));
  assert.ok(start >= 0, `${name} が見つからない`);
  return enclosingFunction(main, start);
}

// main.js の IPC の受け口（handleIpc("name", から、行の頭の }); まで）
function ipcHandler(name) {
  const start = main.indexOf(`handleIpc("${name}",`);
  assert.ok(start >= 0, `${name} の受け口が見つからない`);
  return main.slice(start, main.indexOf("\n});", start) + 4);
}

const count = (text, pattern) => (text.match(pattern) || []).length;

test("画面：待つ呼び出しは長さを付けて頼み、裏の呼び出しは付けない", () => {
  // 待つ呼び出し：[関数, 付けている長さ]
  const waits = [
    ["classifySafety",   /timeoutMs:\s*Ollama\.TIMEOUTS\.judgeMs\b/],
    ["requestReply",     /firstPieceTimeoutMs:\s*Ollama\.TIMEOUTS\.replyFirstPieceMs\b/],
    ["requestReply",     /pieceGapTimeoutMs:\s*Ollama\.TIMEOUTS\.replyPieceGapMs\b/],
    ["checkConnections", /timeoutMs:\s*Ollama\.TIMEOUTS\.checkMs\b/],
    ["checkConnections", /timeoutMs:\s*VOICEVOX_CHECK_TIMEOUT_MS\b/],
  ];
  for (const [name, pattern] of waits) {
    assert.match(screenFunction(name), pattern, `${name} が待つ長さを付けていない`);
  }

  // 声の作成は、2つの頼み（audio_query・synthesis）の両方に付ける
  const voice = screenFunction("synthesizeVoice");
  assert.equal(count(voice, /window\.electronAPI\.netVoicevox\(/g), 2);
  assert.equal(count(voice, /timeoutMs:\s*VOICEVOX_TIMEOUT_MS\b/g), 2);

  // 裏の呼び出しは付けない（入力を止めず、途中で切ると、作業と Ollama のキャッシュがむだになるため）
  const background = ["sendPrefill", "extractAndSaveMemory", "updateConversationSummary", "prefetchOnLoginScreen"];
  for (const name of background) {
    const body = screenFunction(name);
    assert.match(body, /window\.electronAPI\.netOllama\(/, `${name} の呼び出しが見つからない`);
    assert.doesNotMatch(body, /timeoutMs\s*:|TimeoutMs\s*:/, `${name} が待つ長さを付けている`);
  }
});

test("画面：判定が時間切れなら返事を頼まずに知らせ、声が時間切れなら、その返事の残りは声を作らない", () => {
  // 判定（classifySafety）は、時間切れのときに timedOut を立てる
  assert.match(screenFunction("classifySafety"), /timedOut:\s*res\.reason === "timeout"/);

  // 1回の発言（handleUserInput）：時間切れの枝では返事を頼まず、時間切れの知らせを出す
  const turn = screenFunction("handleUserInput");
  const branch = turn.indexOf("if (safety.timedOut)");
  assert.ok(branch >= 0, "判定の時間切れを見ていない");
  const elseAt = turn.indexOf("} else {", branch);
  assert.ok(elseAt > branch, "時間切れでないときの枝が見つからない");
  const timeoutBranch = turn.slice(branch, elseAt);
  assert.match(timeoutBranch, /replyAfterFailure\(userText, \{ reason: "timeout" \}\)/);
  assert.doesNotMatch(timeoutBranch, /askOllama\(/);
  assert.ok(turn.indexOf("askOllama(", elseAt) > elseAt, "時間切れでないときに返事を頼んでいない");
  assert.match(screenFunction("replyAfterFailure"), /failure\.reason === "timeout"[\s\S]*?考えるのに時間がかかりすぎちゃった/);

  // 声（showAndSpeakReply）：時間切れのあとは、次のパートの声を作らない
  const parts = screenFunction("showAndSpeakReply");
  assert.match(parts, /voice\.message === "timeout"\)\s*hasVoiceTimedOut = true/);
  assert.match(parts, /nextSynthesis = hasVoiceTimedOut \? null : Voice\.synthesizeVoiceSafe\(/);
});

test("main.js：受け取った長さを readTimeoutMs で確かめてから部品に渡し、API サーバーへの中継には付けない", () => {
  assert.match(ipcHandler("net:ollamaRequest"), /timeoutMs:\s*readTimeoutMs\(timeoutMs\)/);
  assert.match(ipcHandler("net:voicevoxRequest"), /timeoutMs:\s*readTimeoutMs\(timeoutMs\)/);

  const stream = ipcHandler("net:ollamaStream");
  assert.match(stream, /return fetchOllamaStream\(/);
  assert.match(stream, /firstPieceMs:\s*readTimeoutMs\(firstPieceTimeoutMs\)/);
  assert.match(stream, /pieceGapMs:\s*readTimeoutMs\(pieceGapTimeoutMs\)/);

  // API サーバーへの中継は付けない（時間切れにすると、サーバーでは済んだ変更を、画面では失敗と出してしまうため）
  const server = mainFunction("requestServer");
  assert.match(server, /return safeFetch\(/);
  assert.doesNotMatch(server, /timeoutMs/);

  // 中継は部品（safe-fetch.js・ollama-relay.js）を通す。main.js に、時間切れのない古い形を残していない
  assert.doesNotMatch(main, /^(?:async )?function (?:safeFetch|readOllamaStream)\(/m);
  // main.js で直に fetch するのは、VOICEVOX の起動の確かめ（自分で1.5秒の時間切れを付けている）だけ
  const directFetches = main.match(/await fetch\([^\n]*/g) || [];
  assert.equal(directFetches.length, 1, "main.js で、部品を通さずに fetch している所がある");
  assert.match(directFetches[0], /signal: AbortSignal\.timeout\(/);
});
