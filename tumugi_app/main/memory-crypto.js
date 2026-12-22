// =========================================
// main/memory-crypto.js
// つむぎの記憶の暗号化：社員ごとに、その人のパスワードから作った鍵で、記憶を暗号化する・復号する。
//   - 記憶は、保存のファイルに入れるときに OS の暗号（safeStorage）でも包むが、それは同じ Windows アカウントなら外せる。
//     鍵はパスワードからしか作れないので、本人のパスワードがなければ、同じ Windows アカウントを使う同僚も、
//     会社の管理者も、記憶を読めない
//   - そのかわり、パスワードをリセットすると、それまでの記憶は読めなくなる。鍵が合わない記憶は、ログインのあとで消して、
//     本人に知らせる（扱いは openMemoryRecord が決める）。本人がこの PC でパスワードを変えたときは、新しい鍵で暗号化し直す
//   - scrypt の N・r・p、タグの長さ、レコードの形と版を変えたときも、保存してある記憶は読めなくなる
//   - Electron に依存しない関数だけを置き、main 側のほかのファイルと、テスト（test/memory-crypto.test.js）から使う
// =========================================
const crypto = require("crypto");
const { promisify } = require("util");

const scrypt = promisify(crypto.scrypt);

// scrypt の設定。OWASP の Password Storage Cheat Sheet にある推奨値の1つ（N=2^15, r=8, p=3）。
// 要るメモリ（約 128 × N × r = 32MiB）が、Node の既定の上限（32MiB）をわずかに超えて失敗するため、上限（maxmem）を広げている
const SCRYPT_OPTIONS = Object.freeze({ N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });

const KEY_BYTES = 32; // AES-256
const SALT_BYTES = 16;
const IV_BYTES = 12; // GCM で推奨される長さ
const TAG_BYTES = 16;
const RECORD_VERSION = 1;

// 鍵を作るときに混ぜる値（ソルト）を、新しく作る。レコードにそのまま入れられるよう、base64 の文字で返す
function newSalt() {
  return crypto.randomBytes(SALT_BYTES).toString("base64");
}

// パスワードとソルト（newSalt が作った base64 の文字）から、記憶の鍵（Buffer）を作る。
// scrypt は、わざと時間とメモリがかかる作り方。保存のファイルを持ち出されても、パスワードを総当たりで試しにくくするため
async function deriveMemoryKey(password, salt) {
  return scrypt(String(password), Buffer.from(salt, "base64"), KEY_BYTES, SCRYPT_OPTIONS);
}

// 記憶（オブジェクト）を暗号化して、保存用のレコードを返す（AES-256-GCM）。
// 暗号化するのは、記憶の中身（data）だけ。版・ソルト・IV・タグは、復号に要る値で、秘密にしなくてよいので、そのまま入れる
// （salt には、key を作ったソルトを渡す。次のログインで、同じ鍵を作るのに使うため。main/memory-ipc.js の unlockMemory）
function encryptMemory(key, salt, memory) {
  // IV は、暗号化のたびに乱数で作る。同じ鍵で同じ IV を2回使うと、GCM では暗号が破られやすくなるため
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(memory), "utf8"), cipher.final()]);
  return {
    v: RECORD_VERSION,
    salt,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: ciphertext.toString("base64"),
  };
}

// レコードを復号して、記憶に戻す。鍵が違う・書き換えられている・形が違う（版が違う・null など）ときは、例外を出す
function decryptMemory(key, record) {
  if (!record || record.v !== RECORD_VERSION) {
    throw new Error("記憶の保存形式が違います");
  }
  // authTagLength を指定するのは、短く切り詰めた認証タグを受け付けないようにするため
  // （指定しないと、短いタグでも通ってしまい、書き換えを見逃しやすくなる）
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(record.iv, "base64"), { authTagLength: TAG_BYTES });
  decipher.setAuthTag(Buffer.from(record.tag, "base64"));
  // タグを確かめるのは final()。鍵が違うときや、中身（data）が書き換えられているときは、ここで例外になる
  const json = Buffer.concat([decipher.update(Buffer.from(record.data, "base64")), decipher.final()]).toString("utf8");
  return JSON.parse(json);
}

// パスワードを変えたとき、記憶を、新しい鍵（newKey。newSaltValue は、それを作ったソルト）で暗号化し直したレコードを返す。
// 古い鍵で読めなければ、decryptMemory と同じ例外を出す（その記憶を消すのは、呼ぶ側の main/memory-ipc.js の rekeyMemory）
function reencryptMemory(oldKey, record, newKey, newSaltValue) {
  return encryptMemory(newKey, newSaltValue, decryptMemory(oldKey, record));
}

// ログインのあと、保存してある記憶を開き、読めなかったときの扱いも決める（main/memory-ipc.js の getMemory）。
//   isStored … この社員の記憶として、保存のファイルに何か入っていたか
//   record   … OS の暗号（safeStorage）を外したレコード。外せなかったときは undefined
// 戻り値：{ exists: 記憶があるか, memory: 記憶, lost: 前の記憶を読めなかったか, discard: 保存してある分を消すか }
// lost のときは、「はじめに」の窓で、もう一度聞く理由を本人に知らせる（js/chat/welcome.js）。
//   - 何も入っていない         → 記憶なし。知らせない
//   - OS の暗号を外せない      → 知らせるが、消さない（次に記憶を保存するときに上書きされる）
//   - 鍵が合わない・壊れている → 消して、知らせる（パスワードがリセットされた・ほかの PC で変えた・ファイルが壊れた）。
//                                reason は、console に出す読めなかった理由
//   - 読めた                   → その記憶
function openMemoryRecord(key, isStored, record) {
  if (!isStored) return { exists: false, memory: {}, lost: false, discard: false };
  if (record === undefined) return { exists: false, memory: {}, lost: true, discard: false };
  try {
    return { exists: true, memory: decryptMemory(key, record), lost: false, discard: false };
  } catch (err) {
    return { exists: false, memory: {}, lost: true, discard: true, reason: err.message };
  }
}

module.exports = { newSalt, deriveMemoryKey, encryptMemory, decryptMemory, reencryptMemory, openMemoryRecord };
