// =========================================
// main.js
// アプリの入り口（Electron の main プロセス）。IPC の登録と、アプリを1つだけ開くことと、起動の順番を書く。
// それぞれの中身は、main/ のファイルにある。
// =========================================
const { app, BrowserWindow } = require("electron");

const { clearConsentForExhibit, registerExhibitIpc } = require("./main/exhibit-mode");
const { clearLeftoverAuth } = require("./main/leftover-auth");
const { registerLoginIpc } = require("./main/login-ipc");
const { registerMemoryIpc } = require("./main/memory-ipc");
const { registerRelayIpc } = require("./main/relay-ipc");
const { restrictRendererSession } = require("./main/screen-guard");
const { registerStoreIpc } = require("./main/store-ipc");
const { startVoicevoxIfNeeded, stopVoicevox, registerVoicevoxIpc } = require("./main/voicevox-engine");
const { createMainWindow, focusMainWindow, registerWindowIpc } = require("./main/windows");

registerWindowIpc();
registerStoreIpc();
registerMemoryIpc();
registerExhibitIpc();
registerLoginIpc();
registerVoicevoxIpc();
registerRelayIpc();

app.on("will-quit", stopVoicevox);

// -----------------------------------------
// アプリは1つだけ開く
// 2つ開くと、保存のファイル（electron-store）・VOICEVOX の起動・Ollama を取り合い、
// 展示モードでは、2つ目の起動で、1つ目の来場者の同意が消えてしまうため。
// もう1つ開こうとすると、2つ目は startApp を呼ばずに終わる（2つ目に付けた起動オプション（--exhibit・--cpu-only）は使わない）。
// 先に開いているほうは、チャットのウィンドウを前に出す（main/windows.js の focusMainWindow）。
// -----------------------------------------
const isFirstInstance = app.requestSingleInstanceLock();

if (!isFirstInstance) {
  app.quit();
} else {
  // 2つ目が開こうとしたときに届く（アプリの準備ができたあとに届くと、Electron が決めている）
  app.on("second-instance", focusMainWindow);
  app.whenReady().then(startApp);
}

// -----------------------------------------
// 起動と終わり
// -----------------------------------------

// mac では、ウィンドウを全部閉じても、アプリは終わらない
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// 起動の順番。通信と権限の制限は、ウィンドウを作る前にかける
function startApp() {
  restrictRendererSession();
  clearConsentForExhibit(); // 前回の展示で、最後の来場者がログアウトせずに閉じたときに備える
  // 次の2つは終わるのを待たない（サーバーの返事や音声エンジンを待って、ウィンドウを開くのが遅れないように）
  clearLeftoverAuth().catch((err) => console.warn("[Auth] 前の版が残したログインの情報を片付けられませんでした:", err.message));
  startVoicevoxIfNeeded().catch((err) => console.warn("[VOICEVOX] 起動の確認に失敗しました:", err.message));
  createMainWindow();

  // mac で、Dock のアイコンを押したとき。ウィンドウを全部閉じていれば、開き直す
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
}
