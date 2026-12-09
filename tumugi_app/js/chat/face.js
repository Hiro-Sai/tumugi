// =========================================
// js/chat/face.js
// つむぎの立ち絵：表情・まばたき・口の形に合わせて、出す絵（images/<表情>_<open・close・talk>.png）を切り替える。
//   - どの絵を出すかは、js/chat/lip-sync.js の faceImageState が決める。まばたきがいちばん優先で、
//     口パクの途中でも、まばたきのあいだだけは、まばたきの絵になる
//   - 口パク用の絵（_talk.png）を読み込めなかった表情では、口を動かさない
// =========================================
import * as LipSync from "./lip-sync.js";
import * as Safety from "../shared/safety.js";
import * as Status from "./status.js";

// まばたきの絵を出す長さ
const BLINK_MS = 150;
// 次のまばたきまでの間は、1秒から3.5秒のあいだで、毎回ばらつかせる
const BLINK_INTERVAL_MIN_MS = 1000;
const BLINK_INTERVAL_RANGE_MS = 2500;

const state = {
  emotion: "normal", // つむぎの表情（js/shared/safety.js の EMOTIONS のどれか）
  isBlinking: false,
  isMouthOpen: false, // 声に合わせて口が開いているか（js/chat/voice.js の playVoice が切り替える）
};

// 口パク用の絵を読み込めた表情（表情 → true）
const talkImageReady = {};

// 表情を変える。絵を変えるのは updateFace なので、続けて呼ぶ
export function setEmotion(emotion) {
  state.emotion = emotion;
}

export function isMouthOpen() {
  return state.isMouthOpen;
}

export function setMouthOpen(value) {
  state.isMouthOpen = value;
}

// 今の表情・まばたき・口の形に合う絵を出す
export function updateFace() {
  const avatar = document.getElementById("avatar");
  const imageKind = LipSync.faceImageState({
    emotion:      state.emotion,
    blinking:     state.isBlinking,
    speaking:     Status.isSpeaking(),
    mouthOpen:    state.isMouthOpen,
    hasTalkImage: talkImageReady[state.emotion] === true,
  });
  avatar.src = `images/${state.emotion}_${imageKind}.png`;
}

// 口パク用の絵を、表情ごとに先に読み込む
export function preloadTalkImages() {
  for (const emotion of Safety.EMOTIONS) {
    const image = new Image();
    image.onload = () => { talkImageReady[emotion] = true; };
    image.src = `images/${emotion}_talk.png`;
  }
}

// まばたきを始める。止めずに、ずっとくり返す（話しているあいだもまばたきする）
export function startBlinking() {
  scheduleNextBlink();
}

function scheduleNextBlink() {
  const intervalMs = Math.random() * BLINK_INTERVAL_RANGE_MS + BLINK_INTERVAL_MIN_MS;
  setTimeout(() => {
    blink();
    scheduleNextBlink();
  }, intervalMs);
}

function blink() {
  state.isBlinking = true;
  updateFace();
  setTimeout(() => {
    state.isBlinking = false;
    updateFace();
  }, BLINK_MS);
}
