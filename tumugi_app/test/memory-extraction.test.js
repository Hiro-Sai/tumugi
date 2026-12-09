// =========================================
// test/memory-extraction.test.js
// 記憶の抽出のあいだに記憶が変わったら、その回の結果を入れないことのテスト（レビューの E5。実行：npm test）
// 抽出（extractAndSaveMemory）は、始める前の記憶の写しに足して保存する。Ollama を待つあいだに、
// 本人が記憶の画面で直した・削除した・全部忘れた分を元に戻さないよう、記憶が変わった回数（memoryRevision）を比べる。
// 画面の JS は画面の中でしか動かないので、js/ の下のソースの並びで確かめる。
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const { readAppFile, listAppFiles, findFunction, enclosingFunction } = require("../test-helpers/source-code");

test("記憶の抽出は、Ollama を待つ前に回数を覚え、待ったあと・保存の前に比べる", () => {
  const body = findFunction("extractAndSaveMemory").source;
  const remember = body.indexOf("const startRevision = memoryRevision;");
  const wait     = body.indexOf("await window.electronAPI.netOllama(");
  const compare  = body.indexOf("if (memoryRevision !== startRevision)");
  const save     = body.indexOf("saveMemory(newMemory);");
  assert.ok(remember >= 0, "始めるときに回数を覚えていない");
  assert.ok(wait > remember, "回数を覚える前に、Ollama を待っている");
  assert.ok(compare > wait, "Ollama を待ったあとに、回数を比べていない");
  assert.ok(save > compare, "回数を比べる前に、保存している");
  assert.ok(!body.slice(compare, save).includes("await"), "比べてから保存するまでのあいだに、待っている");
  assert.equal(body.split("saveMemory(").length - 1, 1, "保存は1か所だけ");
});

test("記憶（userMemory）を変える関数は、どれも回数（memoryRevision）を1つ増やす", () => {
  // js/ の下の全部のファイルを見る
  const assigns = [];
  for (const file of listAppFiles("js")) {
    const source = readAppFile(file);
    // userMemory は置きかえる（userMemory = …）だけで、中を直接書きかえない
    assert.doesNotMatch(source, /userMemory\s*(?:\[|\.[^\s(]+\s*=(?!=))|delete\s+userMemory|Object\.assign\(\s*userMemory/, file);
    for (const m of source.matchAll(/^[ \t]+userMemory\s*=(?!=)/gm)) {
      assigns.push({ file, body: enclosingFunction(source, m.index) });
    }
  }
  // 読み込み（loadMemoryFromStore）・保存（saveMemory）・全部忘れる（forgetAll）の3か所。
  // 読み方が変わって、1つも拾えないまま通るのを防ぐ
  assert.ok(assigns.length >= 3, `userMemory を置きかえる所が ${assigns.length} か所しか見つからない`);
  for (const { file, body } of assigns) {
    const name = body.match(/function (\w+)\(/)?.[1] ?? "（名前が分からない関数）";
    assert.ok(body.includes("memoryRevision += 1;"), `${file} の ${name} が、記憶を置きかえるのに回数を増やしていない`);
  }
});
