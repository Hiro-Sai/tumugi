// =========================================
// main/ollama-relay.js
// Ollama への中継の部品：送る body に設定を足し、返事を少しずつ頼んで、届いた分から読む。
//   - Electron に依存しない関数だけを置き、main 側のほかのファイルと、テスト（test/ollama-relay.test.js）から使う
// =========================================

// main/relay-ipc.js が、少しずつ届く返事のかけらを、頼んだ画面に送るときのチャンネル名。
// 受け取る preload.js にも、同じ文字で書いてある（preload.js は sandbox で動くため、このファイルを require できない）。
// 変えるときは両方を直すこと（同じ文字かは、test/ollama-relay.test.js が確かめる）
const STREAM_PIECE_CHANNEL = "net:ollamaStreamPiece";

// JSON の {} の形（null でも配列でもないオブジェクト）か
function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// -----------------------------------------
// 送る body に足すもの
// 起動のしかた（展示モード・--cpu-only）で決まる設定。どれを足すかは、main/relay-ipc.js の withChatOptions が決める。
// -----------------------------------------

// CPU だけの PC（GPU のない事務用 PC）をまねるときに、Ollama に渡す設定。
// num_gpu: 0 は GPU を使わない、num_thread: 4 は事務用 PC のコア数に近づけるためのもの。
const CPU_ONLY_OPTIONS = Object.freeze({ num_gpu: 0, num_thread: 4 });

// 画面から受け取った body に設定を足した、新しい body を返す。渡された body は変えない。
// body が {} の形でなければ、何も足さずに、そのまま返す。
//   keepAlive：文字列なら keep_alive として足す（展示モード）
//   cpuOnly：真なら options に CPU_ONLY_OPTIONS を足す（ほかの options は残す）
function withRelayOptions(body, { keepAlive, cpuOnly } = {}) {
  if (!isPlainObject(body)) return body;

  const result = { ...body };
  if (typeof keepAlive === "string") result.keep_alive = keepAlive;
  if (cpuOnly) {
    result.options = { ...(isPlainObject(body.options) ? body.options : {}), ...CPU_ONLY_OPTIONS };
  }
  return result;
}

// -----------------------------------------
// 行の分け方
// Ollama は、返事を1行に1つの JSON にして、少しずつ送ってくる。届くデータの切れ目は、行の切れ目と合うとは限らない
// （1行が2つに分かれて届くことも、文字（UTF-8）の途中で切れて届くこともある）ので、つないでから行に分ける。
// -----------------------------------------

// 少しずつ届く文字を、改行で区切り終わった行にして返す。
// 前後の空白（\r を含む）は除き、空の行は返さない。
// 区切り終わっていない残りは次の push() につなぎ、最後に flush() で取り出す。
function createLineSplitter() {
  let pendingText = "";

  const toLines = (parts) => parts.map((part) => part.trim()).filter((part) => part !== "");

  return {
    push(text) {
      pendingText += typeof text === "string" ? text : "";
      const parts = pendingText.split("\n");
      pendingText = parts.pop();
      return toLines(parts);
    },
    flush() {
      const rest = pendingText;
      pendingText = "";
      return toLines([rest]);
    },
  };
}

// reader から最後まで読み、区切り終わった行を、来た順に1行ずつ readLine に渡す。
// readLine が失敗を返したら、そこで読むのをやめて、その失敗を返す。最後まで読めたら null を返す。
// onData は、何か届くたびに、その分の行を読む前に呼ぶ
async function readStreamLines(reader, readLine, onData) {
  const decoder = new TextDecoder();
  const splitter = createLineSplitter();

  for (;;) {
    const { done: isDone, value } = await reader.read();
    if (isDone) break;
    onData();
    for (const line of splitter.push(decoder.decode(value, { stream: true }))) {
      const failure = readLine(line);
      if (failure) return failure;
    }
  }
  // 読み終えたあとに残っている分（改行で終わっていない最後の行など）
  for (const line of [...splitter.push(decoder.decode()), ...splitter.flush()]) {
    const failure = readLine(line);
    if (failure) return failure;
  }
  return null;
}

// -----------------------------------------
// 返事の読み方
// 返事のかけらは、1行ごとの JSON の message.content に入って届く。最後の行は done: true で、語数と時間も入る
// （画面の js/chat/reply.js が、時間の記録と、要約するかの判断に使う）。
// -----------------------------------------

// Ollama に返事を少しずつ頼み（POST。body は JSON にして送る）、読み終えるまで待つ。戻り値は readOllamaStream と同じ形で、
// ほかに、つながらなければ connection_refused、2xx でない答えなら http_error（status つき）を返す。
// 時間切れ：最初に何か届くまでは firstPieceMs、そのあとは、届くあいだが pieceGapMs を超えたら止めて、
// { ok: false, reason: "timeout" } を返す。それまでに届いたかけらは、もう onPiece に渡してある。
//   - 何か届くたびに、時計をかけ直す。最初の1つまで（Ollama が入力を読むあいだ）と、届くあいだでは、待つ長さが違うため
//     （長さは画面が決める。js/shared/ollama.js の TIMEOUTS）
//   - 返事の全体の長さには、上限を付けない（CPU だけの PC では、長い返事に時間がかかるため）
//   - どちらの長さも、渡さなければ（undefined）時間切れを付けない（Node の fetch の既定だけになる）
async function fetchOllamaStream(url, body, onPiece, { firstPieceMs, pieceGapMs } = {}) {
  const controller = new AbortController();
  let timer = null;
  // 時計をかけ直す。ms がなければ、止めるだけ
  const restartTimer = (ms) => {
    clearTimeout(timer);
    timer = ms ? setTimeout(() => controller.abort(), ms) : null;
  };
  // 止めるのは、この時計だけ。止めたあとの失敗は、どれも時間切れとして返す（止めたときの例外の形に頼らないため）
  const hasTimedOut = () => controller.signal.aborted;

  restartTimer(firstPieceMs);
  try {
    let response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      if (hasTimedOut()) return { ok: false, reason: "timeout" };
      return { ok: false, reason: "connection_refused", message: err.message };
    }

    if (!response.ok) return { ok: false, reason: "http_error", status: response.status };

    const result = await readOllamaStream(response, onPiece, () => restartTimer(pieceGapMs));
    return !result.ok && hasTimedOut() ? { ok: false, reason: "timeout" } : result;
  } finally {
    clearTimeout(timer);
  }
}

// Ollama の返事を最後まで読み、かけらが届くたびに onPiece に渡す。戻り値は safeFetch（main/safe-fetch.js）と同じ形。
// 成功なら、最後の行（done: true）を土台にし、message.content を、届いたかけらをつないだ全文にして返す。
// 失敗なら、読めない行は invalid_json、エラーの行・途中で切れた返事・読んでいるあいだの例外は unknown（message つき）。
// onData は、何か届くたびに（行の区切りに関係なく）呼ぶ。fetchOllamaStream が、時間切れの時計をかけ直すのに使う。
async function readOllamaStream(response, onPiece, onData = () => {}) {
  // 読んでいる返事：届いたかけらをつないだ全文と、最後の行
  const reply = { content: "", lastLine: null };
  let reader = null;
  try {
    reader = response.body.getReader();
    const failure = await readStreamLines(reader, (line) => readReplyLine(line, reply, onPiece), onData);
    if (failure) return failure;
  } catch (err) {
    return { ok: false, reason: "unknown", message: err.message };
  } finally {
    // 読み終えていれば何も起きない。途中で読むのをやめたときは、つなぎっぱなしにしない
    if (reader) reader.cancel().catch(() => {});
  }
  return buildReplyResult(reply, response);
}

// 返事の1行を読む。かけらは、全文（reply.content）につないでから onPiece に渡し、最後の行は reply.lastLine に取っておく。
// 読めない行（JSON でない・{} の形でない）なら invalid_json、エラーの行なら unknown（message に Ollama の文）の失敗を返す。
// どちらでもなければ null
function readReplyLine(line, reply, onPiece) {
  let parsedLine;
  try {
    parsedLine = JSON.parse(line);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
  if (!isPlainObject(parsedLine)) return { ok: false, reason: "invalid_json" };
  if (parsedLine.error) return { ok: false, reason: "unknown", message: String(parsedLine.error) };

  const piece = parsedLine.message?.content;
  if (typeof piece === "string" && piece !== "") {
    reply.content += piece;
    onPiece(piece);
  }
  if (parsedLine.done === true) reply.lastLine = parsedLine;
  return null;
}

// 読み終えたときの戻り値。最後の行（done: true）を土台にし、message には、届いたかけらをつないだ全文を入れる。
// 最後の行が届いていなければ、返事が途中で切れている
function buildReplyResult(reply, response) {
  if (!reply.lastLine) return { ok: false, reason: "unknown", message: "stream_ended_without_done" };
  return {
    ok: true,
    status: response.status,
    data: { ...reply.lastLine, message: { role: "assistant", content: reply.content } },
  };
}

module.exports = {
  CPU_ONLY_OPTIONS,
  STREAM_PIECE_CHANNEL,
  withRelayOptions,
  createLineSplitter,
  readOllamaStream,
  fetchOllamaStream,
};
