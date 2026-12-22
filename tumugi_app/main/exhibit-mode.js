// =========================================
// main/exhibit-mode.js
// 展示モード（リポジトリのルートの start-demo.bat が、--exhibit を付けて起動する）。
// 来場者が同じデモアカウントを使い回すので、前の人の話や同意が、次の人に引き継がれないようにする。
//   - 記憶は、ディスクに保存せず、メモリにだけ置く。ログアウトと、アプリの終了で消える（main/memory-ipc.js）
//   - 感情ログを送ることへの同意は、起動のときと、ログアウトのたびに消す（来場者ごとに、同意の窓が出る）
//   - Ollama のモデルを、長めに読み込んだままにする。来場者の間があいても、最初の返事が遅くならないように（main/relay-ipc.js）
// ふだんの起動（npm start）では、どれも行わない。
// =========================================
const { store, runInStoreQueue } = require("./encrypted-store");
const { handleIpc } = require("./ipc-register");

const IS_EXHIBIT_MODE = process.argv.includes("--exhibit");
// モデルを読み込んだままにする長さ（Ollama の keep_alive に渡す形。60分）
const EXHIBIT_KEEP_ALIVE = "60m";
// 感情ログを送ることへの同意を保存したキー。js/chat/emotion-log.js の CONSENT_MAP_KEY と同じ文字にすること
const CONSENT_MAP_KEY = "emotion_consent_map";

// 展示モードなら、感情ログを送ることへの同意を消す（ふだんの起動では、何もしない）
function clearConsentForExhibit() {
  if (!IS_EXHIBIT_MODE) return;
  // 順番待ちに入れる。すぐに消すと、まだ終わっていない同意の保存が、消したあとに書き込まれて、次の来場者に残ることがあるため
  runInStoreQueue(() => store.delete(CONSENT_MAP_KEY))
    .catch((err) => console.warn("[Store] 展示モードの同意を消せませんでした:", err.message));
}

function registerExhibitIpc() {
  // 画面側は、展示モードで出さないもの（パスワードの変更など）を隠すのに使う
  handleIpc("app:isExhibit", () => IS_EXHIBIT_MODE);
}

module.exports = { IS_EXHIBIT_MODE, EXHIBIT_KEEP_ALIVE, clearConsentForExhibit, registerExhibitIpc };
