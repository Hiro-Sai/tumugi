// =========================================
// ollama-relay.js
// Ollama への中継の部品：
//   - 送る body に足すもの（withRelayOptions）：展示モードの keep_alive、CPU だけの確かめ用の options
//   - 少しずつ届く返事を1行ごとに分ける（createLineSplitter）
//   - 返事を少しずつ頼み（fetchOllamaStream。時間切れつき）、届いた分を読む（readOllamaStream）。
//     どちらも main.js から移した（レビューの E2・E4）
// Electron に依存しない関数だけを置き、main.js とテスト（test/ollama-relay.test.js）から使う。
// preload.js は sandbox で動くため、この部品を require できない。
// かけらを画面に渡すチャンネル名は、preload.js にも同じ文字で書いてある。変えるときは両方を直すこと
// （同じ文字かは、test/ollama-relay.test.js が確かめる）。
// =========================================

// CPU だけの PC（GPU のない事務用 PC）をまねるときに、Ollama に渡す設定。
// num_gpu: 0 は GPU を使わない、num_thread: 4 は事務用 PC のコア数に近づけるためのもの。
const CPU_ONLY_OPTIONS = Object.freeze({ num_gpu: 0, num_thread: 4 });

// main.js が、少しずつ届く返事のかけらを、頼んだ画面に送るときのチャンネル名
const STREAM_PIECE_CHANNEL = "net:ollamaStreamPiece";

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// 画面から受け取った body に、main.js 側で決める設定を足した、新しい body を返す。
// 渡された body は変えない。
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

// 少しずつ届く文字を、改行で区切り終わった行にして返す。
// 前後の空白（\r を含む）は除き、空の行は返さない。
// 区切り終わっていない残りは次の push() につなぎ、最後に flush() で取り出す。
function createLineSplitter() {
  let buffer = "";

  const toLines = (parts) => parts.map((part) => part.trim()).filter((part) => part !== "");

  return {
    push(text) {
      buffer += typeof text === "string" ? text : "";
      const parts = buffer.split("\n");
      buffer = parts.pop();
      return toLines(parts);
    },
    flush() {
      const rest = buffer;
      buffer = "";
      return toLines([rest]);
    },
  };
}

// Ollama の返事を最後まで読み、かけらが届くたびに onPiece に渡す。戻り値は safeFetch（safe-fetch.js）と同じ形。
// 最後の行（done: true）を土台にして、message.content には届いたかけらをつないだ全文を入れる。
// onData は、何か届くたびに（行の区切りに関係なく）呼ぶ。fetchOllamaStream が、時間切れの時計をかけ直すのに使う。
async function readOllamaStream(response, onPiece, onData = () => {}) {
  let content = "";
  let lastLine = null;

  // 1行を読む。読めない行・エラーの行なら失敗の戻り値を、そうでなければ null を返す
  function readLine(line) {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      return { ok: false, reason: "invalid_json" };
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, reason: "invalid_json" };
    }
    if (parsed.error) return { ok: false, reason: "unknown", message: String(parsed.error) };

    const piece = parsed.message?.content;
    if (typeof piece === "string" && piece !== "") {
      content += piece;
      onPiece(piece);
    }
    if (parsed.done === true) lastLine = parsed;
    return null;
  }

  let reader = null;
  try {
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    const splitter = createLineSplitter();

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      onData();
      for (const line of splitter.push(decoder.decode(value, { stream: true }))) {
        const failure = readLine(line);
        if (failure) return failure;
      }
    }
    // 読み終えたあとに残っている分
    for (const line of [...splitter.push(decoder.decode()), ...splitter.flush()]) {
      const failure = readLine(line);
      if (failure) return failure;
    }
  } catch (err) {
    return { ok: false, reason: "unknown", message: err.message };
  } finally {
    // 読み終えていれば何も起きない。途中で読むのをやめたときは、つなぎっぱなしにしない
    if (reader) reader.cancel().catch(() => {});
  }

  // 最後の行（done: true）が届かなかったら、返事が途中で切れている
  if (!lastLine) return { ok: false, reason: "unknown", message: "stream_ended_without_done" };
  return {
    ok: true,
    status: response.status,
    data: { ...lastLine, message: { role: "assistant", content } },
  };
}

// Ollama に返事を少しずつ頼み（POST。body は JSON にして送る）、読み終えるまで待つ。戻り値は readOllamaStream と同じ形。
// 時間切れ（レビューの E2）：最初に何か届くまでは firstPieceMs、そのあとは、届くあいだが pieceGapMs を超えたら止めて、
// { ok: false, reason: "timeout" } を返す。それまでに届いたかけらは、もう onPiece に渡してある。
// 返事の全体の長さには、上限を付けない（CPU だけの PC では、長い返事に時間がかかるため）。
// どちらも、渡さなければ（undefined）時間切れを付けない（Node の fetch の既定だけになる）。
async function fetchOllamaStream(url, body, onPiece, { firstPieceMs, pieceGapMs } = {}) {
  const controller = new AbortController();
  let timer = null;
  // 時計をかけ直す。ms がなければ、止めるだけ
  const restartTimer = (ms) => {
    clearTimeout(timer);
    timer = ms ? setTimeout(() => controller.abort(), ms) : null;
  };
  // 止めるのは、この時計だけ。止めたあとの失敗は、どれも時間切れとして返す（止めたときの例外の形に頼らないため）
  const timedOut = () => controller.signal.aborted;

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
      if (timedOut()) return { ok: false, reason: "timeout" };
      return { ok: false, reason: "connection_refused", message: err.message };
    }

    if (!response.ok) return { ok: false, reason: "http_error", status: response.status };

    const result = await readOllamaStream(response, onPiece, () => restartTimer(pieceGapMs));
    return !result.ok && timedOut() ? { ok: false, reason: "timeout" } : result;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  CPU_ONLY_OPTIONS,
  STREAM_PIECE_CHANNEL,
  withRelayOptions,
  createLineSplitter,
  readOllamaStream,
  fetchOllamaStream,
};
