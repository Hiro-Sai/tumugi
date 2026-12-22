// =========================================
// main/voicevox-engine.js
// VOICEVOX の音声エンジンを、アプリの起動のときに立ち上げ、アプリを閉じるときに止める。
//   - すでに動いていれば、そのまま使う（アプリを閉じても止めない）
//   - 動いていなければ、画面のない音声エンジン（vv-engine/run.exe）を、見えない形で起動する（Windows のときだけ）。
//     待ち受けは 127.0.0.1 に限る
//   - 見つからないときは起動しない（チャットの画面が、声が出せないことを知らせる。js/chat/voice.js の onVoicevoxSettled）
//   - Ollama は、インストールすると、PC へのログインのときに自動で起動するので、ここでは扱わない
// =========================================
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const { handleIpc } = require("./ipc-register");
const { buildRelayUrl } = require("./net-policy");

// 音声エンジンを探す所
const ENGINE_PATHS = [
  path.join(process.env.LOCALAPPDATA || "", "Programs", "VOICEVOX", "vv-engine", "run.exe"), // ユーザーごとのインストール
  path.join(process.env.ProgramFiles || "", "VOICEVOX", "vv-engine", "run.exe"),             // すべてのユーザーへのインストール
];
// 起動したエンジンが答えるまで待つ長さ（起動には、ふつう10〜20秒かかる）
const START_TIMEOUT_MS = 30000;
// エンジンが答えるかを1回確かめるときに、答えを待つ長さ
const CHECK_TIMEOUT_MS = 1500;
// 起動したエンジンがまだ答えないときに、次に確かめるまで待つ長さ
const CHECK_INTERVAL_MS = 1000;

// アプリが起動したエンジン。もともと動いていたときと、終わったあとは null
let engineProcess = null;
// アプリが起動したエンジンの準備が終わるまでの Promise（答えたら true、答えないまま終わったら false）。起動していないときは null
let engineReadyPromise = null;

async function isVoicevoxResponding() {
  try {
    const res = await fetch(buildRelayUrl("voicevox", "/version", "GET"), { signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    return res.ok;
  } catch {
    return false;
  }
}

// 起動したエンジンが答えるまで待つ。答えたら true、時間内に答えないときと、エンジンが終わってしまったときは false
async function waitUntilResponding() {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await isVoicevoxResponding()) return true;
    if (!engineProcess) return false;
    await new Promise((resolve) => setTimeout(resolve, CHECK_INTERVAL_MS));
  }
  return false;
}

// 動いていなければ起動する。起動したあと、準備が終わるのは待たない（待つのは waitForVoicevoxStart）
async function startVoicevoxIfNeeded() {
  if (process.platform !== "win32" || await isVoicevoxResponding()) return;

  const enginePath = ENGINE_PATHS.find((candidate) => fs.existsSync(candidate));
  if (!enginePath) {
    console.warn("[VOICEVOX] 音声エンジンが見つからないため、起動しませんでした");
    return;
  }

  engineProcess = spawn(enginePath, ["--host", "127.0.0.1"], { windowsHide: true, stdio: "ignore" });
  engineProcess.on("error", (err) => {
    console.warn("[VOICEVOX] 音声エンジンを起動できませんでした:", err.message);
    engineProcess = null;
  });
  engineProcess.on("exit", () => {
    engineProcess = null;
  });
  engineReadyPromise = waitUntilResponding();
}

// アプリがエンジンを起動していれば、準備が終わるまで待ち、答えたかを返す（もう終わっていればすぐ返す）。
// 起動していなければ、すぐ false を返す。チャットの画面が、声を使えるかを決めるのに使う（js/chat/connections.js）
async function waitForVoicevoxStart() {
  return engineReadyPromise ?? false;
}

// アプリが起動したエンジンを止める（もともと動いていたものは止めない）
function stopVoicevox() {
  if (engineProcess) engineProcess.kill();
}

function registerVoicevoxIpc() {
  handleIpc("voicevox:wait", () => waitForVoicevoxStart());
}

module.exports = { startVoicevoxIfNeeded, stopVoicevox, registerVoicevoxIpc };
