// =========================================
// js/chat/memory.js
// つむぎが覚えている、本人についてのこと（記憶）：読み込み・保存と、会話からの抽出。
//   - 社員ごとに、その人のパスワードから作った鍵で暗号化して保存する（main/memory-ipc.js・main/memory-crypto.js）
//   - 起動のときに loadMemoryFromStore で1回だけ読み込み、あとはここに置いた写しを使う
//   - 記憶（userMemory）は置きかえるだけで、中を直接書きかえない。置きかえるたびに memoryRevision を1つ増やす
//     （test/memory-extraction.test.js が確かめる）
// =========================================
import * as MemoryRules from "./memory-rules.js";
import * as Ollama from "../shared/ollama.js";
import * as Prompt from "./prompt.js";

let userMemory = {};
const state = {
  // この社員の記憶が保存されているか。「はじめに」の窓を出すかどうかを決めるのに使う
  // （飛ばしたときも空の記憶を保存するので、一度でも答えた社員は true になる）
  hasSavedMemory: false,
  // 前の記憶を読めなかったか（パスワードがリセットされた・ほかの PC で変えた・ファイルが壊れたなど。
  // main/memory-ipc.js の getMemory、扱いは main/memory-crypto.js の openMemoryRecord）。「はじめに」の窓で、もう一度聞く理由を出すのに使う
  isMemoryLost: false,
};
// 記憶が変わった回数。記憶を変える関数（loadMemoryFromStore・saveMemory・forgetAll）で1つ増やす。
// 記憶の抽出（extractAndSaveMemory）は、始める前の記憶の写しに足して保存するので、Ollama を待つあいだに
// 本人が記憶の窓で直す・削除する・全部忘れると、その保存で元に戻ってしまう。そのため、保存の前にこの回数を比べ、
// 変わっていたら、その回の結果を入れない（本人の操作を優先する）
let memoryRevision = 0;
// 記憶の抽出で新しく分かったこと。次の返事の入力で、発言の後ろに1回だけ付ける
// （システムプロンプトは会話の途中では変えないため。取り出すのは takePendingFacts）。
// 履歴を作り直したときは、今の記憶がシステムプロンプトに入るので、空にする（js/chat/current-conversation.js の applyPendingRebuild）
let pendingFacts = {};

export function hasSavedMemory() {
  return state.hasSavedMemory;
}

export function isMemoryLost() {
  return state.isMemoryLost;
}

// -----------------------------------------
// 読み込みと保存
// -----------------------------------------

// 前の版は、記憶を localStorage に平文で、全社員共通の1つとして保存していた。
// 誰の記憶か分からないため、引き継がずに消す（PC ごとの「はじめに」済みの印も同じ）。
// 前の設定の画面で保存していたモデル名とキャラ設定（返事の指示）も、もう読まないので消す
const LEGACY_LOCAL_KEYS = [
  "tumugi_user_memory", "tumugi_setup_done", "tumugi_notice_done",
  "tumugi_model", "tumugi_prompt_presets", "tumugi_active_preset",
];

// 保存してある記憶を読み込む（起動のときに1回だけ呼ぶ）。読めなかったときは、空の記憶のまま
export async function loadMemoryFromStore() {
  LEGACY_LOCAL_KEYS.forEach(key => localStorage.removeItem(key));
  try {
    const result = await window.electronAPI.memoryGet();
    // 値の形だけそろえる（配列は「、」でつなぎ、数字は文字に、オブジェクトなどは捨てる）。数と長さは切らない（js/chat/memory-rules.js）
    userMemory = MemoryRules.cleanLoaded(result?.memory);
    memoryRevision += 1;
    state.hasSavedMemory = !!result?.exists;
    state.isMemoryLost = !!result?.lost;
  } catch (err) {
    console.warn("[Memory] 読み込み失敗:", err.message);
  }
}

// 今の記憶の写しを返す（写しを書きかえても、ここの記憶は変わらない）
export function loadMemory() {
  return { ...userMemory };
}

// 記憶を置きかえて、保存する。保存は待たない（失敗したときは、console に出すだけ）
export function saveMemory(memory) {
  userMemory = { ...memory };
  memoryRevision += 1;
  state.hasSavedMemory = true;
  window.electronAPI.memorySet(userMemory).catch(err => console.warn("[Memory] 保存失敗:", err.message));
}

// 記憶を全部忘れる（記憶の窓の「全部忘れる」。保存した記憶を消すのは、呼ぶ側）
export function forgetAll() {
  userMemory = {};
  memoryRevision += 1;
  state.hasSavedMemory = false;
}

// 記憶を、システムプロンプトに入れる文にする（値が空の項目は飛ばす）。入れるものがないときは ""
export function memoryToText(memory) {
  if (!memory || Object.keys(memory).length === 0) return "";
  const lines = Object.entries(memory)
    .filter(([, value]) => value)
    .map(([key, value]) => `・${key}：${value}`);
  if (lines.length === 0) return "";
  return `\n【このユーザーについて知っていること】\n${lines.join("\n")}`;
}

// -----------------------------------------
// 会話からの抽出
// -----------------------------------------

// まだ記憶の抽出にかけていない往復（[ユーザーの発言, つむぎの返事]）。
// Prompt.MEMORY_EXTRACT_EVERY 個たまったら、まとめて抽出する（理由は js/chat/prompt.js）。
// 危機の回は入れない。たまりきる前にアプリを閉じると、その分は記憶されない。
const pendingMemoryExchanges = [];

// 1往復をためる。たまったら、裏で記憶の抽出を始める（待たない）
export function queueMemoryExtraction(userText, assistantText) {
  pendingMemoryExchanges.push([userText, assistantText]);
  if (pendingMemoryExchanges.length < Prompt.MEMORY_EXTRACT_EVERY) return;
  const exchanges = pendingMemoryExchanges.splice(0);
  extractAndSaveMemory(exchanges).catch(() => {});
}

// 往復から、本人について分かったことを Ollama に取り出させ、記憶に足して保存する。
// 「回数を覚える → Ollama を待つ → 回数を比べる → 保存する」の順が大事なので、1つの関数にまとめてある
async function extractAndSaveMemory(exchanges) {
  const currentMemory = loadMemory();
  // 保存の前に、Ollama を待つあいだに記憶が変わっていないかを確かめるため、今の回数を覚えておく
  const startRevision = memoryRevision;
  const prompt = Prompt.buildMemoryPrompt(exchanges, currentMemory);

  try {
    const startedAt = performance.now();
    const res = await window.electronAPI.netOllama({
      path: "/api/chat",
      method: "POST",
      body: {
        model: Ollama.DEFAULT_MODEL,
        messages: [{ role: "user", content: prompt }],
        stream: false,
        think: false, // 理由は js/shared/ollama.js の先頭のコメント
        options: { temperature: 0.1, num_ctx: Ollama.NUM_CTX, num_predict: 200 },
      },
    });
    const wallMs = Math.round(performance.now() - startedAt);
    if (!res.ok) return;
    Ollama.logTimings("記憶の抽出", res.data, wallMs);

    const { newMemory, applied } = mergeExtractionReply(currentMemory, res.data.message?.content ?? "");
    if (Object.keys(applied).length === 0) return;

    // Ollama を待つあいだに記憶が変わっていたら（記憶の窓で直した・削除した・全部忘れたなど）、入れない。
    // 始める前の写しに足した記憶を保存すると、本人が直した分が元に戻るため。
    // この回の分は、次の抽出にも回さない（本人が消した中身を、AI がまた拾うことがあるため）
    if (memoryRevision !== startRevision) {
      console.log("[Memory] 抽出のあいだに記憶が変わったため、今回の分は入れませんでした");
      return;
    }
    saveMemory(newMemory);
    // 入れた分は、次の返事の発言の後ろにも付ける（返事のシステムプロンプトは、会話の途中では変えない）
    pendingFacts = { ...pendingFacts, ...applied };
    console.log(`[Memory] ${Object.keys(applied).length} 件を更新しました`); // 中身は個人の情報なので出さない
  } catch (err) {
    console.warn("[Memory] 抽出失敗:", err.message);
  }
}

// 抽出の返事を読み、抽出を始める前の記憶（currentMemory）に足した記憶を作る（保存はしない）。
// 戻り値は { newMemory: 足したあとの記憶, applied: 足した項目 }。返事に JSON がないときは、何も足さない。
// JSON として読めないときは、例外を投げる
function mergeExtractionReply(currentMemory, content) {
  const firstBrace = content.indexOf("{");
  const lastBrace  = content.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) return { newMemory: currentMemory, applied: {} };
  const extracted = JSON.parse(content.slice(firstBrace, lastBrace + 1));

  // 項目の数（30）・値の長さ（100文字）・値の形を守って足す。いっぱいのときは、今ある項目の上書きだけ
  // （js/chat/memory-rules.js の mergeExtracted）
  const { memory: newMemory, applied, skipped } = MemoryRules.mergeExtracted(currentMemory, extracted);
  if (skipped > 0) console.log(`[Memory] ${skipped} 件は、使えない形か、記憶がいっぱいのため入れませんでした`);
  return { newMemory, applied };
}

// -----------------------------------------
// 次の返事に付ける、新しく分かったこと
// -----------------------------------------

// 新しく分かったことを取り出す（取り出すと空になる）
export function takePendingFacts() {
  const taken = pendingFacts;
  pendingFacts = {};
  return taken;
}

// 取り出した分を戻す。取り出したあとに増えた分があれば、そちらを優先する
export function restorePendingFacts(taken) {
  pendingFacts = { ...taken, ...pendingFacts };
}

export function clearPendingFacts() {
  pendingFacts = {};
}
