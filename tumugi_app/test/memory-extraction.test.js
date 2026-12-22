// =========================================
// test/memory-extraction.test.js
// 記憶の抽出のあいだに記憶が変わったら、その回の結果を入れないことのテスト（実行：npm test）
//   - 抽出（js/chat/memory.js の extractAndSaveMemory）は、始める前の記憶の写しに足して保存する。Ollama を待つ
//     あいだに、本人が記憶の窓で直した・削除した・全部忘れた分を元に戻さないよう、記憶が変わった回数
//     （memoryRevision）を比べる
//   - extractAndSaveMemory は export していないので、js/ の下のソースの文字の並びで確かめる
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const { readAppFile, listAppFiles, findFunction, enclosingFunction } = require("../test-helpers/source-code");

test("記憶の抽出は、Ollama を待つ前に回数を覚え、待ったあと・保存の前に比べる", () => {
  const functionSource = findFunction("extractAndSaveMemory").source;
  const rememberPosition = functionSource.indexOf("const startRevision = memoryRevision;");
  const waitPosition     = functionSource.indexOf("await window.electronAPI.netOllama(");
  const comparePosition  = functionSource.indexOf("if (memoryRevision !== startRevision)");
  const savePosition     = functionSource.indexOf("saveMemory(newMemory);");
  assert.ok(rememberPosition >= 0, "始めるときに回数を覚えていない");
  assert.ok(waitPosition > rememberPosition, "回数を覚える前に、Ollama を待っている");
  assert.ok(comparePosition > waitPosition, "Ollama を待ったあとに、回数を比べていない");
  assert.ok(savePosition > comparePosition, "回数を比べる前に、保存している");
  assert.ok(!functionSource.slice(comparePosition, savePosition).includes("await"), "比べてから保存するまでのあいだに、待っている");
  assert.equal(functionSource.split("saveMemory(").length - 1, 1, "保存は1か所だけ");
});

test("記憶（userMemory）を変える関数は、どれも回数（memoryRevision）を1つ増やす", () => {
  // js/ の下の全部のファイルを見る
  const assignments = [];
  for (const file of listAppFiles("js")) {
    const source = readAppFile(file);
    // userMemory は置きかえる（userMemory = …）だけで、中を直接書きかえない
    assert.doesNotMatch(source, /userMemory\s*(?:\[|\.[^\s(]+\s*=(?!=))|delete\s+userMemory|Object\.assign\(\s*userMemory/, file);
    for (const match of source.matchAll(/^[ \t]+userMemory\s*=(?!=)/gm)) {
      assignments.push({ file, functionSource: enclosingFunction(source, match.index) });
    }
  }
  // 読み込み（loadMemoryFromStore）・保存（saveMemory）・全部忘れる（forgetAll）の3か所。
  // 読み方が変わって、1つも拾えないまま通るのを防ぐ
  assert.ok(assignments.length >= 3, `userMemory を置きかえる所が ${assignments.length} か所しか見つからない`);
  for (const { file, functionSource } of assignments) {
    const functionName = functionSource.match(/function (\w+)\(/)?.[1] ?? "（名前が分からない関数）";
    assert.ok(functionSource.includes("memoryRevision += 1;"), `${file} の ${functionName} が、記憶を置きかえるのに回数を増やしていない`);
  }
});
