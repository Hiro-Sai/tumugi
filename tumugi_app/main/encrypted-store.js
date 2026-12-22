// =========================================
// main/encrypted-store.js
// 保存のファイル（electron-store）。値は、OS の暗号（safeStorage）で包んで入れる。
//   - 読み書きする操作は、どのファイルのものも、すべて順番待ち（runInStoreQueue）に入れて、入れた順に、1つずつ行う。
//     暗号化と復号は終わるのを待つ（非同期の）処理なので、そのまま行うと、2つの操作が途中で入りまじることがあるため。
//     例：パスワードの変更で記憶の鍵を付け替えている途中に、memory:set が前の鍵で暗号化した記憶を書くと、
//         次に読むときに鍵が合わず、記憶が消えてしまう
//   - 時間のかかる鍵づくり（main/memory-crypto.js の deriveMemoryKey）は、ほかの読み書きを待たせないように、順番待ちの外で行う
//   - ログインの情報（トークン・社員の id など）は、ここには書かず、main/store-ipc.js のメモリにだけ置く
// =========================================
const { safeStorage } = require("electron");
const Store = require("electron-store");

const { createTaskQueue } = require("./task-queue");

const store = new Store();
// 保存のファイルを読み書きする操作（関数）を、順番待ちに入れる。戻り値は、その操作の結果（Promise）
const runInStoreQueue = createTaskQueue();

// -----------------------------------------
// 値の包み方
// ファイルの中の形は、次の3つ。
//   { __enc: true, data: "<暗号化した JSON を base64 にした文字>" }  ふだん
//   { __enc: false, data: <値> }                                     OS の暗号が使えないときと、暗号化に失敗したとき（平文）
//   <値>                                                             暗号化を入れる前の版が書いたもの
// 暗号化と復号には、非同期の呼び方（encryptStringAsync・decryptStringAsync）を使う。同期の呼び方は、Electron 46 でなくなるため。
// 前の版が同期の呼び方で暗号化したデータも、非同期の呼び方で読める（Electron の公式の説明による）。
// -----------------------------------------

function isWrappedValue(value) {
  return value !== null && typeof value === "object" && typeof value.__enc === "boolean" && "data" in value;
}

// 値を、ファイルに入れる形に包む。OS の暗号が使えないときと、暗号化に失敗したときは、平文で包み、ログに出す
async function wrapValue(value) {
  const canEncrypt = await safeStorage.isAsyncEncryptionAvailable();
  if (!canEncrypt) {
    console.warn(
      "[Store] この環境ではOSレベルの暗号化(safeStorage)が利用できないため、平文で保存します。" +
      "（safeStorage.isAsyncEncryptionAvailable() === false）"
    );
    return { __enc: false, data: value };
  }
  try {
    const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(value));
    return { __enc: true, data: encrypted.toString("base64") };
  } catch (err) {
    console.warn("[Store] 暗号化に失敗したため平文で保存します:", err.message);
    return { __enc: false, data: value };
  }
}

// ファイルに入っていたものから、値を取り出す。入っていなかったとき（undefined）と、復号に失敗したときは undefined を返す
async function unwrapValue(stored) {
  if (!isWrappedValue(stored)) return stored;
  if (!stored.__enc) return stored.data;

  try {
    const encrypted = Buffer.from(stored.data, "base64");
    // 戻り値の shouldReEncrypt（OS の鍵が新しくなったので、暗号化し直すとよい、の印）は見ない。
    // 値は、次に保存するときに、今の鍵で暗号化し直されるため
    const { result } = await safeStorage.decryptStringAsync(encrypted);
    return JSON.parse(result);
  } catch (err) {
    console.warn("[Store] 復号に失敗しました:", err.message);
    return undefined;
  }
}

module.exports = { store, runInStoreQueue, wrapValue, unwrapValue };
