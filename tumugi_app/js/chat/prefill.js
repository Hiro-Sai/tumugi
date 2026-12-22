// =========================================
// js/chat/prefill.js
// 先読みと整え：会話の履歴だけを、裏で Ollama に読ませておく。
//   - 履歴だけを読ませて、1語だけ書かせる（js/shared/ollama.js の buildPrefillRequest）。最後が assistant の入力は、終わりが
//     次の入力の分かれ目とちょうど重なるので、次の判定や返事は、読ませた入力の終わりの少し手前（区切りの印）から続きを読める
//     （docs/superpowers/specs/2026-10-27-cpu-only-speed-design.md の3章「Ollama の動き」）
//   - 返事を出し終えてから送り、終わるのを待たない。止めることもしない
//     （止めても早くならず、キャッシュも壊れる。順番は Ollama の順番待ちに任せる）
//   - 失敗しても会話は続けられるので、console.warn だけにして、例外は外に投げない
// =========================================
import * as Ollama from "../shared/ollama.js";

// 履歴（messages）を、続きを書かせる形で読ませる。label はログに出す名前（"整え" など）。
// messages の最後は assistant の発言か system（チャットの画面を読み込み直した直後で履歴が空のときは、system だけ）
export async function sendPrefill(messages, label) {
  try {
    const startedAt = performance.now();
    const res = await window.electronAPI.netOllama({
      path: "/api/chat",
      method: "POST",
      body: Ollama.buildPrefillRequest(Ollama.DEFAULT_MODEL, messages),
    });
    const wallMs = Math.round(performance.now() - startedAt);
    if (!res.ok) {
      console.warn(`[Prefill] ${label}に失敗:`, res.reason);
      return;
    }
    Ollama.logTimings(label, res.data, wallMs);
  } catch (err) {
    console.warn(`[Prefill] ${label}に失敗:`, err?.message ?? err);
  }
}
