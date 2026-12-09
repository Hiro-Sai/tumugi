// =========================================
// js/chat/judge.js
// 安全の判定：返事を作る前に、発言が危機か・ハラスメントかだけを Ollama に決めさせる（判定だけの呼び出し）。
//   - 指示とスキーマは js/shared/safety.js にある。判定の理由（reason）は、発言の中身を含むので保存も表示もしない
//   - 直近の3件の会話（判定用の履歴）も渡す。流れでしか分からない危機（「猫の引き取り先を決めた」など）を拾うため。
//     会話の全体を渡すと、長い会話のあとで見逃しが増えた（js/chat/conversation.js）。
//     前の回のあとに送った判定の整え（js/chat/prefill.js）の後ろに、今回の発言を足すだけなので、Ollama のキャッシュが効く
//     （Ollama につながらなかった回のあとは整えを送らないので、次の1回だけ効かずに遅くなる）
//   - 考えるモードは使わない（2026-10-13 の測定で、精度は上がらず、1回に20秒以上かかった）
//   - temperature 0：同じ発言には同じ判定を返すようにする
//   - 戻り値の ok は、呼び出しが成功したか。返事に進む回で失敗したときは、危機・ハラスメントが分からないので感情ログを送らない。
//     readable は、答えから crisis が読めたか（js/shared/safety.js の parseClassification）
//   - 決めた長さ（Ollama.TIMEOUTS.judgeMs）のうちに答えないときは、timedOut を真にする。呼んだ側（js/chat/turn.js の
//     handleUserInput）は、返事を頼まずに知らせを出す（同じ Ollama に頼んでも、待たされる見込みが高いため）
//   - キーワードに当たった回も、感情ログに送るかを決めるために呼ぶ（js/shared/safety.js の keywordTurnRecord。
//     失敗した回と読めない回は、危機として送る）
// =========================================
import * as Conversation from "./conversation.js";
import * as CurrentConversation from "./current-conversation.js";
import * as Ollama from "../shared/ollama.js";
import * as Safety from "../shared/safety.js";

// 発言（userText）を判定し、{ ok, crisis, harassment, readable, timedOut } を返す（例外は投げない）。
// 失敗したときは、危機なし・ハラスメントなしとして返す（返事に進む。キーワードの安全網は別にあり、
// Ollama につながらないときは、返事の呼び出しでエラーを出す）
export async function classifySafety(userText) {
  const failed = { ok: false, crisis: false, harassment: "none" };
  try {
    const startedAt = performance.now();
    const res = await window.electronAPI.netOllama({
      path: "/api/chat",
      method: "POST",
      timeoutMs: Ollama.TIMEOUTS.judgeMs, // 待つ長さ（js/shared/ollama.js）
      body: {
        model: Ollama.DEFAULT_MODEL,
        messages: Conversation.judgeMessages(CurrentConversation.ensureConversation(), userText),
        stream: false,
        think: false, // 理由は js/shared/ollama.js の先頭のコメント
        format: Safety.CLASSIFY_SCHEMA,
        options: {
          temperature: 0,
          num_ctx: Ollama.NUM_CTX, // 理由は js/shared/ollama.js の先頭のコメント
          num_predict: 200,
        },
      },
    });
    const wallMs = Math.round(performance.now() - startedAt);
    if (!res.ok) {
      console.warn("[Safety] 判定の呼び出しに失敗:", res.reason);
      return { ...failed, timedOut: res.reason === "timeout" };
    }
    Ollama.logTimings("判定", res.data, wallMs);
    return { ok: true, ...Safety.parseClassification(res.data?.message?.content ?? "") };
  } catch (err) {
    console.warn("[Safety] 判定の呼び出しに失敗:", err);
    return failed;
  }
}
