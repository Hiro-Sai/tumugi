// =========================================
// main/memory-ipc.js
// つむぎの記憶の IPC（memory:*）：社員ごとに、その人のパスワードから作った鍵で暗号化して保存する。
//   - 鍵は、ログインしたとき（memory:unlock）と、パスワードを変えたとき（memory:rekey）に作り、このファイルの memorySession に
//     だけ置く（ディスクには書かない）。ログアウトと、アプリの終了で消える。画面側には、鍵を渡さない
//   - 暗号化のしかたと、読めなかった記憶の扱い（消すか、残すか）は、main/memory-crypto.js が決める。
//     できたレコードは、さらに OS の暗号で包んで、保存のファイルに入れる（main/encrypted-store.js の wrapValue）
//   - 読み書きは、順番待ち（runInStoreQueue）の中で行い、そのときの memorySession の鍵を使う
//   - 展示モードでは、鍵を作らず、記憶をメモリにだけ置く。保存のファイルを使わないので、順番待ちに入れない
// =========================================
const { store, runInStoreQueue, wrapValue, unwrapValue } = require("./encrypted-store");
const { IS_EXHIBIT_MODE } = require("./exhibit-mode");
const { handleIpc } = require("./ipc-register");
const { newSalt, deriveMemoryKey, encryptMemory, reencryptMemory, openMemoryRecord } = require("./memory-crypto");

// ログインしている社員の記憶を、読み書きするためのもの。ログインしていないとき・鍵を作っている途中・鍵を作れなかったときは null
// （鍵を作れなくても、チャットには入れる。js/login/login-form.js の unlockMemoryAndEnterChat）
//   ふだん：{ storeKey: 保存のキー, key: 鍵, salt: 鍵を作るときに混ぜた値 }
//   展示モード：{ exhibitMemory: 記憶（まだないときは null） }
let memorySession = null;

// ログインした社員の記憶を、読み書きできるようにする。できたら true、社員の id かパスワードの形が違えば false
async function unlockMemory(employeeId, password) {
  memorySession = null;
  // electron-store はキーの "." を入れ子として扱うため、社員の id（DB の番号）は数字だけに限る
  if (!/^\d+$/.test(String(employeeId)) || typeof password !== "string" || password === "") return false;

  if (IS_EXHIBIT_MODE) {
    memorySession = { exhibitMemory: null };
    return true;
  }

  const storeKey = `memory_${employeeId}`;
  const record = await runInStoreQueue(() => unwrapValue(store.get(storeKey)));
  // 鍵は、保存してあるレコードと同じソルトから作る（ソルトを変えると、保存済みの記憶を読めなくなる）
  const salt = record?.salt ?? newSalt();
  memorySession = { storeKey, key: await deriveMemoryKey(password, salt), salt };
  return true;
}

// 戻り値：{ exists: この社員の記憶が保存されているか, memory: 記憶, lost: 前の記憶を読めなかったか }
// lost のときは、画面（js/chat/welcome.js）が、「はじめに」の窓で、もう一度聞く理由を本人に知らせる
function getMemory() {
  if (IS_EXHIBIT_MODE) {
    const memory = memorySession?.exhibitMemory;
    return memory ? { exists: true, memory, lost: false } : { exists: false, memory: {}, lost: false };
  }
  return runInStoreQueue(async () => {
    // 先に取っておく。待っているあいだに memorySession が替わっても（memory:unlock）、始めに見た鍵とキーで終えるため
    const session = memorySession;
    if (!session) return { exists: false, memory: {}, lost: false };
    const stored = store.get(session.storeKey);
    const opened = openMemoryRecord(session.key, stored !== undefined, await unwrapValue(stored));
    if (opened.discard) {
      // パスワードがリセットされた・ほかの PC で変えた・ファイルが壊れたなどで読めない記憶は、消して新しく始める
      console.warn("[Memory] 記憶を読めなかったため、消して新しく始めます:", opened.reason);
      store.delete(session.storeKey);
    } else if (opened.lost) {
      console.warn("[Memory] 記憶の OS の暗号を外せなかったため、記憶なしで始めます（次に保存するときに上書きされます）");
    }
    return { exists: opened.exists, memory: opened.memory, lost: opened.lost };
  });
}

// 記憶をまるごと入れ替える。保存したら true、形が違うときと、memorySession がないときは false
function setMemory(memory) {
  if (memory === null || typeof memory !== "object" || Array.isArray(memory)) return false;
  if (IS_EXHIBIT_MODE) {
    if (!memorySession) return false;
    memorySession.exhibitMemory = { ...memory };
    return true;
  }
  return runInStoreQueue(async () => {
    const session = memorySession;
    if (!session) return false;
    store.set(session.storeKey, await wrapValue(encryptMemory(session.key, session.salt, memory)));
    return true;
  });
}

function deleteMemory() {
  if (IS_EXHIBIT_MODE) {
    if (!memorySession) return false;
    memorySession.exhibitMemory = null;
    return true;
  }
  return runInStoreQueue(() => {
    const session = memorySession;
    if (!session) return false;
    store.delete(session.storeKey);
    return true;
  });
}

// パスワードを変えたとき（サーバーでの変更が成功したあと）に、記憶の鍵を、新しいパスワードのものに付け替える。
// 保存済みの記憶は、新しい鍵で暗号化し直す（鍵が合わない・壊れている記憶は、getMemory と同じく消す）。
// 付け替えたら true。memorySession がないときと、鍵を作っているあいだにログアウトしたときは false
async function rekeyMemory(newPassword) {
  if (IS_EXHIBIT_MODE) return true; // 付け替える鍵がない
  if (!memorySession || typeof newPassword !== "string" || newPassword === "") return false;

  const oldSession = memorySession;
  const salt = newSalt();
  const key = await deriveMemoryKey(newPassword, salt);

  // 記憶を読むところから鍵を替えるところまでを、1つの操作として順番待ちに入れる
  // （途中に memory:set などが入りまじって、前の鍵で書かれないように）
  return runInStoreQueue(async () => {
    // 鍵を作っているあいだに、ログアウトしたか、ログインし直したなら、何もしない
    if (memorySession !== oldSession) return false;

    // 記憶は、鍵を作り終えてから読む（作っているあいだに保存された分も、付け替えに含めるため）
    const record = await unwrapValue(store.get(oldSession.storeKey));
    if (record !== undefined) {
      try {
        store.set(oldSession.storeKey, await wrapValue(reencryptMemory(oldSession.key, record, key, salt)));
      } catch (err) {
        console.warn("[Memory] 記憶を付け替えられなかったため、消します:", err.message);
        store.delete(oldSession.storeKey);
      }
    }
    // この操作の途中でログインし直されていたら（memory:unlock は、まず memorySession を null にする）、入れ直さない。
    // 入れ直すと、次の社員の鍵ができるまでのあいだ、前の社員の記憶が読めてしまうため
    if (memorySession === oldSession) memorySession = { storeKey: oldSession.storeKey, key, salt };
    return true;
  });
}

// ログアウトのとき（main/login-ipc.js）に、次にログインする社員が、前の社員の鍵（展示モードでは記憶）を使えないようにする。
// 順番待ちに入れるのは、ログアウトの前に届いた記憶の保存などを、前の社員の鍵で終えてから消すため
function closeMemorySession() {
  runInStoreQueue(() => {
    memorySession = null;
  });
}

function registerMemoryIpc() {
  handleIpc("memory:unlock", (event, employeeId, password) => unlockMemory(employeeId, password));
  handleIpc("memory:get", () => getMemory());
  handleIpc("memory:set", (event, memory) => setMemory(memory));
  handleIpc("memory:delete", () => deleteMemory());
  handleIpc("memory:rekey", (event, newPassword) => rekeyMemory(newPassword));
}

module.exports = { closeMemorySession, registerMemoryIpc };
