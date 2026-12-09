// =========================================
// js/chat/reply-display.js
// つむぎの発言（返事・あいさつ・相談先の案内）を、パートごとに吹き出しで出して、声で読む。
//   - パートは line・share・question の最大3つ。空のパートは飛ばす
//   - 1つのパートを再生しているあいだに、次のパートの声を作っておく（パートのあいだの無音を短くするため）
//   - 声の作成が時間切れになったら、この発言の残りのパートは声を作らず、文字だけ出す
//     （VOICEVOX が止まっているときに、パートごとに待たせないため。次の発言では、また声を試す）
// =========================================
import * as Messages from "./messages.js";
import * as Voice from "./voice.js";

// パートを読み終えてから、次のパートを出すまでの短い間
const PART_GAP_MS = 150;

// パートを順に出して読み、最後のパートを読み終えたら終わる。
// lineBubble：返事を受け取りながら少しずつ line を出した吹き出し（js/chat/reply.js の askOllama が返す）。
// あれば、最初のパートは吹き出しを足さず、これを確かめたあとの line に書き換える（途中の文字と違っていても、確かめたあとが正しい）
export async function showAndSpeakReply(line, share, question, lineBubble = null) {
  const parts = [line, share, question].filter(Boolean);
  if (parts.length === 0) return;

  let hasVoiceTimedOut = false;
  let nextSynthesis = Voice.synthesizeVoiceSafe(parts[0]);

  for (let i = 0; i < parts.length; i++) {
    const hasNextPart = i + 1 < parts.length;
    if (i === 0 && lineBubble) {
      lineBubble.textContent = parts[0];
      Messages.scrollToBottom();
    } else {
      Messages.addMessage(parts[i], "ai");
    }

    // 作った声。失敗したときは Error、声を作らないパート（時間切れのあと）は null
    const voice = await nextSynthesis;
    if (voice instanceof Error && voice.message === "timeout") hasVoiceTimedOut = true;

    // このパートを再生しているあいだに、次のパートの声を作り始める
    if (hasNextPart) {
      nextSynthesis = hasVoiceTimedOut ? null : Voice.synthesizeVoiceSafe(parts[i + 1]);
    }

    if (voice instanceof Error) {
      if (Voice.VOICE_NOTICE_REASONS.includes(voice.message)) Voice.showVoicevoxWarning();
    } else if (voice) {
      await Voice.playVoice(voice);
    }

    if (hasNextPart) {
      await new Promise(resolve => setTimeout(resolve, PART_GAP_MS));
    }
  }
}
