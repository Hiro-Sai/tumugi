// =========================================
// test/timeouts.test.js
// 時間切れのつなぎのテスト：どの呼び出しに待つ長さを付けるかと、時間切れのあとの流れ（実行：npm test）
// 画面のコード（js/ の下）は Electron の画面の中でしか動かず、main 側の中継（main/relay-ipc.js）も Electron がないと
// 動かないため、ソースの文字で、次のことを見る。
//   - 画面が待つ呼び出し（安全の判定・返事・起動のときの確かめ・声の作成）は、待つ長さを付けて頼む。
//     付けないと、Ollama や VOICEVOX が答えないあいだ、入力が何分も戻らないため
//   - 裏の呼び出し（整え・記憶の抽出・要約・ログイン画面の先読み）は、長さを付けない（Node の fetch の既定に任せる）。
//     入力を止めないうえ、途中で切ると、作業と Ollama のキャッシュがむだになるため
//   - 判定が時間切れなら返事を頼まずに知らせる（同じ Ollama に頼んでも、待たされる見込みが高いため）。
//     声が時間切れなら、その返事の残りは声を作らない（パートごとに待たせないため）
//   - main 側は、受け取った長さを readTimeoutMs で確かめてから部品に渡し、API サーバーへの中継には付けない
// 時間切れそのものの動きは、test/safe-fetch.test.js と test/ollama-relay.test.js が確かめる。
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const { readAppFile, listAppFiles, findFunction } = require("../test-helpers/source-code");

// 画面の上の段の関数の中身（js/ の下のどのファイルにあっても、名前で探す）
const screenFunction = (name) => findFunction(name).source;

// main 側の上の段の関数の中身（main/ の下のどのファイルにあっても、名前で探す）
const mainFunction = (name) => findFunction(name, "main").source;

// 中継の IPC の受け口が呼ぶ関数の中身を返す（handleIpc("channel", (event, …) => 関数(…)); の形で登録している）
function ipcHandler(channel) {
  const registration = readAppFile("main/relay-ipc.js").match(new RegExp(`handleIpc\\("${channel}", \\(event[^)]*\\) => (\\w+)\\(`));
  assert.ok(registration, `${channel} の受け口が見つからない`);
  return mainFunction(registration[1]);
}

const countMatches = (text, pattern) => (text.match(pattern) || []).length;

test("画面：待つ呼び出しは長さを付けて頼み、裏の呼び出しは付けない", () => {
  // 待つ呼び出し：[関数, 付けている長さ]
  const waitingCalls = [
    ["classifySafety",   /timeoutMs:\s*Ollama\.TIMEOUTS\.judgeMs\b/],
    ["requestReply",     /firstPieceTimeoutMs:\s*Ollama\.TIMEOUTS\.replyFirstPieceMs\b/],
    ["requestReply",     /pieceGapTimeoutMs:\s*Ollama\.TIMEOUTS\.replyPieceGapMs\b/],
    ["checkConnections", /timeoutMs:\s*Ollama\.TIMEOUTS\.checkMs\b/],
    ["checkConnections", /timeoutMs:\s*VOICEVOX_CHECK_TIMEOUT_MS\b/],
  ];
  for (const [name, pattern] of waitingCalls) {
    assert.match(screenFunction(name), pattern, `${name} が待つ長さを付けていない`);
  }

  // 声の作成は、2つの頼み（audio_query・synthesis）の両方に付ける
  const voiceSource = screenFunction("synthesizeVoice");
  assert.equal(countMatches(voiceSource, /window\.electronAPI\.netVoicevox\(/g), 2);
  assert.equal(countMatches(voiceSource, /timeoutMs:\s*VOICEVOX_TIMEOUT_MS\b/g), 2);

  // 裏の呼び出しは付けない（理由はファイルの先頭）
  const backgroundCalls = ["sendPrefill", "extractAndSaveMemory", "updateConversationSummary", "prefetchOnLoginScreen"];
  for (const name of backgroundCalls) {
    const functionSource = screenFunction(name);
    assert.match(functionSource, /window\.electronAPI\.netOllama\(/, `${name} の呼び出しが見つからない`);
    assert.doesNotMatch(functionSource, /timeoutMs\s*:|TimeoutMs\s*:/, `${name} が待つ長さを付けている`);
  }
});

test("画面：判定が時間切れなら返事を頼まずに知らせ、声が時間切れなら、その返事の残りは声を作らない", () => {
  // 判定（classifySafety）は、時間切れのときに timedOut を立てる
  assert.match(screenFunction("classifySafety"), /timedOut:\s*res\.reason === "timeout"/);

  // 1回の発言（handleUserInput）：時間切れの枝では返事を頼まず、時間切れの知らせを出す
  const turnSource = screenFunction("handleUserInput");
  const timeoutStart = turnSource.indexOf("if (safety.timedOut)");
  assert.ok(timeoutStart >= 0, "判定の時間切れを見ていない");
  const elseStart = turnSource.indexOf("} else {", timeoutStart);
  assert.ok(elseStart > timeoutStart, "時間切れでないときの枝が見つからない");
  const timeoutBranch = turnSource.slice(timeoutStart, elseStart);
  assert.match(timeoutBranch, /replyAfterFailure\(userText, \{ reason: "timeout" \}\)/);
  assert.doesNotMatch(timeoutBranch, /askOllama\(/);
  assert.ok(turnSource.indexOf("askOllama(", elseStart) > elseStart, "時間切れでないときに返事を頼んでいない");
  assert.match(screenFunction("replyAfterFailure"), /failure\.reason === "timeout"[\s\S]*?考えるのに時間がかかりすぎちゃった/);

  // 声（showAndSpeakReply）：時間切れのあとは、次のパートの声を作らない
  const speakSource = screenFunction("showAndSpeakReply");
  assert.match(speakSource, /voice\.message === "timeout"\)\s*hasVoiceTimedOut = true/);
  assert.match(speakSource, /nextSynthesis = hasVoiceTimedOut \? null : Voice\.synthesizeVoiceSafe\(/);
});

test("main 側：受け取った長さを readTimeoutMs で確かめてから部品に渡し、API サーバーへの中継には付けない", () => {
  assert.match(ipcHandler("net:ollamaRequest"), /timeoutMs:\s*readTimeoutMs\(timeoutMs\)/);
  assert.match(ipcHandler("net:voicevoxRequest"), /timeoutMs:\s*readTimeoutMs\(timeoutMs\)/);

  const streamSource = ipcHandler("net:ollamaStream");
  assert.match(streamSource, /return fetchOllamaStream\(/);
  assert.match(streamSource, /firstPieceMs:\s*readTimeoutMs\(firstPieceTimeoutMs\)/);
  assert.match(streamSource, /pieceGapMs:\s*readTimeoutMs\(pieceGapTimeoutMs\)/);

  // API サーバーへの中継は付けない（時間切れにすると、サーバーでは済んだ変更を、画面では失敗と出してしまうため）
  const serverSource = mainFunction("requestServer");
  assert.match(serverSource, /return safeFetch\(/);
  assert.doesNotMatch(serverSource, /timeoutMs/);

  // 中継は部品（main/safe-fetch.js・main/ollama-relay.js）を通す。同じ名前で、時間切れのない形をほかに作っていないことも見る
  // （2つあれば、findFunction が落ちる）
  assert.equal(findFunction("safeFetch", "main").file, "main/safe-fetch.js");
  assert.equal(findFunction("readOllamaStream", "main").file, "main/ollama-relay.js");
  // main 側で、部品を通さずに直に fetch するのは、VOICEVOX の起動の確かめ（自分で1.5秒の時間切れを付けている）だけ
  const relayPartFiles = ["main/safe-fetch.js", "main/ollama-relay.js"];
  const directFetches = ["main.js", ...listAppFiles("main")]
    .filter((file) => !relayPartFiles.includes(file))
    .flatMap((file) => readAppFile(file).match(/await fetch\([^\n]*/g) || []);
  assert.equal(directFetches.length, 1, "main 側で、部品を通さずに fetch している所がある");
  assert.match(directFetches[0], /signal: AbortSignal\.timeout\(/);
});
