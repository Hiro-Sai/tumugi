// =========================================
// js/chat/lip-sync.js
// 口パク。VOICEVOX の audio_query（音ごとの長さ）から「何秒から何秒まで口を開けるか」の表を作り、
// 再生中の時刻とまばたきに合わせて、立ち絵のどれを出すかを決める。
// 画面（import で読み込む）と、単体テスト（test/lip-sync.test.js）の両方から使う。
//
// 声の大きさで口を開け閉めする方法は、つむぎの声では音と音のあいだで音量があまり下がらず、
// 1秒に1〜3回しか開かなかった（2026-10-16 の試算。「あいうえお」の音は1秒に5〜7個ある）。
// 音の長さで決めると1秒に3〜5回開き、開いている割合も半分くらいになった。
// =========================================

// 口を開ける母音。声の出ない母音（大文字。「です」の「す」など）・ん（N）・っ（cl）・息つぎ（pau）は閉じる
const OPEN_VOWELS = Object.freeze(["a", "i", "u", "e", "o"]);

// 開いているあいだに挟まる、これより短い「閉じ」は開いたままにする（チカチカして見えるため）。
// 大きくすると口の動きがゆっくりになり、小さくすると細かく動く
const MIN_CLOSE_SEC = 0.04;

// 疑問文の句は、VOICEVOX が終わりに語尾上げの音を足す（2026-10-16 に測って、1句あたり約0.15秒）
const INTERROGATIVE_EXTRA_SEC = 0.15;

// 長さとして使えない値（数でない・0以下）は 0 秒として扱う
function positiveSecondsOrZero(value) {
  return typeof value === "number" && value > 0 ? value : 0;
}

// audio_query の音を、[{ length, isOpen }]（長さは秒）の並びにする。長さ0の音は入れない。
// speedScale（話す速さ）は音の長さにだけ効かせ、前後の無音には効かせない
// （アプリは speedScale を変えないので、VOICEVOX の既定の 1 のまま使っている）
function listSounds(audioQuery) {
  const speedScale = typeof audioQuery.speedScale === "number" && audioQuery.speedScale > 0 ? audioQuery.speedScale : 1;

  const sounds = [{ length: positiveSecondsOrZero(audioQuery.prePhonemeLength), isOpen: false }];
  for (const phrase of audioQuery.accent_phrases) {
    for (const mora of phrase?.moras ?? []) {
      sounds.push({ length: positiveSecondsOrZero(mora.consonant_length) / speedScale, isOpen: false });
      sounds.push({ length: positiveSecondsOrZero(mora.vowel_length) / speedScale, isOpen: OPEN_VOWELS.includes(mora.vowel) });
    }
    if (phrase?.is_interrogative) sounds.push({ length: INTERROGATIVE_EXTRA_SEC / speedScale, isOpen: true });
    if (phrase?.pause_mora) {
      sounds.push({ length: positiveSecondsOrZero(phrase.pause_mora.vowel_length) / speedScale, isOpen: false });
    }
  }
  sounds.push({ length: positiveSecondsOrZero(audioQuery.postPhonemeLength), isOpen: false });
  return sounds.filter(sound => sound.length !== 0);
}

// 同じ状態が続く区間を1つにまとめる
function mergeSameState(runs) {
  const merged = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last && last.isOpen === run.isOpen) last.length += run.length;
    else merged.push({ length: run.length, isOpen: run.isOpen });
  }
  return merged;
}

// 開いているあいだに挟まる短い「閉じ」を、開いたものにする
function fillShortCloses(runs) {
  return runs.map((run, i) => {
    const isBetweenOpens = i > 0 && i < runs.length - 1 && runs[i - 1].isOpen && runs[i + 1].isOpen;
    return { length: run.length, isOpen: run.isOpen || (isBetweenOpens && run.length < MIN_CLOSE_SEC) };
  });
}

// 戻り値：[{ start, end, isOpen }]（秒。時間の順で、隣どうしは開く・閉じるが交互になる）
export function buildMouthTimeline(audioQuery) {
  if (!audioQuery || !Array.isArray(audioQuery.accent_phrases)) return [];

  const runs = mergeSameState(listSounds(audioQuery));
  const smoothed = mergeSameState(fillShortCloses(runs));

  let time = 0;
  return smoothed.map(({ length, isOpen }) => {
    const segment = { start: time, end: time + length, isOpen };
    time += length;
    return segment;
  });
}

// 再生中の時刻（秒）で、口を開けるか
export function isMouthOpenAt(timeline, time) {
  if (!Array.isArray(timeline)) return false;
  const segment = timeline.find(candidate => time >= candidate.start && time < candidate.end);
  return segment ? segment.isOpen : false;
}

// -----------------------------------------
// 立ち絵のどれを出すか
// 立ち絵は表情ごとに3枚：
//   表情_open.png  … 元の絵（目を開けている）
//   表情_close.png … まばたき（目を閉じている）
//   表情_talk.png  … 口だけを元の絵と反対にした絵（口パク用。用意した表情だけ）
// 元の絵で口が開いているかは表情によって違う（2026-10-16 に画像で確かめた。口が閉じているのは normal だけ）。
//   元の口が閉じている表情 → 母音のあいだ _talk（口を開けた絵）にする
//   元の口が開いている表情 → 子音・息つぎのあいだ _talk（口を閉じた絵）にする
// -----------------------------------------
export const BASE_MOUTH_OPEN = Object.freeze({
  normal: false, happy: true, sad: true, surprised: true, angry: true, troubled: true,
});

// 戻り値："open"（元の絵）／"close"（まばたき）／"talk"（口を元と反対にした絵）
export function faceImageState({ emotion, isBlinking, isSpeaking, isMouthOpen, hasTalkImage }) {
  if (isBlinking) return "close";
  if (!isSpeaking || !hasTalkImage) return "open";
  const isBaseMouthOpen = BASE_MOUTH_OPEN[emotion] === true;
  return isMouthOpen === isBaseMouthOpen ? "open" : "talk";
}
