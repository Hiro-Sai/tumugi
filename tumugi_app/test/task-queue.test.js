// =========================================
// test/task-queue.test.js
// main/task-queue.js の単体テスト：操作を、入れた順に1つずつ行う順番待ち（実行：npm test）
//   - 保存のファイルの読み書きが途中で入りまじると、記憶が消えることがあるので、順番と、失敗のあとも続くことを見る
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const { createTaskQueue } = require("../main/task-queue");

// 外から終わらせられる Promise と、終わらせる関数（resolve）を返す。前の操作が、まだ終わっていない状態を作るのに使う
function createDeferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

test("createTaskQueue: 後から入れた操作は、前の操作が終わるまで始まらない", async () => {
  const runInOrder = createTaskQueue();
  const order = [];
  const firstTaskBlocker = createDeferred();

  const first = runInOrder(async () => {
    order.push("1つ目が始まった");
    await firstTaskBlocker.promise;
    order.push("1つ目が終わった");
  });
  const second = runInOrder(() => {
    order.push("2つ目が始まった");
  });

  // 1つ目が待っているあいだは、2つ目が始まっていないこと
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(order, ["1つ目が始まった"]);

  firstTaskBlocker.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(order, ["1つ目が始まった", "1つ目が終わった", "2つ目が始まった"]);
});

test("createTaskQueue: 操作の戻り値を返す（同期の関数でも、非同期の関数でも）", async () => {
  const runInOrder = createTaskQueue();
  assert.equal(await runInOrder(() => 1), 1);
  assert.equal(await runInOrder(async () => 2), 2);
});

test("createTaskQueue: 前の操作が失敗しても次の操作は行い、失敗は呼んだ側に返る", async () => {
  const runInOrder = createTaskQueue();
  const failed = runInOrder(async () => { throw new Error("書けなかった"); });
  const next   = runInOrder(() => "次の操作");

  await assert.rejects(failed, /書けなかった/);
  assert.equal(await next, "次の操作");
});

test("createTaskQueue: 同期の関数が投げた失敗も、呼んだ側に返る", async () => {
  const runInOrder = createTaskQueue();
  await assert.rejects(runInOrder(() => { throw new Error("同期の失敗"); }), /同期の失敗/);
  assert.equal(await runInOrder(() => "続く"), "続く");
});
