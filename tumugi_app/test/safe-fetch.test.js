// =========================================
// test/safe-fetch.test.js
// main/safe-fetch.js の単体テスト（実行：npm test）
//   - 時間切れは、テストの中で 127.0.0.1 に小さなサーバーを立てて、本当に起こして確かめる（test-helpers/local-server.js）
//   - ほかに、待つ長さの確かめと、safeFetch の戻り値の形（成功・http_error・つながらない・読めない JSON など）を見る
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");
const { inspect } = require("node:util");

const { MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, readTimeoutMs, safeFetch } = require("../main/safe-fetch");
const { startServer, makeClosedUrl, readBody } = require("../test-helpers/local-server");

// -----------------------------------------
// readTimeoutMs（画面から受け取った待つ長さの確かめ）
// -----------------------------------------
test("readTimeoutMs: 1秒〜5分の整数だけを受け付け、ほかは undefined（時間切れを付けない）", () => {
  assert.equal(MIN_TIMEOUT_MS, 1000);
  assert.equal(MAX_TIMEOUT_MS, 300000);
  for (const accepted of [1000, 5000, 180000, 300000]) assert.equal(readTimeoutMs(accepted), accepted);
  for (const rejected of [undefined, null, 0, 999, 300001, 1500.5, NaN, Infinity, -5000, "30000", [30000], { ms: 30000 }]) {
    assert.equal(readTimeoutMs(rejected), undefined, `${inspect(rejected)} を受け付けた`);
  }
});

// -----------------------------------------
// safeFetch：待つ長さを超えたら時間切れ
// -----------------------------------------
test("safeFetch: 答えが来ないときは、待つ長さで timeout を返す", async (testContext) => {
  const url = await startServer(testContext, () => { /* 答えない */ });
  const startedAt = Date.now();
  const result = await safeFetch(url, { timeoutMs: 100 });
  assert.deepEqual(result, { ok: false, reason: "timeout" });
  assert.ok(Date.now() - startedAt < 3000, "待つ長さで止まっていない");
});

test("safeFetch: 答えの途中で止まったときも、timeout を返す（JSON でも、声のデータでも）", async (testContext) => {
  const url = await startServer(testContext, (req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.write('{"models":['); // 続きを送らない
  });
  assert.deepEqual(await safeFetch(url, { timeoutMs: 150 }), { ok: false, reason: "timeout" });
  assert.deepEqual(await safeFetch(url, { timeoutMs: 150, responseType: "arraybuffer" }), { ok: false, reason: "timeout" });
});

test("safeFetch: 待つ長さのうちに答えれば、そのまま受け取る。長さを付けないときも、今までどおり受け取る", async (testContext) => {
  const url = await startServer(testContext, (req, res) => {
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
// safeFetch：成功と失敗の戻り値
// -----------------------------------------
test("safeFetch: メソッド・ヘッダー・body をそのまま送る（オブジェクトの body は JSON にし、文字列はそのまま）", async (testContext) => {
  let received = null;
  const url = await startServer(testContext, async (req, res) => {
    received = { method: req.method, type: req.headers["content-type"], body: await readBody(req) };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });

  const result = await safeFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: { text: "こんにちは" },
  });
  assert.deepEqual(result, { ok: true, status: 200, data: {} });
  assert.deepEqual(received, { method: "POST", type: "application/json", body: '{"text":"こんにちは"}' });

  await safeFetch(url, { method: "POST", body: "そのまま" });
  assert.equal(received.body, "そのまま");
});

test("safeFetch: 2xx でないときは http_error と status。JSON の body は data に入れ、読めなければ null", async (testContext) => {
  const url = await startServer(testContext, (req, res) => {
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
  const result = await safeFetch(await makeClosedUrl(), { timeoutMs: 3000 });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "connection_refused");
  assert.equal(typeof result.message, "string");
});

test("safeFetch: 2xx で JSON が読めなければ invalid_json。arraybuffer と none でも受け取れる", async (testContext) => {
  const url = await startServer(testContext, (req, res) => {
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
