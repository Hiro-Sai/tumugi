// =========================================
// main/screen-guard.js
// 画面にかける守り：ウィンドウの設定、移動先の制限、通信と権限の制限。
//   - 移ってよい先と、通してよい通信は、main/net-policy.js が決める
//   - ログには URL 全体ではなく、スキームとホストだけを出す（クエリに会話の内容などが入ることがあるため）
// =========================================
const path = require("path");
const { session } = require("electron");

const { APP_DIR } = require("./app-dir");
const { isAllowedNavigation, isLocalRequestUrl } = require("./net-policy");

// チャットとダッシュボードの、どちらのウィンドウにも付ける webPreferences
const WEB_PREFERENCES = Object.freeze({
  webSecurity: true,
  allowRunningInsecureContent: false,
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  // 環境によっては辞書をネットから取りに行くため切る
  spellcheck: false,
  preload: path.join(APP_DIR, "preload.js"),
});

// アプリの外へ出さない守りを、ウィンドウにかける
function hardenWindow(browserWindow) {
  // 新しいウィンドウは開かせない（外部の URL を、既定のブラウザで開くこともしない）
  browserWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  // アプリのフォルダの中の HTML 以外へは、画面を移動させない
  browserWindow.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedNavigation(url, APP_DIR)) {
      event.preventDefault();
      console.warn(`[net] アプリの外への画面移動を止めました: ${describeUrl(url)}`);
    }
  });
}

// 画面側（HTML）の通信と権限を制限する。
// 通すのは、ローカルファイル（file:・blob:・data:）と開発者ツール（devtools:）だけで、ほかはすべて取り消す（HTML の CSP と二重の守り）。
// main/relay-ipc.js の中継は、main プロセスから Node の fetch で送るので、ここの影響を受けない
function restrictRendererSession() {
  const { defaultSession } = session;

  defaultSession.webRequest.onBeforeRequest((details, callback) => {
    if (isLocalRequestUrl(details.url)) {
      callback({});
      return;
    }
    console.warn(`[net] 外部への通信を止めました: ${describeUrl(details.url)}`);
    callback({ cancel: true });
  });

  // カメラ・マイク・通知などの権限は使わないので、すべて断る
  defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  defaultSession.setPermissionCheckHandler(() => false);

  // スペルチェックは使わない（有効のままだと、辞書をネットから取りに行くことがあるため）
  defaultSession.setSpellCheckerEnabled(false);
}

function describeUrl(url) {
  try {
    const { protocol, host } = new URL(url);
    return host ? `${protocol}//${host}` : protocol;
  } catch {
    return "（解釈できない URL）";
  }
}

module.exports = { WEB_PREFERENCES, hardenWindow, restrictRendererSession };
