// =========================================
// main/safe-fetch.js
// Ollama・VOICEVOX・API サーバーに中継するときの fetch（safeFetch）と、
// 画面から受け取った「待つ長さ」の確かめ（readTimeoutMs）。
// main/relay-ipc.js と、テストから使う。Electron に依存しない。
//
// 時間切れ：
//   - 画面が待つ呼び出し（安全の判定・起動のときの確かめ・声の作成）には、待つ長さ（timeoutMs）を付ける。
//     その長さのうちに答えを読み終えられないときは、{ ok: false, reason: "timeout" } を返す。
//     長さは画面の側で決める（Ollama は js/shared/ollama.js の TIMEOUTS、VOICEVOX は js/chat/voice.js と js/chat/connections.js）。
//     返事（少しずつ受け取る）の時間切れは、main/ollama-relay.js の fetchOllamaStream で見る。
//   - 長さを付けない呼び出し（裏の整え・記憶の抽出・要約と、API サーバー）は、Node の fetch の既定に任せる
//     （中身の undici は、答えの頭も続きも5分届かないと失敗する。そのときは connection_refused などになる）。
//     裏の呼び出しに付けないのは、入力を止めないうえ、途中で切ると、そこまでの作業と Ollama のキャッシュがむだになるため。
//     API サーバーに付けないのは、時間切れにすると、サーバーでは済んだ変更（パスワードの変更など）を、画面では失敗と
//     出してしまうため。サーバーを社内の LAN に出すときに、画面への知らせ方と一緒に考え直す。
// =========================================

// 画面から受け取れる待つ長さ（ミリ秒）。5分より長くしても、先に Node の fetch の既定で切れる
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 300000;

// 画面から受け取った待つ長さを確かめる。1秒〜5分の整数ならそのまま返し、それ以外は undefined（時間切れを付けない）
function readTimeoutMs(value) {
  return Number.isInteger(value) && value >= MIN_TIMEOUT_MS && value <= MAX_TIMEOUT_MS ? value : undefined;
}

function buildTimeoutResult() {
  return { ok: false, reason: "timeout" };
}

// 2xx の答えの本文を、responseType に合わせて読み、safeFetch の戻り値の形で返す。
// 読んでいるあいだに時間切れになったときも、timeout にする。時間切れかは signal.aborted で見る（止めたときの例外の形に頼らないため）
async function readBody(response, responseType, signal) {
  if (responseType === "none") {
    return { ok: true, status: response.status, data: null };
  }

  if (responseType === "arraybuffer") {
    try {
      const bodyBytes = await response.arrayBuffer();
      return { ok: true, status: response.status, data: bodyBytes };
    } catch (err) {
      if (signal?.aborted === true) return buildTimeoutResult();
      return { ok: false, reason: "unknown", message: err.message };
    }
  }

  try {
    const data = await response.json();
    return { ok: true, status: response.status, data };
  } catch (err) {
    if (signal?.aborted === true) return buildTimeoutResult();
    return { ok: false, reason: "invalid_json", message: err.message };
  }
}

// 中継の fetch。戻り値は必ず次の2つの形のどちらか
// （main/relay-ipc.js の中継も、main/ollama-relay.js の fetchOllamaStream も、同じ形で返す）：
//   成功: { ok: true, status, data }
//   失敗: { ok: false, reason, status?, message?, data? }
// reason の種類：
//   "connection_refused"  つながらない（fetch が例外を投げた。message に例外の文）
//   "http_error"          2xx でない答え（status。data には、答えが JSON ならその中身、読めなければ null）
//   "invalid_json"        2xx だが、JSON として読めない（message に例外の文）。responseType が "json" のときだけ
//   "unknown"             2xx だが、本文を読めなかった（message に例外の文）。responseType が "arraybuffer" のときだけ
//   "timeout"             timeoutMs のうちに、答えを読み終えられなかった（2xx でない答えは、読み終えられなくても
//                         http_error。時間切れより先に、つながらないと分かったときは connection_refused）
//   "forbidden"           safeFetch は返さない。main/relay-ipc.js が、許していない中継を、呼ぶ前に断るときの reason
//                         （許可リストにない中継は rejectRelay、PC の外で動くモデルは rejectModel）
// responseType: "json"（デフォルト） | "arraybuffer"（声のデータ） | "none"（答えは読まず、data は null）
// timeoutMs: 待つ長さ（ミリ秒）。付けたときは、答えを読み終えるまでを、この長さで切る。付けなければ切らない
async function safeFetch(url, { method = "GET", headers = {}, body, responseType = "json", timeoutMs } = {}) {
  const signal = timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined;

  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body !== undefined
        ? (typeof body === "string" ? body : JSON.stringify(body))
        : undefined,
      signal,
    });
  } catch (err) {
    if (signal?.aborted === true) return buildTimeoutResult();
    return { ok: false, reason: "connection_refused", message: err.message };
  }

  if (!response.ok) {
    let errorBody = null;
    try { errorBody = await response.json(); } catch { /* JSONでなければ無視 */ }
    return { ok: false, reason: "http_error", status: response.status, data: errorBody };
  }

  return readBody(response, responseType, signal);
}

module.exports = {
  MIN_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  readTimeoutMs,
  safeFetch,
};
