// =========================================
// main/login-ipc.js
// ログインしたとき・ログアウトしたときの IPC（auth:*）と、ログインしたばかりかの印（greeting:consume）。
// =========================================
const { clearConsentForExhibit } = require("./exhibit-mode");
const { handleIpc, onIpc } = require("./ipc-register");
const { closeMemorySession } = require("./memory-ipc");
const { clearSessionValues } = require("./store-ipc");
const { closeAdminWindow, showChatPage, showLoginPage } = require("./windows");

// ログインしたばかりかの印。チャットの画面が、ログインのときのあいさつを出すときに、1回だけ使う
// （チャットの画面が読み込み直されても、あいさつをくり返さないため）
let isGreetingPending = false;

function enterChat() {
  isGreetingPending = true;
  showChatPage();
}

// ログアウトのあとを片付けて、ログインの画面に戻す。ダッシュボードの中でログインの期限が切れたとき（401）も、ここを通る
function logout() {
  // 画面側（js/shared/auth.js の clearAuth）でも消しているが、念のため、ここでも消す
  clearSessionValues();
  closeMemorySession();
  isGreetingPending = false;
  clearConsentForExhibit();
  closeAdminWindow();
  showLoginPage();
}

// 印を返して、消す
function consumeGreeting() {
  const shouldGreet = isGreetingPending;
  isGreetingPending = false;
  return shouldGreet;
}

function registerLoginIpc() {
  onIpc("auth:login-success", () => enterChat());
  onIpc("auth:logout", () => logout());
  handleIpc("greeting:consume", () => consumeGreeting());
}

module.exports = { registerLoginIpc };
