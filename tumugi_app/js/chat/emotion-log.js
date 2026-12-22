// =========================================
// js/chat/emotion-log.js
// 感情ログ：送ることへの本人の同意と、サーバー（save_emotion.php）への送信。
//   - 同意していない社員の分は、危機やハラスメントのときも一切送らない（安全のためを理由にした、同意なしの送信は設けない）。
//     危機のときの相談先の案内は、送るかどうかとは関係なく、いつも出す（js/chat/crisis-support.js）
//   - console には、送る値（感情・危機か・ハラスメントの種類）も、サーバーの返事（スコア）も出さない
//     （社員の気持ちなので。開発者ツールを開いた人に見えないように。test/console-log.test.js が確かめる）
// =========================================
import * as Auth from "../shared/auth.js";
import * as Messages from "./messages.js";
import * as Safety from "../shared/safety.js";
import * as SessionExpiry from "./session-expiry.js";

// -----------------------------------------
// 同意
// 社員の id ごとに持つ（1台の PC に、何人もの社員がログインすることがあるため）。
// 値は { "3": true, "5": false } のような { 社員の id（文字）: 同意したか } の形。
// この値はサーバーの認可には使わず、この PC から送るかどうかを決めるのにだけ使う
// -----------------------------------------

const CONSENT_MAP_KEY = "emotion_consent_map";

async function getConsentMap() {
  try {
    const stored = await window.electronAPI.storeGet(CONSENT_MAP_KEY);
    return (stored && typeof stored === "object") ? stored : {};
  } catch {
    return {};
  }
}

// ログインしている社員の ID を、同意の表のキー（文字）にして返す。ログインしていないときは null
async function getCurrentEmployeeIdKey() {
  const employeeId = await window.electronAPI.storeGet(Auth.AUTH_EMPLOYEE_KEY);
  if (employeeId === undefined || employeeId === null) return null;
  return String(employeeId);
}

// この社員が、同意する・しないを決めたか（ログインしていないときは false）
export async function hasConsentDecision() {
  const employeeId = await getCurrentEmployeeIdKey();
  if (employeeId === null) return false;
  const consentMap = await getConsentMap();
  return Object.prototype.hasOwnProperty.call(consentMap, employeeId);
}

// この社員が、送ることに同意しているか（決めていないときと、ログインしていないときは false）
export async function isEmotionLoggingConsented() {
  const employeeId = await getCurrentEmployeeIdKey();
  if (employeeId === null) return false;
  const consentMap = await getConsentMap();
  return consentMap[employeeId] === true;
}

// この社員の同意を保存する（ログインしていないときは何もしない）
export async function setConsentForCurrentEmployee(isConsented) {
  const employeeId = await getCurrentEmployeeIdKey();
  if (employeeId === null) return;
  const consentMap = await getConsentMap();
  consentMap[employeeId] = !!isConsented;
  await window.electronAPI.storeSet(CONSENT_MAP_KEY, consentMap);
}

// -----------------------------------------
// 送信
// ログインの期限が切れている（トークンがない）ときと、サーバーが 401 を返したときは、送らずに
// js/chat/session-expiry.js の markSessionExpired を呼ぶ。ここではログアウトしない（返事や危機の案内の途中で、画面を切り替えないため）。
// 期限は、同意より先に見る（同意していない社員でも、期限が切れたら知らせる）
// -----------------------------------------

// 感情ログを1件送る。同意していないときと、期限が切れているときは送らない。
// 送れなかったときは、会話の欄に知らせを出す
export async function sendEmotionLog(emotion, isCrisis, harassmentType) {
  const token = await Auth.getStoredToken();
  if (!token) {
    SessionExpiry.markSessionExpired();
    return;
  }

  const isConsented = await isEmotionLoggingConsented();
  if (!isConsented) {
    console.log("[EmotionLog] 同意していないため送信をスキップ");
    return;
  }

  const res = await window.electronAPI.netServer({
    path: "/save_emotion.php",
    method: "POST",
    body: {
      emotion,
      is_crisis: !!isCrisis,
      harassment_type: harassmentType || "none",
    },
    token,
  });

  if (!res.ok) {
    if (res.status === 401) {
      SessionExpiry.markSessionExpired();
      return;
    }
    console.warn("[EmotionLog] 送信失敗:", res.reason, res.status);
    Messages.addMessage("⚠️ ログ送信失敗", "ai");
    return;
  }

  console.log("[EmotionLog] 記録完了");
}

// キーワードに当たった回の感情ログ。判定の答え（judging は js/chat/judge.js の classifySafety の Promise）を待って、
// 送るかを決める（誤検知や冗談を、危機として記録しないため。js/shared/safety.js の keywordTurnRecord）。
// 呼ぶ側は待たない（入力を戻すのを遅らせないため）
export function recordKeywordTurn(judging) {
  judging
    .then((safety) => {
      const record = Safety.keywordTurnRecord(safety);
      if (!record.send) {
        // 発言の中身と判定の理由は出さない
        console.log("[EmotionLog] キーワードに当たったが、判定が危機でもハラスメントでもないため送らない");
        return;
      }
      return sendEmotionLog("sad", true, record.harassment);
    })
    .catch(() => {});
}
