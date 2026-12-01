// =========================================
// js/ollama.js
// Ollama の呼び出しの設定（モデル名・num_ctx・先読み用の body・時間の読み取り・待つ長さ）と、
// 使うモデルが入っているかの確かめを1か所にまとめる。
// 画面（index.html から script.js より先に読み込む）と、単体テスト（test/ollama.test.js）の両方から使う。
//
// 使うモデルは DEFAULT_MODEL だけで決める。以前は、PC（localStorage の tumugi_model）に保存した名前を先に使っていたが、
// 書き換える画面がなく、古い名前が残ると使い続けてしまうため、読まなくした（2026-11-20、レビューの C1）。
// モデルを変えるときは DEFAULT_MODEL をここで書き換えるか、将来の設定ファイル（レビューの D8）で上書きすること。
//
// /api/chat には必ず think: false を付ける。Gemma 4 は何も指定しないと
// 「考えてから答える」モードで動き、考える部分だけで num_predict を使い切って
// 返事（content）が空になるため（2026-10-13 に確認）。
// 考えるモードのないモデルに付けても、エラーにはならない。
//
// num_ctx は、すべての呼び出しで NUM_CTX にそろえる。値が違うと、そのたびに
// モデルを読み込み直す（2026-10-13 の測定で、記憶の抽出だけ 2048 だった頃は10往復で19回、
// 1回あたり約10秒）。モデルと num_ctx がずれると、先読みで作ったキャッシュも効かなくなる。
// =========================================

(function () {
  "use strict";

  const DEFAULT_MODEL = "gemma4:e4b";
  const NUM_CTX       = 8192;

  // 画面が Ollama を待つ長さ（ミリ秒。レビューの E2）。この長さのうちに答えないときは、知らせを出して入力を戻す。
  // 裏の呼び出し（整え・記憶の抽出・要約）には付けない（入力を止めず、途中で切ると、作業とキャッシュがむだになるため）。
  // main.js（safe-fetch.js の readTimeoutMs）が受け付けるのは1秒〜5分の整数だけで、ほかの値では時間切れが付かない
  // （test/ollama.test.js が確かめる）
  const TIMEOUTS = Object.freeze({
    judgeMs:           180000, // 安全の判定（まとめて受け取る）。CPU だけの遅い PC の、ログインしてすぐの1回目（見込み1〜2分）も切らない長さ
    replyFirstPieceMs: 180000, // 返事の、最初のかけらが届くまで（判定と同じ考え）
    replyPieceGapMs:    60000, // 返事の、かけらとかけらのあいだ（ふつうは1秒もあかない）
    checkMs:            10000, // 起動のときの確かめ（/api/tags）。モデルを動かさないので、すぐ答える
  });

  // 先読みと整え用の body。messages の最後が assistant だと、Ollama はその続きを書く形で読む。
  // 書かせるのは1語だけ（num_predict: 1）で、読ませた入力をキャッシュに残すのが目的
  function buildPrefillRequest(model, messages) {
    return {
      model,
      messages,
      stream: false,
      think: false,
      options: { temperature: 0, num_ctx: NUM_CTX, num_predict: 1 },
    };
  }

  // Ollama の応答から、読み込んだ語数と時間を取り出す。時間はナノ秒で届くので、ミリ秒の整数に直す
  function readTimings(data) {
    const d = data || {};
    return {
      promptTokens: d.prompt_eval_count || 0,
      promptMs:     Math.round((d.prompt_eval_duration || 0) / 1e6),
      evalTokens:   d.eval_count || 0,
      evalMs:       Math.round((d.eval_duration || 0) / 1e6),
    };
  }

  // モデルの名前を、Ollama と同じ決まりでそろえる（比べるため）。読めないときは空の文字列。
  // 大文字と小文字は区別しない。タグ（最後の「/」より後ろの「:」から先）がなければ latest として扱う。
  // 最後の「/」より後ろだけを見るのは、ホスト名に付く「:5000」のような番号を、タグと取り違えないため。
  // どちらも Ollama 0.40.16 で確かめた（2026-11-18。「GEMMA4:E4B」も、タグのない名前も、同じモデルとして扱われた）
  function normalizeModelName(name) {
    if (typeof name !== "string") return "";
    const trimmed = name.trim().toLowerCase();
    if (!trimmed) return "";
    const lastPart = trimmed.slice(trimmed.lastIndexOf("/") + 1);
    return lastPart.includes(":") ? trimmed : `${trimmed}:latest`;
  }

  // /api/tags の答え（{ models: [{ name, model, ... }] }）に、modelName のモデルがあるか。
  // 名前の前のほうが同じというだけでは「ある」にしない（gemma4:e2b しか入っていないのに、gemma4:e4b を「ある」にしないため）。
  // 答えが読めないときは false
  function hasModel(tagsData, modelName) {
    const want = normalizeModelName(modelName);
    if (!want) return false;
    const models = Array.isArray(tagsData?.models) ? tagsData.models : [];
    return models.some((m) =>
      normalizeModelName(m?.name) === want || normalizeModelName(m?.model) === want
    );
  }

  // Ollama の答え（または、その reason と status を写した例外）が「モデルが入っていない」か。
  // /api/chat は Ollama に必ずある道なので、404 はモデルがないときだけ返る
  // （Ollama 0.40.16 で、少しずつ受け取るときも、まとめて受け取るときも、404 と「model '…' not found」が返った。2026-11-18）
  function isModelMissing(res) {
    return res?.reason === "http_error" && res?.status === 404;
  }

  const api = Object.freeze({
    DEFAULT_MODEL, NUM_CTX, TIMEOUTS,
    buildPrefillRequest, readTimings, hasModel, isModelMissing,
  });

  // テスト（Node）では module.exports、画面では window.TumugiOllama として使う
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    globalThis.TumugiOllama = api;
  }
})();
