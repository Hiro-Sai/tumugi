// =========================================
// safe-fetch.js
// main.js が、Ollama・VOICEVOX・API サーバーに中継するときの fetch（safeFetch）と、
// 画面から受け取った「待つ長さ」の確かめ（readTimeoutMs）。main.js から移した（レビューの E2）。
// Electron に依存しない関数だけを置き、main.js とテスト（test/safe-fetch.test.js）から使う。
//
// 時間切れ（レビューの E2）：
//   - 画面が待つ呼び出し（安全の判定・起動のときの確かめ・声の作成）は、待つ長さ（timeoutMs）を付けて頼む。
//     その長さのうちに答えを読み終えられないときは、{ ok: false, reason: "timeout" } を返す。
//     長さは画面の側で決める（Ollama は js/shared/ollama.js の TIMEOUTS、VOICEVOX は js/chat/voice.js と js/chat/connections.js）。
//     返事（少しずつ受け取る）の時間切れは、ollama-relay.js の fetchOllamaStream で見る。
//   - 長さを付けない呼び出し（裏の整え・記憶の抽出・要約と、API サーバー）は、今までどおり Node の fetch の既定に任せる
//     （中身の undici は、答えの頭も、続きも、5分届かないと失敗する。そのときは connection_refused などになる）。
//     裏の呼び出しは入力を止めず、途中で切ると、そこまでの作業と Ollama のキャッシュがむだになるため。
//     API サーバーは、時間切れにすると、サーバーでは済んだ変更（パスワードの変更など）を、画面では失敗と出してしまうため
//     （LAN に出すとき（レビューの E7）に、知らせ方と一緒に考える）。
// =========================================

// 画面から受け取れる待つ長さ（ミリ秒）。5分より長くしても、先に Node の fetch の既定で切れる
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 300000;

// 画面から受け取った待つ長さを確かめる。1秒〜5分の整数ならそのまま返し、それ以外は undefined（時間切れを付けない）
function readTimeoutMs(value) {
  return Number.isInteger(value) && value >= MIN_TIMEOUT_MS && value <= MAX_TIMEOUT_MS ? value : undefined;
}

function timeoutResult() {
  return { ok: false, reason: "timeout" };
}

// =========================================
// 共通の fetch
// 戻り値は必ずこの2形式のどちらか：
//   成功: { ok: true, status, data }
//   失敗: { ok: false, reason: "connection_refused"|"http_error"|"invalid_json"|"unknown"|"timeout"|"forbidden", status?, message?, data? }
// responseType: "json"（デフォルト） | "arraybuffer" | "none"
// timeoutMs: 待つ長さ（ミリ秒）。付けたときは、答えを読み終えるまでを、この長さで切る。付けなければ切らない
// "forbidden" だけは safeFetch ではなく、main.js が呼ぶ前に返す
// （許可リストにない中継は rejectRelay、PC の外で動くモデルは rejectModel）。
// =========================================
async function safeFetch(url, { method = "GET", headers = {}, body, responseType = "json", timeoutMs } = {}) {
  // 時間切れで止めたかは、signal.aborted で見る（止めたときの例外の形に頼らないため）
  const signal = timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined;
  const timedOut = () => signal?.aborted === true;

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
    if (timedOut()) return timeoutResult();
    return { ok: false, reason: "connection_refused", message: err.message };
  }

  if (!response.ok) {
    let errBody = null;
    try { errBody = await response.json(); } catch { /* JSONでなければ無視 */ }
    return { ok: false, reason: "http_error", status: response.status, data: errBody };
  }

  if (responseType === "none") {
    return { ok: true, status: response.status, data: null };
  }

  if (responseType === "arraybuffer") {
    try {
      const buf = await response.arrayBuffer();
      return { ok: true, status: response.status, data: buf };
    } catch (err) {
      if (timedOut()) return timeoutResult();
      return { ok: false, reason: "unknown", message: err.message };
    }
  }

  try {
    const data = await response.json();
    return { ok: true, status: response.status, data };
  } catch (err) {
    if (timedOut()) return timeoutResult();
    return { ok: false, reason: "invalid_json", message: err.message };
  }
}

module.exports = {
  MIN_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  readTimeoutMs,
  safeFetch,
};
