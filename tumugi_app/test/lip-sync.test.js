// =========================================
// test/lip-sync.test.js
// js/chat/lip-sync.js の単体テスト（実行：npm test）
//   - audio_query（VOICEVOX の、音ごとの長さ。秒）は、テストに要る項目だけを手で作る
//   - 立ち絵は、表情ごとに元の絵の口が開いているかが違う（js/chat/lip-sync.js の BASE_MOUTH_OPEN）
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const { BASE_MOUTH_OPEN, buildMouthTimeline, isMouthOpenAt, faceImageState } = require("../js/chat/lip-sync");
const { EMOTIONS } = require("../js/shared/safety");

// 小数の足し算の誤差をならして比べるため、区間の時刻（秒）を、ミリ秒の単位に丸めて返す
const roundToMilliseconds = (timeline) => timeline.map(({ start, end, isOpen }) => ({
  start: Math.round(start * 1000) / 1000,
  end:   Math.round(end * 1000) / 1000,
  isOpen,
}));

// audio_query の1つの音（子音の長さ・母音・母音の長さ）を作る
const makeMora = (consonantLength, vowel, vowelLength) => (
  { consonant_length: consonantLength, vowel, vowel_length: vowelLength }
);

test("buildMouthTimeline: 母音の間は開き、前後の無音・子音・ん・っ・息つぎの間は閉じる", () => {
  const audioQuery = {
    speedScale: 1, prePhonemeLength: 0.1, postPhonemeLength: 0.1,
    accent_phrases: [{
      moras: [makeMora(0.05, "a", 0.1), makeMora(null, "N", 0.08), makeMora(null, "cl", 0.07), makeMora(0.06, "o", 0.12)],
      pause_mora: makeMora(null, "pau", 0.2),
      is_interrogative: false,
    }],
  };
  assert.deepEqual(roundToMilliseconds(buildMouthTimeline(audioQuery)), [
    { start: 0,    end: 0.15, isOpen: false }, // 前の無音＋子音
    { start: 0.15, end: 0.25, isOpen: true  }, // a
    { start: 0.25, end: 0.46, isOpen: false }, // ん・っ・子音
    { start: 0.46, end: 0.58, isOpen: true  }, // o
    { start: 0.58, end: 0.88, isOpen: false }, // 息つぎ＋後ろの無音
  ]);
});

test("buildMouthTimeline: 疑問文は、句の終わりに語尾上げの分（0.15秒）を開いたまま足す", () => {
  const audioQuery = {
    speedScale: 1, prePhonemeLength: 0.1, postPhonemeLength: 0.1,
    accent_phrases: [
      { moras: [makeMora(0.05, "a", 0.1)], pause_mora: makeMora(null, "pau", 0.2), is_interrogative: true },
      { moras: [makeMora(0.05, "e", 0.1)], pause_mora: null, is_interrogative: false },
    ],
  };
  assert.deepEqual(roundToMilliseconds(buildMouthTimeline(audioQuery)), [
    { start: 0,    end: 0.15, isOpen: false },
    { start: 0.15, end: 0.4,  isOpen: true  }, // a ＋ 語尾上げ
    { start: 0.4,  end: 0.65, isOpen: false }, // 息つぎ＋子音
    { start: 0.65, end: 0.75, isOpen: true  },
    { start: 0.75, end: 0.85, isOpen: false },
  ]);
});

test("buildMouthTimeline: 開いているあいだの短い「閉じ」（40ミリ秒未満）は開いたままにする", () => {
  const audioQuery = {
    speedScale: 1, prePhonemeLength: 0.02, postPhonemeLength: 0.1,
    accent_phrases: [{ moras: [makeMora(null, "a", 0.1), makeMora(0.03, "i", 0.1)], pause_mora: null, is_interrogative: false }],
  };
  assert.deepEqual(roundToMilliseconds(buildMouthTimeline(audioQuery)), [
    { start: 0,    end: 0.02, isOpen: false }, // 最初の無音は短くても閉じたまま
    { start: 0.02, end: 0.25, isOpen: true  }, // a・子音（0.03秒）・i
    { start: 0.25, end: 0.35, isOpen: false },
  ]);
});

test("buildMouthTimeline: 声の出ない母音（大文字。「です」の「す」など）は閉じる", () => {
  const audioQuery = {
    speedScale: 1, prePhonemeLength: 0.1, postPhonemeLength: 0.1,
    accent_phrases: [{ moras: [makeMora(0.05, "e", 0.1), makeMora(0.06, "U", 0.08)], pause_mora: null, is_interrogative: false }],
  };
  assert.deepEqual(roundToMilliseconds(buildMouthTimeline(audioQuery)), [
    { start: 0,    end: 0.15, isOpen: false },
    { start: 0.15, end: 0.25, isOpen: true  },
    { start: 0.25, end: 0.49, isOpen: false },
  ]);
});

test("buildMouthTimeline: 話す速さ（speedScale）が2なら、音の長さは半分になる（前後の無音は変えない）", () => {
  const audioQuery = {
    speedScale: 2, prePhonemeLength: 0.1, postPhonemeLength: 0.1,
    accent_phrases: [{ moras: [makeMora(0.1, "a", 0.2)], pause_mora: null, is_interrogative: false }],
  };
  assert.deepEqual(roundToMilliseconds(buildMouthTimeline(audioQuery)), [
    { start: 0,    end: 0.15, isOpen: false },
    { start: 0.15, end: 0.25, isOpen: true  },
    { start: 0.25, end: 0.35, isOpen: false },
  ]);
});

test("buildMouthTimeline: 形が違うものは、空の表にする", () => {
  for (const value of [undefined, null, {}, { accent_phrases: "x" }]) {
    assert.deepEqual(buildMouthTimeline(value), [], String(value));
  }
});

test("isMouthOpenAt: 再生中の時刻が、開く区間に入っているときだけ true", () => {
  const timeline = [
    { start: 0,    end: 0.15, isOpen: false },
    { start: 0.15, end: 0.25, isOpen: true  },
    { start: 0.25, end: 0.35, isOpen: false },
  ];
  assert.equal(isMouthOpenAt(timeline, 0.1),  false);
  assert.equal(isMouthOpenAt(timeline, 0.15), true);
  assert.equal(isMouthOpenAt(timeline, 0.2),  true);
  assert.equal(isMouthOpenAt(timeline, 0.25), false);
  assert.equal(isMouthOpenAt(timeline, 1),    false); // 終わったあと
  assert.equal(isMouthOpenAt([], 0.2),        false);
  assert.equal(isMouthOpenAt(undefined, 0.2), false);
});

// -----------------------------------------
// faceImageState（立ち絵のどれを出すか）
// -----------------------------------------
// 「normal で話していて、口は閉じ、口パク用の絵がある」を元に、overrides の項目だけを変えて faceImageState を呼ぶ
const faceStateWith = (overrides) => faceImageState({
  emotion: "normal", isBlinking: false, isSpeaking: true, isMouthOpen: false, hasTalkImage: true, ...overrides,
});

test("faceImageState: まばたき中は目を閉じた絵、話していない・口の画像がないときは元の絵", () => {
  assert.equal(faceStateWith({ isBlinking: true, isMouthOpen: true }), "close");
  assert.equal(faceStateWith({ isSpeaking: false, isMouthOpen: true }), "open");
  assert.equal(faceStateWith({ hasTalkImage: false, isMouthOpen: true }), "open");
  assert.equal(faceStateWith({ emotion: "happy", isSpeaking: false }), "open"); // 話し終わったら、口が開いた元の絵に戻る
});

test("faceImageState: 元の口が閉じている表情（normal）は、母音で口を開けた絵（talk）にする", () => {
  assert.equal(faceStateWith({ emotion: "normal", isMouthOpen: true }),  "talk");
  assert.equal(faceStateWith({ emotion: "normal", isMouthOpen: false }), "open");
});

test("faceImageState: 元の口が開いている表情は、子音・息つぎで口を閉じた絵（talk）にする", () => {
  for (const emotion of ["happy", "sad", "surprised", "angry", "troubled"]) {
    assert.equal(faceStateWith({ emotion, isMouthOpen: true }),  "open", emotion);
    assert.equal(faceStateWith({ emotion, isMouthOpen: false }), "talk", emotion);
  }
});

test("BASE_MOUTH_OPEN: つむぎの表情（safety.js の EMOTIONS）が全部そろっている", () => {
  assert.deepEqual(Object.keys(BASE_MOUTH_OPEN).sort(), [...EMOTIONS].sort());
});
