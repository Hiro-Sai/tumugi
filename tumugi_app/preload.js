// =========================================
// preload.js
// 画面の JS が main 側に頼むときに使う window.electronAPI を作る。画面からは、ここに並べたものしか使えない。
//   - sandbox で動くので、electron の部品のほかは require できない（main/ のファイルも読めない）
//   - ipcRenderer.invoke は、main 側の答えを Promise で返す。ipcRenderer.send は、送るだけで、答えを待たない
//   - 受ける側は、main/ のそれぞれのファイルの register…Ipc が、IPC の名前と関数を結んでいる
// =========================================
const { contextBridge, ipcRenderer } = require("electron");

// main/relay-ipc.js が、返事のかけらを送ってくるチャンネル名。main/ollama-relay.js の STREAM_PIECE_CHANNEL と同じ文字にすること
// （require できないので、2か所に書いている。同じかは、test/ollama-relay.test.js が確かめる）
const STREAM_PIECE_CHANNEL = "net:ollamaStreamPiece";

// Ollama の返事を少しずつ受け取る。
// 呼び出しごとに requestId を作り、同じ requestId のかけらだけを onPiece に渡す（ほかの呼び出しのかけらは無視）。
// 終わったら（失敗したときも）、かけらを待つのをやめる。
function netOllamaStream(options, onPiece) {
  const requestId = Date.now().toString(36) + Math.random().toString(36).slice(2);
  const onPieceMessage = (event, id, piece) => {
    if (id === requestId && typeof onPiece === "function") onPiece(piece);
  };
  ipcRenderer.on(STREAM_PIECE_CHANNEL, onPieceMessage);
  return ipcRenderer.invoke("net:ollamaStream", requestId, options).finally(() => {
    ipcRenderer.removeListener(STREAM_PIECE_CHANNEL, onPieceMessage);
  });
}

contextBridge.exposeInMainWorld("electronAPI", {
  // 保存（main/store-ipc.js）。使えるキーは、main 側が決めている
  storeGet: (key) => ipcRenderer.invoke("store:get", key),
  storeSet: (key, value) => ipcRenderer.invoke("store:set", key, value),
  storeDelete: (key) => ipcRenderer.invoke("store:delete", key),

  // つむぎの記憶（main/memory-ipc.js）。社員ごとに、パスワードから作った鍵で暗号化する。鍵は画面側に来ない
  memoryUnlock: (employeeId, password) => ipcRenderer.invoke("memory:unlock", employeeId, password),
  memoryGet: () => ipcRenderer.invoke("memory:get"),
  memorySet: (memory) => ipcRenderer.invoke("memory:set", memory),
  memoryDelete: () => ipcRenderer.invoke("memory:delete"),
  // パスワードを変えたあとに、記憶の鍵を新しいパスワードのものに付け替える（true＝付け替えた）
  memoryRekey: (newPassword) => ipcRenderer.invoke("memory:rekey", newPassword),

  // ログインとログアウト（main/login-ipc.js）
  loginSuccess: () => ipcRenderer.send("auth:login-success"),
  logout: () => ipcRenderer.send("auth:logout"),
  // ログインしたばかりなら true（1回だけ）。ログイン時のあいさつに使う
  consumeGreeting: () => ipcRenderer.invoke("greeting:consume"),

  // 管理者ダッシュボードを、チャットとは別のウィンドウで開く（main/windows.js）
  openAdmin: () => ipcRenderer.send("admin:open"),

  // 展示モードなら true（main/exhibit-mode.js）
  isExhibitMode: () => ipcRenderer.invoke("app:isExhibit"),

  // アプリが VOICEVOX の音声エンジンを起動していれば、準備が終わるまで待つ（true＝答えた）。
  // 起動していなければ、すぐ false（main/voicevox-engine.js）
  waitVoicevox: () => ipcRenderer.invoke("voicevox:wait"),

  // 通信の中継（main/relay-ipc.js）。画面からは直接つなげないので、Ollama・VOICEVOX・API サーバーへは、ここを通す。
  // つないでよい先は main 側が決めている。結果の形は、main/safe-fetch.js の safeFetch と同じ
  netOllama: (options) => ipcRenderer.invoke("net:ollamaRequest", options),
  // 少しずつ受け取る版。返事のかけらが届くたびに onPiece(かけら) を呼び、全部届いたら netOllama と同じ形の結果を返す
  netOllamaStream: (options, onPiece) => netOllamaStream(options, onPiece),
  netVoicevox: (options) => ipcRenderer.invoke("net:voicevoxRequest", options),
  netServer: (options) => ipcRenderer.invoke("net:serverRequest", options),
});
