// =========================================
// js/chat/connections.js
// 起動のときの確かめ：Ollama・使うモデル・VOICEVOX を確かめて、足りないものを会話の欄に知らせる。
//   - 入力は止めない（Ollama を起動したり、モデルを入れたりすれば、アプリを開き直さなくても次の発言から話せるため）
//   - VOICEVOX は待たない。アプリ（main/voicevox-engine.js）が音声エンジンを起動している途中なら、先に会話を始め、
//     準備ができたら声を使い始める。起動できなかったときは、分かった時点で知らせる（js/chat/voice.js の onVoicevoxSettled）
// =========================================
import * as Messages from "./messages.js";
import * as Ollama from "../shared/ollama.js";
import * as Voice from "./voice.js";

// 起動のときの確かめ（/version）を待つ長さ（checkConnections）
const VOICEVOX_CHECK_TIMEOUT_MS = 5000;

// 使うモデルが Ollama に入っていないときの知らせ。起動のときの確かめと、話しかけて 404 が返ったときの2か所で出す。
// 勧めるのは pull（run だと、入れたあとに端末で会話が始まるため）
export function showModelMissingMessage() {
  const model = Ollama.DEFAULT_MODEL;
  Messages.addMessage(
    `⚠️ AIのモデル（${model}）が入っていないみたい…\n` +
    `「ollama pull ${model}」を実行してから話しかけてね`,
    "ai"
  );
}

// 起動のときに、Ollama・使うモデル・VOICEVOX を確かめ、足りないものを知らせる。
// 待つ長さは、Ollama が10秒（Ollama.TIMEOUTS.checkMs）、VOICEVOX が5秒（VOICEVOX_CHECK_TIMEOUT_MS）。どちらも、動いていればすぐ答える
export async function checkConnections() {
  const ollamaRes = await window.electronAPI.netOllama({
    path: "/api/tags",
    method: "GET",
    timeoutMs: Ollama.TIMEOUTS.checkMs,
  });
  showOllamaProblems(ollamaRes);

  // VOICEVOX の音声エンジンはアプリ（main/voicevox-engine.js）が起動する。答えないときは、起動の途中かもしれないので、待たずに先へ進む
  const voicevoxRes = await window.electronAPI.netVoicevox({
    path: "/version",
    method: "GET",
    timeoutMs: VOICEVOX_CHECK_TIMEOUT_MS,
  });
  if (voicevoxRes.ok) {
    Voice.setVoiceState("ready");
    return;
  }
  Voice.setVoiceState("starting");
  // waitVoicevox は、アプリが起動した音声エンジンの準備が終わったときに答える（もう終わっていればすぐ。
  // アプリが起動していないとき＝入っていないときなどは、すぐ false）
  window.electronAPI.waitVoicevox()
    .catch(() => false)
    .then((isReady) => Voice.onVoicevoxSettled(isReady === true));
}

// Ollama の確かめ（/api/tags の答え）で分かった、足りないものを知らせる。足りていれば何もしない
function showOllamaProblems(ollamaRes) {
  const currentModel = Ollama.DEFAULT_MODEL;
  if (!ollamaRes.ok && ollamaRes.reason === "timeout") {
    // 動いてはいるが、答えない（固まっているなど）
    Messages.addMessage(
      "⚠️ Ollamaから返事がないみたい…\n" +
      "Ollamaを起動し直してから、もう一度試してね",
      "ai"
    );
  } else if (!ollamaRes.ok) {
    Messages.addMessage(
      "⚠️ Ollamaが起動していないみたい…\n" +
      `「ollama run ${currentModel}」を実行してからもう一度試してね`,
      "ai"
    );
  } else if (!Ollama.hasModel(ollamaRes.data, currentModel)) {
    // Ollama が動いていれば、使うモデルが入っているかも、同じ一覧で確かめる（名前の比べ方は js/shared/ollama.js の hasModel）
    showModelMissingMessage();
  }
}
