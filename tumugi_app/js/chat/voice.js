// =========================================
// js/chat/voice.js
// つむぎの声（VOICEVOX）：文から声を作って、再生する。声の準備の状態も持つ。
//   - 声を作る所と、再生する所を分けてある。1つ目を再生しているあいだに、次の声を作っておくため（パートのあいだの無音を短くする）
//   - 音声エンジンが動いていなければ、アプリ（main/voicevox-engine.js）が起動する。起動の途中は待たずに会話を始め、返事は文字だけで出す
// =========================================
import * as Face from "./face.js";
import * as LipSync from "./lip-sync.js";
import * as Messages from "./messages.js";
import * as Status from "./status.js";

// 声を作る話者（8 は、春日部つむぎ（ノーマル）の番号）
const SPEAKER_ID = 8;
// 声の作成（audio_query・synthesis）を、1回ごとに待つ長さ。ふつうは数秒で終わる
const VOICEVOX_TIMEOUT_MS = 30000;
// 声を作れなかった理由のうち、「声が出せない」と知らせるもの（つながらない・時間切れ）。ほかの失敗は、知らせずに文字だけにする
export const VOICE_NOTICE_REASONS = Object.freeze(["connection_refused", "timeout"]);

// -----------------------------------------
// 声の準備の状態
// 決めるのは、起動のときの確かめ（js/chat/connections.js）と、音声エンジンの準備が終わったとき（onVoicevoxSettled）
// -----------------------------------------

// "ready"＝使える／"starting"＝アプリが音声エンジンを起動している途中／"unavailable"＝起動できなかった
let voiceState = "ready";
// 声の準備ができる前に、文字だけで出したあいさつ。準備ができたとき、まだ何も送っていなければ声で読む
let pendingGreetingText = null;

export function getVoiceState() {
  return voiceState;
}

// 声の準備ができたときに読むあいさつを決める。null で取り消す（何か送ったあとは、あいさつを読まないため）
export function setPendingGreeting(text) {
  pendingGreetingText = text;
}

// 声の状態を変える。左の欄の「声は準備中です」は、起動の途中のあいだだけ出す
export function setVoiceState(state) {
  voiceState = state;
  const note = document.getElementById("voiceStatusNote");
  if (note) note.hidden = state !== "starting";
}

// アプリが起動した音声エンジンの準備が終わったときに呼ぶ（isReady：true＝答えた／false＝起動できなかった・時間内に答えなかった）
export function onVoicevoxSettled(isReady) {
  if (!isReady) {
    setVoiceState("unavailable");
    pendingGreetingText = null;
    Messages.addMessage(
      "⚠️ VOICEVOXが起動できなかったみたい…声が出せないよ\n" +
      "VOICEVOXがインストールされているか確かめてから、もう一度アプリを開いてね",
      "ai"
    );
    return;
  }
  setVoiceState("ready");
  // あいさつを文字だけで出したあと、まだ何も送っていなければ、声で読む
  const greeting = pendingGreetingText;
  pendingGreetingText = null;
  const isIdle = !Status.isBusy() && !Status.isSpeaking() && !Status.isSessionExpired();
  if (greeting !== null && isIdle) synthesizeAndPlay(greeting);
}

// -----------------------------------------
// 声を作って、再生する
// -----------------------------------------

// 文から声を作り、{ url: 再生用の Blob の URL, timeline: 口パクの表 } を返す（再生はしない）。
// 口パクの表は、audio_query の音ごとの長さから作る（js/chat/lip-sync.js）。
// 失敗したときは例外を投げる。つながらない・時間切れのときは、その理由（VOICE_NOTICE_REASONS）を例外の文にする
async function synthesizeVoice(text) {
  const queryRes = await window.electronAPI.netVoicevox({
    path: `/audio_query?text=${encodeURIComponent(text)}&speaker=${SPEAKER_ID}`,
    method: "POST",
    timeoutMs: VOICEVOX_TIMEOUT_MS,
  });
  if (!queryRes.ok) {
    throw new Error(VOICE_NOTICE_REASONS.includes(queryRes.reason) ? queryRes.reason : "audio_query failed");
  }
  const audioQuery = queryRes.data;

  const voiceRes = await window.electronAPI.netVoicevox({
    path: `/synthesis?speaker=${SPEAKER_ID}`,
    method: "POST",
    body: audioQuery,
    responseType: "arraybuffer",
    timeoutMs: VOICEVOX_TIMEOUT_MS,
  });
  if (!voiceRes.ok) {
    throw new Error(VOICE_NOTICE_REASONS.includes(voiceRes.reason) ? voiceRes.reason : "synthesis failed");
  }

  const audioBlob = new Blob([voiceRes.data], { type: "audio/wav" });
  return { url: URL.createObjectURL(audioBlob), timeline: LipSync.buildMouthTimeline(audioQuery) };
}

// 文から声を作る。できたら synthesizeVoice と同じ形を、失敗したら Error を返す（例外は投げない。
// 裏で次のパートの声を作っているときに失敗しても、会話を止めないため）。
// 音声エンジンの起動の途中は、頼まずに Error("voice_starting") を返す（まだ答えないため。呼ぶ側は、知らせずに文字だけにする）
export async function synthesizeVoiceSafe(text) {
  if (voiceState === "starting") return new Error("voice_starting");
  try {
    return await synthesizeVoice(text);
  } catch (err) {
    console.warn("[VOICEVOX] 合成失敗:", err.message);
    return err;
  }
}

// 「声が出せない」の知らせを、会話の欄に1つだけ出す（ほかの発言と同じ形で、名前と時刻を付ける）。
// 起動のときに「起動できなかった」と知らせたあとは、重ねて出さない（onVoicevoxSettled）
export function showVoicevoxWarning() {
  if (voiceState === "unavailable") return;
  const existingWarning = document.querySelector(".voicevox-warn");
  if (!existingWarning) {
    Messages.addMessage("⚠️ 声が出せないみたい…VOICEVOXが起動しているか確認してね", "ai", "voicevox-warn");
  }
}

// 作った声（synthesizeVoice の戻り値）を、最後まで再生する。再生に失敗しても、例外は投げない。
// 再生している時刻で口パクの表を引き、口を開け閉めする（口パク用の絵がない表情では、見た目は変わらない）
export async function playVoice(voice) {
  Status.setSpeaking(true);
  Status.updateStatus();

  try {
    const audio = new Audio(voice.url);

    function moveMouth() {
      if (!Status.isSpeaking()) return;
      const isOpen = LipSync.isMouthOpenAt(voice.timeline, audio.currentTime);
      if (isOpen !== Face.isMouthOpen()) {
        Face.setMouthOpen(isOpen);
        Face.updateFace();
      }
      requestAnimationFrame(moveMouth);
    }

    await new Promise((resolve, reject) => {
      audio.onplay  = () => requestAnimationFrame(moveMouth);
      audio.onended = () => resolve();
      audio.onerror = (e) => reject(new Error(`audio error: ${e}`));
      audio.play().catch(reject);
    });
  } catch (err) {
    console.error("[VOICEVOX]", err);
  } finally {
    // 最後まで再生したときも、再生に失敗したときも、作った声のメモリを放す
    URL.revokeObjectURL(voice.url);
    Status.setSpeaking(false);
    Face.setMouthOpen(false);
    Face.updateFace();
    Status.updateStatus();
  }
}

// 声を作って、そのまま再生する（準備ができたあとに、文字だけで出したあいさつを読むときに使う）
async function synthesizeAndPlay(text) {
  const result = await synthesizeVoiceSafe(text);
  if (result instanceof Error) {
    if (VOICE_NOTICE_REASONS.includes(result.message)) showVoicevoxWarning();
    return;
  }
  await playVoice(result);
}
