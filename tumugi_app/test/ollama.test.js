// =========================================
// test/ollama.test.js
// js/shared/ollama.js の単体テスト（実行：npm test）
//   - 画面が待つ長さ（TIMEOUTS）は、main 側の確かめ（main/safe-fetch.js の readTimeoutMs）と合わせて見る
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const ollama = require("../js/shared/ollama");
const {
  DEFAULT_MODEL, NUM_CTX, TIMEOUTS, buildPrefillRequest, readTimings, hasModel, isModelMissing,
} = ollama;
const { readTimeoutMs } = require("../main/safe-fetch");

// -----------------------------------------
// 使うモデル（DEFAULT_MODEL だけで決める。PC に保存した値は読まない）
// -----------------------------------------
test("使うモデルは DEFAULT_MODEL（gemma4:e4b）だけで決め、保存した値を読むしくみはない", () => {
  assert.equal(DEFAULT_MODEL, "gemma4:e4b");
  assert.equal(ollama.getOllamaModel, undefined);
  assert.equal(ollama.MODEL_KEY, undefined);
});

// -----------------------------------------
// TIMEOUTS（画面が Ollama を待つ長さ）
// -----------------------------------------
test("TIMEOUTS: どれも main 側が受け付ける長さ（1秒〜5分の整数）で、Node の fetch の既定（5分）より短い", () => {
  assert.deepEqual(Object.keys(TIMEOUTS).sort(), ["checkMs", "judgeMs", "replyFirstPieceMs", "replyPieceGapMs"]);
  for (const [name, ms] of Object.entries(TIMEOUTS)) {
    // 受け付けない値だと、main 側は時間切れを付けない（付け忘れと同じになる）
    assert.equal(readTimeoutMs(ms), ms, `${name} を main 側が受け付けない`);
    assert.ok(ms < 300000, `${name} が5分より短くない（付けても効かない）`);
  }
  // かけらのあいだは、最初のかけらまでより短い（最初は、モデルの読み込みと順番待ちを含むため）
  assert.ok(TIMEOUTS.replyPieceGapMs < TIMEOUTS.replyFirstPieceMs);
  assert.ok(Object.isFrozen(TIMEOUTS));
});

// -----------------------------------------
// buildPrefillRequest
// -----------------------------------------
test("buildPrefillRequest: 1語だけ書かせ、num_ctx は 8192", () => {
  const messages = [
    { role: "system", content: "指示" },
    { role: "user", content: "今日も疲れた" },
    { role: "assistant", content: "{\"emotion\":\"normal\",\"line\":\"" },
  ];
  const body = buildPrefillRequest("gemma4:e4b", messages);

  assert.equal(NUM_CTX, 8192);
  assert.equal(body.model, "gemma4:e4b");
  assert.equal(body.options.num_ctx, 8192);
  assert.equal(body.options.num_predict, 1);
  assert.equal(body.think, false);
  assert.equal(body.stream, false);
  assert.deepEqual(body.messages, messages);
});

// -----------------------------------------
// readTimings
// -----------------------------------------
test("readTimings: ナノ秒をミリ秒に直す", () => {
  const data = {
    prompt_eval_count: 1206, prompt_eval_duration: 16_479_000_000,
    eval_count: 30,          eval_duration: 2_100_400_000,
  };
  assert.deepEqual(readTimings(data), { promptTokens: 1206, promptMs: 16479, evalTokens: 30, evalMs: 2100 });
});

test("readTimings: 欄がなければ0", () => {
  const allZero = { promptTokens: 0, promptMs: 0, evalTokens: 0, evalMs: 0 };
  assert.deepEqual(readTimings({}), allZero);
  assert.deepEqual(readTimings(undefined), allZero);
});

// -----------------------------------------
// hasModel（起動時に、使うモデルが Ollama に入っているかを確かめる）
// 渡すのは /api/tags の答え（{ models: [{ name, model, ... }] }）
// -----------------------------------------
test("hasModel: 使うモデルと同じ名前があれば true（name がなければ model で比べる）", () => {
  assert.equal(hasModel({ models: [{ name: "qwen3.5:4b" }, { name: "gemma4:e4b" }] }, "gemma4:e4b"), true);
  assert.equal(hasModel({ models: [{ model: "gemma4:e4b" }] }, "gemma4:e4b"), true);
});

test("hasModel: 名前の前のほうが同じだけのモデルしかなければ false", () => {
  const tags = {
    models: [{ name: "gemma4:e2b" }, { name: "gemma:2b" }, { name: "gemma4:e4b-it-qat" }, { name: "gemma4:latest" }],
  };
  assert.equal(hasModel(tags, "gemma4:e4b"), false);
});

test("hasModel: 大文字と小文字は区別しない（Ollama と同じ）", () => {
  assert.equal(hasModel({ models: [{ name: "gemma4:e4b" }] }, "GEMMA4:E4B"), true);
  assert.equal(hasModel({ models: [{ name: "hf.co/Org/Model-GGUF:Q4_K_M" }] }, "hf.co/org/model-gguf:q4_k_m"), true);
});

test("hasModel: タグのない名前は latest として比べる（ホスト名の「:」はタグにしない）", () => {
  const tags = { models: [{ name: "someone/model-x:latest" }, { name: "localhost:5000/model-y:latest" }] };
  assert.equal(hasModel(tags, "someone/model-x"), true);
  assert.equal(hasModel(tags, "localhost:5000/model-y"), true);
  assert.equal(hasModel(tags, "model-x"), false); // 名前空間が違う
  assert.equal(hasModel({ models: [{ name: "gemma4:e4b" }] }, "gemma4"), false); // gemma4 は gemma4:latest のこと
});

test("hasModel: 一覧やモデル名が読めないときは false", () => {
  const tags = { models: [{ name: "gemma4:e4b" }] };
  assert.equal(hasModel({ models: [] }, "gemma4:e4b"), false);
  assert.equal(hasModel({}, "gemma4:e4b"), false);
  assert.equal(hasModel(null, "gemma4:e4b"), false);
  assert.equal(hasModel({ models: "gemma4:e4b" }, "gemma4:e4b"), false);
  assert.equal(hasModel({ models: [null, {}, { name: 1 }] }, "gemma4:e4b"), false);
  assert.equal(hasModel(tags, ""), false);
  assert.equal(hasModel(tags, undefined), false);
});

// -----------------------------------------
// isModelMissing（話しかけたときの失敗が、モデルが入っていないためかを見分ける）
// -----------------------------------------
test("isModelMissing: Ollama が 404 を返したときだけ true", () => {
  assert.equal(isModelMissing({ ok: false, reason: "http_error", status: 404 }), true);
  // 返事の呼び出しが投げる例外（Ollama の答えの reason と status を写したもの）
  const replyError = Object.assign(new Error("ollama_error"), { reason: "http_error", status: 404 });
  assert.equal(isModelMissing(replyError), true);

  assert.equal(isModelMissing({ ok: false, reason: "http_error", status: 500 }), false);
  assert.equal(isModelMissing({ ok: false, reason: "connection_refused" }), false);
  assert.equal(isModelMissing({ ok: false, reason: "forbidden" }), false);
  assert.equal(isModelMissing(null), false);
  assert.equal(isModelMissing(undefined), false);
});
