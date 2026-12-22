// =========================================
// main/task-queue.js
// 順番待ち：入れた操作を、入れた順に1つずつ行う（前の操作が終わるまで、次の操作を始めない）。
// 保存のファイルの読み書きに使う（main/encrypted-store.js の runInStoreQueue。なぜ要るかも、そのファイルの先頭に書いてある）。
// Electron に依存しない（テストから、そのまま呼べる）。
// =========================================

// 順番待ちを1つ作り、操作を入れる関数を返す。
// 返った関数に操作（task。同期の関数でも、非同期の関数でもよい）を渡すと、その操作の結果の Promise が返る。
// 操作が失敗したときは、その失敗が、渡した側に返る。1つが失敗しても、次の操作は行う。
//
//   const runInOrder = createTaskQueue();
//   runInOrder(() => writeA());    // 先に始まる
//   runInOrder(() => writeB());    // writeA が終わってから始まる
function createTaskQueue() {
  // 今までに入れた操作が、全部終わったら解決する Promise。操作が失敗しても解決する（次の操作を止めないため）
  let previousTasksSettled = Promise.resolve();
  return function runInOrder(task) {
    const taskResult = previousTasksSettled.then(() => task());
    previousTasksSettled = taskResult.catch(() => {});
    return taskResult;
  };
}

module.exports = { createTaskQueue };
