// =========================================
// test/ollama-relay.test.js
// main/ollama-relay.js の単体テスト（実行：npm test）
// 返事の読み取り（readOllamaStream）と、かけらを送るチャンネル名のテストは、レビューの E4。
// 返事を少しずつ頼むとき（fetchOllamaStream）の時間切れ（レビューの E2）は、
// テストの中で 127.0.0.1 に小さなサーバーを立てて、本当に起こして確かめる。
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");
const http   = require("node:http");
const fs     = require("fs");
const path   = require("path");

const {
  CPU_ONLY_OPTIONS, STREAM_PIECE_CHANNEL,
  withRelayOptions, createLineSplitter, readOllamaStream, fetchOllamaStream,
} = require("../main/ollama-relay");

// -----------------------------------------
// withRelayOptions
// -----------------------------------------
test("withRelayOptions: 何も付けないときは、中身の同じ別のオブジェクトを返す", () => {
  const body = { model: "gemma4:e4b", stream: false, options: { num_ctx: 8192 } };
  for (const settings of [undefined, {}, { keepAlive: null, cpuOnly: false }]) {
    const result = withRelayOptions(body, settings);
    assert.deepEqual(result, body);
    assert.notEqual(result, body);
  }
});

test("withRelayOptions: 展示モードでは keep_alive を付ける", () => {
  const result = withRelayOptions({ model: "gemma4:e4b" }, { keepAlive: "60m", cpuOnly: false });
  assert.equal(result.keep_alive, "60m");
});

test("withRelayOptions: CPU だけのときは num_gpu 0・num_thread 4 を足し、ほかの options は残す", () => {
  const result = withRelayOptions(
    { model: "gemma4:e4b", options: { num_ctx: 8192, temperature: 0.75 } },
    { keepAlive: null, cpuOnly: true }
  );
  assert.deepEqual(result.options, { num_ctx: 8192, temperature: 0.75, num_gpu: 0, num_thread: 4 });
  assert.deepEqual(CPU_ONLY_OPTIONS, { num_gpu: 0, num_thread: 4 });
});

test("withRelayOptions: 両方を一緒に付けられ、渡した body は変えない", () => {
  const body = { model: "gemma4:e4b", options: { num_ctx: 8192 } };
  const before = JSON.stringify(body);
  const result = withRelayOptions(body, { keepAlive: "60m", cpuOnly: true });
  assert.equal(JSON.stringify(body), before);
  assert.equal(result.keep_alive, "60m");
  assert.deepEqual(result.options, { num_ctx: 8192, num_gpu: 0, num_thread: 4 });
});

test("withRelayOptions: オブジェクトでない body は、そのまま返す", () => {
  const settings = { keepAlive: "60m", cpuOnly: true };
  assert.equal(withRelayOptions(undefined, settings), undefined);
  assert.equal(withRelayOptions("x", settings), "x");
});

// -----------------------------------------
// createLineSplitter
// -----------------------------------------
test("createLineSplitter: かけらの境目で切れた行は、次のかけらとつなぐ", () => {
  const splitter = createLineSplitter();
  assert.deepEqual(splitter.push('{"a":1}\n{"b"'), ['{"a":1}']);
  assert.deepEqual(splitter.push(":2}\n"), ['{"b":2}']);
  assert.deepEqual(splitter.push("\r\n\n"), []);
  assert.deepEqual(splitter.push('{"c":3}'), []);
  assert.deepEqual(splitter.flush(), ['{"c":3}']);
});

// -----------------------------------------
// 返事をまねる道具
// -----------------------------------------

// Ollama が返す1行（JSON と改行）。かけら（content）だけの行と、最後の行（done: true）
const pieceLine = (content) => JSON.stringify({ message: { role: "assistant", content }, done: false }) + "\n";
const doneLine  = JSON.stringify({ message: { role: "assistant", content: "" }, done: true, eval_count: 3 }) + "\n";

// chunks（文字列か Uint8Array）を、この順に1つずつ届ける Response を作る（サーバーを使わない読み取りのテスト用）
function streamResponse(chunks) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
      controller.close();
    },
  }));
}

// テストの中だけで、127.0.0.1 に小さなサーバーを立てる（test/safe-fetch.test.js と同じ）。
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
// readOllamaStream（main.js から移した。レビューの E4）
// -----------------------------------------
test("readOllamaStream: かけらを届いた順に onPiece に渡し、最後の行を土台に全文を返す", async () => {
  const pieces = [];
  let dataCount = 0;
  // 1行が2つのかけらに分かれて届く・\r\n で区切られる・最後の行に改行がない、を混ぜる
  const res = await readOllamaStream(
    streamResponse([
      pieceLine("こん").replace("\n", "\r\n") + '{"message":{"role":"assistant","content":"に',
      'ちは"},"done":false}\n',
      JSON.stringify({ message: { role: "assistant", content: "" }, done: true, eval_count: 2 }),
    ]),
    (piece) => pieces.push(piece),
    () => { dataCount += 1; }
  );
  assert.deepEqual(pieces, ["こん", "にちは"]);
  assert.equal(dataCount, 3, "届くたびに onData を呼んでいない");
  assert.deepEqual(res, {
    ok: true,
    status: 200,
    data: { message: { role: "assistant", content: "こんにちは" }, done: true, eval_count: 2 },
  });
});

test("readOllamaStream: 文字（UTF-8）の途中で分かれて届いても、正しく読む", async () => {
  const bytes = new TextEncoder().encode(pieceLine("つむぎ") + doneLine);
  const cut = bytes.indexOf(0xe3) + 1; // 最初の日本語の文字（3バイト）の、1バイト目のあと
  const pieces = [];
  const res = await readOllamaStream(streamResponse([bytes.slice(0, cut), bytes.slice(cut)]), (piece) => pieces.push(piece));
  assert.deepEqual(pieces, ["つむぎ"]);
  assert.equal(res.ok, true);
  assert.equal(res.data.message.content, "つむぎ");
});

test("readOllamaStream: エラーの行が届いたら、そこで止めて unknown（Ollama の文を message に入れる）", async () => {
  const pieces = [];
  const res = await readOllamaStream(
    streamResponse([
      pieceLine("あ"),
      JSON.stringify({ error: "model runner has unexpectedly stopped" }) + "\n",
      pieceLine("い"),
      doneLine,
    ]),
    (piece) => pieces.push(piece)
  );
  assert.deepEqual(res, { ok: false, reason: "unknown", message: "model runner has unexpectedly stopped" });
  assert.deepEqual(pieces, ["あ"]);
});

test("readOllamaStream: 読めない行（JSON でない・オブジェクトでない）は invalid_json", async () => {
  for (const bad of ["not json\n", "[1,2]\n", "null\n", '"text"\n']) {
    const res = await readOllamaStream(streamResponse([bad, doneLine]), () => {});
    assert.deepEqual(res, { ok: false, reason: "invalid_json" }, bad);
  }
});

test("readOllamaStream: 最後の行（done: true）が届かずに終わったら、途中で切れたものとして unknown", async () => {
  const res = await readOllamaStream(streamResponse([pieceLine("途中")]), () => {});
  assert.deepEqual(res, { ok: false, reason: "unknown", message: "stream_ended_without_done" });
});

// -----------------------------------------
// fetchOllamaStream（返事を少しずつ頼む。時間切れはレビューの E2）
// -----------------------------------------
test("fetchOllamaStream: body を JSON で POST し、届いたかけらを渡して、全文を返す", async (t) => {
  let got = null;
  const url = await startServer(t, async (req, res) => {
    got = { method: req.method, type: req.headers["content-type"], body: JSON.parse(await readBody(req)) };
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    res.write(pieceLine("やっ"));
    res.end(pieceLine("ほー") + doneLine);
  });
  const body = { model: "gemma4:e4b", messages: [{ role: "user", content: "こんにちは" }], stream: true };
  const pieces = [];
  const res = await fetchOllamaStream(url, body, (piece) => pieces.push(piece), { firstPieceMs: 3000, pieceGapMs: 3000 });
  assert.deepEqual(got, { method: "POST", type: "application/json", body });
  assert.deepEqual(pieces, ["やっ", "ほー"]);
  assert.equal(res.ok, true);
  assert.equal(res.data.message.content, "やっほー");
});

test("fetchOllamaStream: 最初に何も届かなければ、firstPieceMs で timeout", async (t) => {
  const url = await startServer(t, () => { /* 答えない */ });
  const started = Date.now();
  const res = await fetchOllamaStream(url, {}, () => {}, { firstPieceMs: 100, pieceGapMs: 3000 });
  assert.deepEqual(res, { ok: false, reason: "timeout" });
  assert.ok(Date.now() - started < 2500, "firstPieceMs で止まっていない");
});

test("fetchOllamaStream: 頭だけ届いて、かけらが来ないときも、firstPieceMs で timeout", async (t) => {
  const url = await startServer(t, (req, res) => {
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    res.flushHeaders(); // 頭だけ送り、かけらは送らない
  });
  const started = Date.now();
  const res = await fetchOllamaStream(url, {}, () => {}, { firstPieceMs: 150, pieceGapMs: 3000 });
  assert.deepEqual(res, { ok: false, reason: "timeout" });
  assert.ok(Date.now() - started < 2500, "firstPieceMs で止まっていない");
});

test("fetchOllamaStream: 途中で止まったら、pieceGapMs で timeout（それまでのかけらは渡してある）", async (t) => {
  const url = await startServer(t, (req, res) => {
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    res.write(pieceLine("あのね")); // 続きを送らない
  });
  const pieces = [];
  const started = Date.now();
  const res = await fetchOllamaStream(url, {}, (piece) => pieces.push(piece), { firstPieceMs: 3000, pieceGapMs: 150 });
  assert.deepEqual(res, { ok: false, reason: "timeout" });
  assert.deepEqual(pieces, ["あのね"]);
  assert.ok(Date.now() - started < 2500, "pieceGapMs で止まっていない（最初の時間のままになっている）");
});

test("fetchOllamaStream: 届き続けるあいだは切れない（firstPieceMs を、全体の上限にしない）", async (t) => {
  const url = await startServer(t, (req, res) => {
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    let count = 0;
    const timer = setInterval(() => {
      count += 1;
      if (count <= 6) {
        res.write(pieceLine(String(count)));
        return;
      }
      clearInterval(timer);
      res.end(doneLine);
    }, 60);
    res.on("close", () => clearInterval(timer));
  });
  const pieces = [];
  // 全体では約0.4秒かかるが、最初のかけらは0.2秒のうちに、そのあとは0.3秒のうちに、いつも届く
  const res = await fetchOllamaStream(url, {}, (piece) => pieces.push(piece), { firstPieceMs: 200, pieceGapMs: 300 });
  assert.equal(res.ok, true, `途中で切れた（${res.reason}）`);
  assert.deepEqual(pieces, ["1", "2", "3", "4", "5", "6"]);
});

test("fetchOllamaStream: 断られたら http_error、つながらなければ connection_refused（時間切れにしない）", async (t) => {
  const url = await startServer(t, (req, res) => {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "model 'x' not found" }));
  });
  const waits = { firstPieceMs: 3000, pieceGapMs: 3000 };
  assert.deepEqual(await fetchOllamaStream(url, {}, () => {}, waits), { ok: false, reason: "http_error", status: 404 });

  const refused = await fetchOllamaStream(await closedUrl(), {}, () => {}, waits);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "connection_refused");
});

test("fetchOllamaStream: 待つ長さを渡さなければ、時間切れを付けない", async (t) => {
  const url = await startServer(t, (req, res) => {
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    setTimeout(() => res.end(pieceLine("ゆっくり") + doneLine), 300);
  });
  const res = await fetchOllamaStream(url, {}, () => {});
  assert.equal(res.ok, true);
  assert.equal(res.data.message.content, "ゆっくり");
});

// -----------------------------------------
// かけらを送るチャンネル名（レビューの E4）
// preload.js は sandbox で動き、この部品を require できないので、同じ文字を書いている
// -----------------------------------------
test("STREAM_PIECE_CHANNEL: main/relay-ipc.js が送る名前と、preload.js が受け取る名前が同じ", () => {
  const read = (name) => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
  const preload = read("preload.js");
  const relay = read("main/relay-ipc.js");

  const match = preload.match(/^const STREAM_PIECE_CHANNEL = "([^"]+)";/m);
  assert.ok(match, "preload.js の STREAM_PIECE_CHANNEL が見つからない");
  assert.equal(match[1], STREAM_PIECE_CHANNEL);
  assert.match(preload, /ipcRenderer\.on\(STREAM_PIECE_CHANNEL,/);
  assert.match(preload, /ipcRenderer\.removeListener\(STREAM_PIECE_CHANNEL,/);

  // relay-ipc.js は、この部品の名前で送る
  assert.match(relay, /const \{[^}]*\bSTREAM_PIECE_CHANNEL\b[^}]*\} = require\("\.\/ollama-relay"\);/);
  assert.match(relay, /sender\.send\(STREAM_PIECE_CHANNEL, requestId, piece\)/);
});
