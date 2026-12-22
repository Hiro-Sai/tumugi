// =========================================
// test/memory-crypto.test.js
// main/memory-crypto.js の単体テスト：つむぎの記憶の暗号化と、保存してある記憶の開き方（実行：npm test）
//   - 記憶は、本人のパスワードから作った鍵でしか読めないようにする（同じ Windows アカウントを使う同僚や、
//     会社の管理者に読ませないため）。鍵が違う・書き換えられたレコードを、読まずに例外にすることを見る
//   - ログインのあとで読めなかった記憶を、本人に知らせるか・消すかの扱い（openMemoryRecord）も見る
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const {
  newSalt, deriveMemoryKey, encryptMemory, decryptMemory, reencryptMemory, openMemoryRecord,
} = require("../main/memory-crypto");

const MEMORY = { "名前": "たろう", "最近の気分": "上司との関係で少し疲れている" };

test("暗号化して復号すると元に戻り、レコードに記憶の中身は残らない", async () => {
  const salt   = newSalt();
  const key    = await deriveMemoryKey("pass-1234", salt);
  const record = encryptMemory(key, salt, MEMORY);

  assert.deepEqual(decryptMemory(key, record), MEMORY);
  assert.ok(!JSON.stringify(record).includes("たろう"));
});

test("別のパスワードで作った鍵では読めない（パスワードをリセットした場合）", async () => {
  const salt   = newSalt();
  const record = encryptMemory(await deriveMemoryKey("pass-1234", salt), salt, MEMORY);
  const otherKey = await deriveMemoryKey("pass-9999", salt);

  assert.throws(() => decryptMemory(otherKey, record));
});

test("書き換えられたレコードは読めない", async () => {
  const salt   = newSalt();
  const key    = await deriveMemoryKey("pass-1234", salt);
  const record = encryptMemory(key, salt, MEMORY);

  // 最初の1バイトを変えると、JSON の形が壊れる。値の中の1バイトを変えると、JSON としては読めてしまうので、
  // 認証タグの確かめ（decryptMemory の final()）でしか見つけられない
  const valuePosition = Buffer.from(JSON.stringify(MEMORY)).indexOf("たろう");
  for (const position of [0, valuePosition]) {
    const ciphertext = Buffer.from(record.data, "base64");
    ciphertext[position] ^= 0x01;
    assert.throws(() => decryptMemory(key, { ...record, data: ciphertext.toString("base64") }), `先頭から ${position} バイト進んだ所を変えたのに読めた`);
  }
});

test("認証タグを短く切り詰めたレコードは読めない", async () => {
  const salt   = newSalt();
  const key    = await deriveMemoryKey("pass-1234", salt);
  const record = encryptMemory(key, salt, MEMORY);
  const shortTag = Buffer.from(record.tag, "base64").subarray(0, 4).toString("base64");

  assert.throws(() => decryptMemory(key, { ...record, tag: shortTag }));
});

test("同じ記憶でも、暗号化するたびに違う暗号文になる", async () => {
  const salt = newSalt();
  const key  = await deriveMemoryKey("pass-1234", salt);
  const firstRecord  = encryptMemory(key, salt, MEMORY);
  const secondRecord = encryptMemory(key, salt, MEMORY);

  assert.notEqual(firstRecord.iv, secondRecord.iv);
  assert.notEqual(firstRecord.data, secondRecord.data);
});

test("同じパスワードでも、ソルトが違えば鍵も違う", async () => {
  const firstKey  = await deriveMemoryKey("pass-1234", newSalt());
  const secondKey = await deriveMemoryKey("pass-1234", newSalt());

  assert.equal(firstKey.length, 32);
  assert.ok(!firstKey.equals(secondKey));
});

// -----------------------------------------
// パスワードを変えたときの、記憶の鍵の付け替え
// -----------------------------------------

// 古いパスワードの鍵で暗号化したレコードと、古い鍵・新しい鍵（それぞれのソルトも）を作って返す
async function makeRecordAndKeys() {
  const oldSalt = newSalt();
  const oldKey  = await deriveMemoryKey("old-pass-1", oldSalt);
  const newKeySalt = newSalt();
  const newKey  = await deriveMemoryKey("new-pass-2", newKeySalt);
  return { oldSalt, oldKey, newKeySalt, newKey, record: encryptMemory(oldKey, oldSalt, MEMORY) };
}

test("付け替えたレコードは、新しい鍵で読めて、中身は同じ", async () => {
  const { oldKey, newKeySalt, newKey, record } = await makeRecordAndKeys();
  const reencrypted = reencryptMemory(oldKey, record, newKey, newKeySalt);

  assert.equal(reencrypted.salt, newKeySalt);
  assert.deepEqual(decryptMemory(newKey, reencrypted), MEMORY);
});

test("付け替えたレコードは、古い鍵では読めない", async () => {
  const { oldKey, newKeySalt, newKey, record } = await makeRecordAndKeys();
  const reencrypted = reencryptMemory(oldKey, record, newKey, newKeySalt);

  assert.throws(() => decryptMemory(oldKey, reencrypted));
});

test("違う鍵を古い鍵として渡すと、例外になる", async () => {
  const { oldSalt, newKeySalt, newKey, record } = await makeRecordAndKeys();
  const wrongKey = await deriveMemoryKey("wrong-pass", oldSalt);

  assert.throws(() => reencryptMemory(wrongKey, record, newKey, newKeySalt));
});

// -----------------------------------------
// ログインのあと、保存してある記憶を開く（main/memory-ipc.js の getMemory。IPC の memory:get）
// lost は「前の記憶を読めなかった」印で、「はじめに」の窓で本人に知らせる（js/chat/welcome.js）
// -----------------------------------------
test("openMemoryRecord: 何も保存されていなければ、記憶なし（知らせない）", async () => {
  const key = await deriveMemoryKey("pass-1234", newSalt());

  assert.deepEqual(openMemoryRecord(key, false, undefined), { exists: false, memory: {}, lost: false, discard: false });
});

test("openMemoryRecord: 読めれば、その記憶（知らせない）", async () => {
  const salt = newSalt();
  const key  = await deriveMemoryKey("pass-1234", salt);

  assert.deepEqual(
    openMemoryRecord(key, true, encryptMemory(key, salt, MEMORY)),
    { exists: true, memory: MEMORY, lost: false, discard: false }
  );
});

test("openMemoryRecord: 鍵が合わない・壊れているときは、消して知らせる", async () => {
  const salt     = newSalt();
  const key      = await deriveMemoryKey("pass-1234", salt);
  const record   = encryptMemory(key, salt, MEMORY);
  const otherKey = await deriveMemoryKey("pass-9999", salt); // パスワードがリセットされた・ほかの PC で変えた

  const unreadableCases = [[otherKey, record], [key, { ...record, v: 2 }], [key, null], [key, "壊れた値"]];
  for (const [openKey, storedRecord] of unreadableCases) {
    const opened = openMemoryRecord(openKey, true, storedRecord);
    assert.equal(opened.exists, false);
    assert.deepEqual(opened.memory, {});
    assert.equal(opened.lost, true);
    assert.equal(opened.discard, true);
    assert.equal(typeof opened.reason, "string"); // main/memory-ipc.js が console に出す、読めなかった理由
  }
});

test("openMemoryRecord: OS の暗号を外せないときは、消さずに知らせる", async () => {
  const key = await deriveMemoryKey("pass-1234", newSalt());

  // 外せなかったときは、レコードの代わりに undefined が届く（main/encrypted-store.js の unwrapValue）
  assert.deepEqual(openMemoryRecord(key, true, undefined), { exists: false, memory: {}, lost: true, discard: false });
});
