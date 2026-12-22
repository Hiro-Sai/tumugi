// =========================================
// js/chat/memory-rules.js
// つむぎの記憶の決まり（項目の数・値の長さ・値の形）。画面には触らない（値を返すだけ）。
// 画面（import で読み込む）と、単体テスト（test/memory-rules.test.js）の両方から使う。
//
// 記憶は、返事のシステムプロンプトと、記憶の抽出の指示に入る。上限がないと、増えるほど CPU だけの PC で遅くなり、
// 極端なときは、Ollama がつむぎへの指示まで削ってしまう（入力の上限 js/chat/chat-view.js の MAX_INPUT_CHARS と同じ理由）。
// 30項目 ×（名前20文字＋値100文字）で、いちばん多いときでも約1900語（日本語1文字 ≈ 0.53語）。
//
// 本人が入れる欄の上限は、2か所に分かれている。
//   - 記憶の窓の編集欄：js/chat/memory-dialog.js が MAX_VALUE_CHARS を入れる。
//   - 「はじめに」の4つの欄：index.html に maxlength="100" と数字で書いてある。
// だから、MAX_VALUE_CHARS を変えるときは、index.html の4か所も直す（知らないと、欄の上限だけ古いままになる）。
// =========================================

export const MAX_ITEMS       = 30;  // 記憶の項目の数
export const MAX_VALUE_CHARS = 100; // 1項目の値の文字数
export const MAX_KEY_CHARS   = 20;  // 項目の名前の文字数

const isFiniteNumber = (candidate) => typeof candidate === "number" && Number.isFinite(candidate);

// 文字（コードポイント）で数えて、maxChars 文字までにする
function cutChars(text, maxChars) {
  const chars = [...text];
  return chars.length > maxChars ? chars.slice(0, maxChars).join("") : text;
}

// -----------------------------------------
// 値と名前の形
// -----------------------------------------

// 値の形をそろえる。文字は前後の空白を除き、数字は文字に、配列は「、」でつなぐ（配列の中の使えない値と空は除く）。
// それ以外（オブジェクト・true/false・null）と、空になった値は null（捨てる）。
// AI が返した記憶が、配列やオブジェクトのこともあり、そろえないと表示が「a,b」や [object Object] になるため
export function normalizeValue(value) {
  let text;
  if (typeof value === "string") {
    text = value;
  } else if (isFiniteNumber(value)) {
    text = String(value);
  } else if (Array.isArray(value)) {
    text = value
      .filter((element) => typeof element === "string" || isFiniteNumber(element))
      .map((element) => String(element).trim())
      .filter(Boolean)
      .join("、");
  } else {
    return null;
  }
  text = text.trim();
  return text === "" ? null : text;
}

// 抽出した項目の名前として使えるか（前後の空白を除いたもの。空でなく、MAX_KEY_CHARS 文字まで）。
// 保存してあった記憶を読むとき（cleanLoaded）は、これを使わない。長さを見ず、名前も空白を除かずにそのまま使う（本人の記憶を変えないため）
function isValidKey(key) {
  return key !== "" && key !== "__proto__" && [...key].length <= MAX_KEY_CHARS;
}

// -----------------------------------------
// 記憶に足す・読み込む
// -----------------------------------------

// 会話から抽出した項目（extracted）を、今の記憶（current）に足す。current は書き換えない。
// - 値は normalizeValue でそろえ、MAX_VALUE_CHARS 文字で切る（AI がまとめた文なので、切ってよい）。
// - 名前が使えない項目と、値が使えない項目は捨てる。
// - 今ある項目は上書きする。新しい項目は、MAX_ITEMS に達するまでだけ足す
//   （いっぱいのときは足さない。名前など大事な項目が、本人の知らないうちに消えないように）。
// 戻り値：{ memory: 足したあとの記憶, applied: 実際に入れた（変わった）項目, skipped: 捨てた・足さなかった数 }。
// applied は、次の返事の発言に添える「新しく分かったこと」に使う
export function mergeExtracted(current, extracted) {
  const memory = { ...(current || {}) };
  const applied = {};
  let skipped = 0;
  if (!extracted || typeof extracted !== "object" || Array.isArray(extracted)) {
    return { memory, applied, skipped };
  }
  for (const [rawKey, rawValue] of Object.entries(extracted)) {
    const key = rawKey.trim();
    const normalized = normalizeValue(rawValue);
    if (!isValidKey(key) || normalized === null) {
      skipped += 1;
      continue;
    }
    const value = cutChars(normalized, MAX_VALUE_CHARS);
    const isExistingKey = Object.prototype.hasOwnProperty.call(memory, key);
    if (isExistingKey && memory[key] === value) continue; // 変わらない
    if (!isExistingKey && Object.keys(memory).length >= MAX_ITEMS) {
      skipped += 1;
      continue;
    }
    memory[key] = value;
    applied[key] = value;
  }
  return { memory, applied, skipped };
}

// 保存してあった記憶の形をそろえる（読み込んだとき）。値は normalizeValue でそろえ、使えない値の項目は捨てる。
// 数と長さは切らない（本人の記憶を、黙って消さないため。上限を超えているあいだは、新しい項目を足さないだけ）
export function cleanLoaded(memory) {
  const cleanedMemory = {};
  if (!memory || typeof memory !== "object" || Array.isArray(memory)) return cleanedMemory;
  for (const [key, value] of Object.entries(memory)) {
    const normalized = normalizeValue(value);
    if (key.trim() !== "" && key !== "__proto__" && normalized !== null) cleanedMemory[key] = normalized;
  }
  return cleanedMemory;
}

// 記憶がいっぱいか（記憶の画面で、新しいことを覚えないと知らせるため）
export function isFull(memory) {
  return Object.keys(memory || {}).length >= MAX_ITEMS;
}
