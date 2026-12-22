// =========================================
// main/relay-ipc.js
// 中継の IPC（net:*）：画面の代わりに、Ollama・VOICEVOX・API サーバーにつなぐ。
//   - つないでよい先と、使ってよいモデルは、main/net-policy.js が決める。許していない中継は断る（reason は "forbidden"）
//   - 戻り値の形は、どれも main/safe-fetch.js の safeFetch と同じ
//   - 待つ長さは画面から受け取り、readTimeoutMs で確かめてから使う（どの呼び出しに付けるかと、その理由は main/safe-fetch.js の先頭）
//   - 会話の中身は、ログに出さない
// =========================================
const { IS_EXHIBIT_MODE, EXHIBIT_KEEP_ALIVE } = require("./exhibit-mode");
const { handleIpc } = require("./ipc-register");
const { buildRelayUrl, isAllowedOllamaModel } = require("./net-policy");
const { STREAM_PIECE_CHANNEL, withRelayOptions, fetchOllamaStream } = require("./ollama-relay");
const { safeFetch, readTimeoutMs } = require("./safe-fetch");

// CPU だけで動きを確かめる起動オプション（npm start -- --cpu-only）。GPU のある PC で、GPU のない事務用 PC をまねる。
// 展示モード（--exhibit）と一緒に付けてもよい
const IS_CPU_ONLY = process.argv.includes("--cpu-only");

// 画面が作る requestId（preload.js の netOllamaStream）の形
const STREAM_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

// -----------------------------------------
// 断るとき
// -----------------------------------------

// 許していない先への中継を断る。
// ログには「?」より前だけを出す（VOICEVOX のクエリには会話の文章が入るため）
function rejectRelay(service, method, requestPath) {
  const shownMethod = String(method).slice(0, 16);
  const shownPath = String(requestPath).split("?")[0].slice(0, 100);
  console.warn(`[net] 許可されていない中継を拒否しました: ${service} ${shownMethod} ${shownPath}`);
  return { ok: false, reason: "forbidden" };
}

// PC の外で動くモデル（Ollama の cloud モデルなど）への会話の中継を断る
function rejectModel(model) {
  console.warn(`[net] この PC の中で動かないモデルへの中継を拒否しました: ${String(model).slice(0, 60)}`);
  return { ok: false, reason: "forbidden" };
}

// -----------------------------------------
// Ollama への中継
// -----------------------------------------

// Ollama に送る会話に、起動のしかたで決まる設定を足す
//   - 展示モードでは、モデルを長めに読み込んだままにする（Ollama の既定は5分）
//   - --cpu-only のときは、CPU だけで動かす設定を足す（GPU を使わず、使うスレッドの数も絞る。main/ollama-relay.js の CPU_ONLY_OPTIONS）
function withChatOptions(body) {
  return withRelayOptions(body, { keepAlive: IS_EXHIBIT_MODE ? EXHIBIT_KEEP_ALIVE : null, cpuOnly: IS_CPU_ONLY });
}

async function relayOllama({ path: requestPath, method, body, timeoutMs } = {}) {
  const httpMethod = method || "GET";
  const url = buildRelayUrl("ollama", requestPath, httpMethod);
  if (!url) return rejectRelay("ollama", httpMethod, requestPath);
  // 会話（POST /api/chat）は、この PC の中で動くモデルにだけ送る
  if (httpMethod === "POST" && !isAllowedOllamaModel(body?.model)) return rejectModel(body?.model);
  const bodyToSend = httpMethod === "POST" ? withChatOptions(body) : body;
  return safeFetch(url, {
    method: httpMethod,
    headers: bodyToSend !== undefined ? { "Content-Type": "application/json" } : {},
    body: bodyToSend,
    responseType: "json",
    timeoutMs: readTimeoutMs(timeoutMs),
  });
}

// 返事を少しずつ受け取る版。かけらが届くたびに、頼んだ画面（sender）にだけ送る。
// 画面は、requestId で、自分が頼んだ分のかけらだけを受け取る。
// 戻り値は relayOllama と同じ形で、成功のときは data.message.content に全文が入る
async function relayOllamaStream(sender, requestId, { path: requestPath, method, body, firstPieceTimeoutMs, pieceGapTimeoutMs } = {}) {
  const url = buildRelayUrl("ollama", requestPath, method);
  if (typeof requestId !== "string" || !STREAM_REQUEST_ID_PATTERN.test(requestId) || method !== "POST" || !url) {
    return rejectRelay("ollama", method, requestPath);
  }
  if (!isAllowedOllamaModel(body?.model)) return rejectModel(body?.model);

  return fetchOllamaStream(
    url,
    { ...withChatOptions(body), stream: true },
    (piece) => {
      if (!sender.isDestroyed()) sender.send(STREAM_PIECE_CHANNEL, requestId, piece);
    },
    { firstPieceMs: readTimeoutMs(firstPieceTimeoutMs), pieceGapMs: readTimeoutMs(pieceGapTimeoutMs) }
  );
}

// -----------------------------------------
// VOICEVOX への中継
// -----------------------------------------

async function relayVoicevox({ path: requestPath, method, body, responseType, timeoutMs } = {}) {
  const httpMethod = method || "GET";
  const url = buildRelayUrl("voicevox", requestPath, httpMethod);
  if (!url) return rejectRelay("voicevox", httpMethod, requestPath);
  return safeFetch(url, {
    method: httpMethod,
    headers: body !== undefined ? { "Content-Type": "application/json" } : {},
    body,
    responseType: responseType === "arraybuffer" ? "arraybuffer" : "json",
    timeoutMs: readTimeoutMs(timeoutMs),
  });
}

// -----------------------------------------
// API サーバーへの中継
// -----------------------------------------

// 画面からの中継（net:serverRequest）と、起動のときの片付け（main/leftover-auth.js）で使う。
// 待つ長さは付けない（Node の fetch の既定の5分だけ）。時間切れにすると、サーバーでは済んだ変更を、
// 画面では失敗と出してしまうため
async function requestServer({ path: requestPath, method, body, token } = {}) {
  const httpMethod = method || "GET";
  const url = buildRelayUrl("server", requestPath, httpMethod);
  if (!url) return rejectRelay("server", httpMethod, requestPath);
  const headers = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return safeFetch(url, {
    method: httpMethod,
    headers,
    body,
    responseType: "json",
  });
}

// -----------------------------------------
// IPC の登録
// -----------------------------------------

function registerRelayIpc() {
  handleIpc("net:ollamaRequest", (event, options) => relayOllama(options));
  handleIpc("net:ollamaStream", (event, requestId, options) => relayOllamaStream(event.sender, requestId, options));
  handleIpc("net:voicevoxRequest", (event, options) => relayVoicevox(options));
  handleIpc("net:serverRequest", (event, options) => requestServer(options));
}

module.exports = { requestServer, registerRelayIpc };
