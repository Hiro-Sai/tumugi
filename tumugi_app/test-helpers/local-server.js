// =========================================
// test-helpers/local-server.js
// 通信のテストの手伝い：テストの中だけで、127.0.0.1 に小さなサーバーを立てる
// （test/ollama-relay.test.js と test/safe-fetch.test.js が使う）
//   - 時間切れやつながらないときの動きを、まねではなく、本当に起こして確かめるためのもの
//   - test/ の外に置く理由は source-code.js
// =========================================

const http = require("node:http");

// handler(req, res) が答え方を決めるサーバーを立てて、その URL（http://127.0.0.1:番号）を返す。番号は空いているものを使う。
// 答えないつなぎも残さないように、テストが終わったら、すべてのつなぎを切ってから閉じる
async function startServer(testContext, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  testContext.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

// だれも待ち受けていない（つながらない）URL を返す。いったん立てたサーバーを閉じて、その番号を使う
async function makeClosedUrl() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}

// 送られてきた body を、最後まで読んでから、文字（UTF-8）で返す
function readBody(req) {
  return new Promise((resolve) => {
    let text = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { text += chunk; });
    req.on("end", () => resolve(text));
  });
}

module.exports = { startServer, makeClosedUrl, readBody };
