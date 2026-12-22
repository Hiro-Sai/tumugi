// =========================================
// test/safe-fetch.test.js
// main/safe-fetch.js の単体テスト（実行：npm test）
// 時間切れ（レビューの E2）は、テストの中で 127.0.0.1 に小さなサーバーを立てて、本当に起こして確かめる。
// main.js から移した safeFetch の、今までの答え方（成功・http_error・つながらない・読めない JSON など）も確かめる。
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");
const http   = require("node:http");
const { inspect } = require("node:util");

const { MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, readTimeoutMs, safeFetch } = require("../main/safe-fetch");

// テストの中だけで、127.0.0.1 に小さなサーバーを立てる。handler(req, res) が答え方を決める。
// 答えないつなぎも残さないように、テストが終わったら、すべてのつなぎを切ってから閉じる
async function startServer(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

// だれも待ち受けていない（つながらない）ところ。いったん立てたサーバーを閉じて、その番号を使う
async function closedUrl() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}

// 送られてきた body を、最後まで読んでから返す
function readBody(req) {
  return new Promise((resolve) => {
    let text = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { text += chunk; });
    req.on("end", () => resolve(text));
  });
}

// -----------------------------------------
// readTimeoutMs（画面から受け取った待つ長さの確かめ）
// -----------------------------------------
test("readTimeoutMs: 1秒〜5分の整数だけを受け付け、ほかは undefined（時間切れを付けない）", () => {
  assert.equal(MIN_TIMEOUT_MS, 1000);
  assert.equal(MAX_TIMEOUT_MS, 300000);
  for (const ok of [1000, 5000, 180000, 300000]) assert.equal(readTimeoutMs(ok), ok);
  for (const ng of [undefined, null, 0, 999, 300001, 1500.5, NaN, Infinity, -5000, "30000", [30000], { ms: 30000 }]) {
    assert.equal(readTimeoutMs(ng), undefined, `${inspect(ng)} を受け付けた`);
  }
});

// -----------------------------------------
// safeFetch：時間切れ（レビューの E2）
// -----------------------------------------
test("safeFetch: 答えが来ないときは、待つ長さで timeout を返す", async (t) => {
  const url = await startServer(t, () => { /* 答えない */ });
  const started = Date.now();
  const res = await safeFetch(url, { timeoutMs: 100 });
  assert.deepEqual(res, { ok: false, reason: "timeout" });
  assert.ok(Date.now() - started < 3000, "待つ長さで止まっていない");
});

test("safeFetch: 答えの途中で止まったときも、timeout を返す（JSON でも、声のデータでも）", async (t) => {
  const url = await startServer(t, (req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.write('{"models":['); // 続きを送らない
  });
  assert.deepEqual(await safeFetch(url, { timeoutMs: 150 }), { ok: false, reason: "timeout" });
  assert.deepEqual(await safeFetch(url, { timeoutMs: 150, responseType: "arraybuffer" }), { ok: false, reason: "timeout" });
});

test("safeFetch: 待つ長さのうちに答えれば、そのまま受け取る。長さを付けないときも、今までどおり受け取る", async (t) => {
  const url = await startServer(t, (req, res) => {
    setTimeout(() => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ version: "0.25.0" }));
    }, 200);
  });
  const expected = { ok: true, status: 200, data: { version: "0.25.0" } };
  assert.deepEqual(await safeFetch(url, { timeoutMs: 3000 }), expected);
  assert.deepEqual(await safeFetch(url), expected);
});

// -----------------------------------------
// safeFetch：今までの答え方（main.js から移した）
// -----------------------------------------
test("safeFetch: メソッド・ヘッダー・body をそのまま送る（オブジェクトの body は JSON にし、文字列はそのまま）", async (t) => {
  let got = null;
  const url = await startServer(t, async (req, res) => {
    got = { method: req.method, type: req.headers["content-type"], body: await readBody(req) };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });

  const res = await safeFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: { text: "こんにちは" },
  });
  assert.deepEqual(res, { ok: true, status: 200, data: {} });
  assert.deepEqual(got, { method: "POST", type: "application/json", body: '{"text":"こんにちは"}' });

  await safeFetch(url, { method: "POST", body: "そのまま" });
  assert.equal(got.body, "そのまま");
});

test("safeFetch: 2xx でないときは http_error と status。JSON の body は data に入れ、読めなければ null", async (t) => {
  const url = await startServer(t, (req, res) => {
    if (req.url === "/json") {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "model not found" }));
    } else {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("Internal Server Error");
    }
  });
  assert.deepEqual(await safeFetch(`${url}/json`), {
    ok: false, reason: "http_error", status: 404, data: { error: "model not found" },
  });
  assert.deepEqual(await safeFetch(`${url}/text`, { timeoutMs: 3000 }), {
    ok: false, reason: "http_error", status: 500, data: null,
  });
});

test("safeFetch: つながらないときは connection_refused（待つ長さを付けていても、時間切れにしない）", async () => {
  const res = await safeFetch(await closedUrl(), { timeoutMs: 3000 });
  assert.equal(res.ok, false);
  assert.equal(res.reason, "connection_refused");
  assert.equal(typeof res.message, "string");
});

test("safeFetch: 2xx で JSON が読めなければ invalid_json。arraybuffer と none でも受け取れる", async (t) => {
  const url = await startServer(t, (req, res) => {
    res.writeHead(200, { "Content-Type": "application/octet-stream" });
    res.end(Buffer.from([1, 2, 3]));
  });

  const broken = await safeFetch(url);
  assert.equal(broken.ok, false);
  assert.equal(broken.reason, "invalid_json");

  const voice = await safeFetch(url, { responseType: "arraybuffer", timeoutMs: 3000 });
  assert.equal(voice.ok, true);
  assert.ok(voice.data instanceof ArrayBuffer);
  assert.deepEqual([...new Uint8Array(voice.data)], [1, 2, 3]);

  assert.deepEqual(await safeFetch(url, { responseType: "none" }), { ok: true, status: 200, data: null });
});
