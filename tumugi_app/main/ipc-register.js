// =========================================
// main/ipc-register.js
// IPC の受け口の登録。送り主が、アプリの中の画面（アプリのフォルダの HTML の、いちばん外の枠）のときだけ受け付ける。
//   - 確かめ方は、main/ipc-guard.js の isTrustedSender
//   - IPC を足すときは、ipcMain.handle・ipcMain.on を直接呼ばずに、この handleIpc・onIpc で登録する
//     （test/ipc-guard.test.js が確かめる）。登録は、それぞれのファイルの register…Ipc に書き、main.js が呼ぶ。
//     画面から呼ぶ名前は、preload.js に足す
// =========================================
const { ipcMain } = require("electron");

const { APP_DIR } = require("./app-dir");
const { isTrustedSender } = require("./ipc-guard");

// 答えを返す受け口（画面側は ipcRenderer.invoke）。listener の戻り値が、画面側への答えになる。
// 断るときは例外にする（画面側の invoke は失敗し、Electron がこちらのログにも出す）
function handleIpc(channel, listener) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSender(event, APP_DIR)) {
      throw new Error(`[ipc] アプリの画面ではない送り主からの IPC を断りました: ${channel}`);
    }
    return listener(event, ...args);
  });
}

// 答えを返さない受け口（画面側は ipcRenderer.send）。断るときは何もせず、ログにチャンネル名だけを出す
function onIpc(channel, listener) {
  ipcMain.on(channel, (event, ...args) => {
    if (!isTrustedSender(event, APP_DIR)) {
      console.warn(`[ipc] アプリの画面ではない送り主からの IPC を断りました: ${channel}`);
      return;
    }
    listener(event, ...args);
  });
}

module.exports = { handleIpc, onIpc };
