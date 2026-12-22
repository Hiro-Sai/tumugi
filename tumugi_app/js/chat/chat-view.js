// =========================================
// js/chat/chat-view.js
// チャットの画面に出す、時刻・日付・状態の文・話題の例・入力の文字数。画面には触らない（文字や値を返すだけ）。
// 画面（import で読み込む）と、単体テスト（test/chat-view.test.js）の両方から使う。
// 日付と時刻は、その PC の時刻（ローカル）で扱う。
// =========================================

const WEEKDAYS = Object.freeze(["日", "月", "火", "水", "木", "金", "土"]);

const padTwoDigits = (number) => String(number).padStart(2, "0");

// "18:42"（24時間、ゼロ埋め）
export function formatTime(date) {
  return `${padTwoDigits(date.getHours())}:${padTwoDigits(date.getMinutes())}`;
}

// "11月11日（水）"
export function formatHeaderDate(date) {
  return `${date.getMonth() + 1}月${date.getDate()}日（${WEEKDAYS[date.getDay()]}）`;
}

// "2026-11-11"（日が同じかどうかを比べるための印）
export function dayKey(date) {
  return `${date.getFullYear()}-${padTwoDigits(date.getMonth() + 1)}-${padTwoDigits(date.getDate())}`;
}

// 日の区切りに出す文。同じ日は「今日」、前の日は「昨日」、それ以外は日付
export function dayLabel(date, now) {
  const key = dayKey(date);
  if (key === dayKey(now)) return "今日";
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (key === dayKey(yesterday)) return "昨日";
  return formatHeaderDate(date);
}

// 日の区切りを入れるか。まだ何も出していない（previousKey が null）か、日が変わったとき
export function needsDaySeparator(previousKey, date) {
  return previousKey === null || previousKey === undefined || previousKey !== dayKey(date);
}

// 左の欄の状態の文。話している間は、ほかの状態より優先する。
// isSessionExpired は、ログインの期限が切れて、入力を止めているか（「話を聞いています」のままだと、入力できるように見えるため）
export function statusText({ isBusy, isSpeaking, isSessionExpired = false }) {
  if (isSpeaking) return "話しています";
  if (isSessionExpired) return "ログインを待っています";
  if (isBusy) return "考えています";
  return "話を聞いています";
}

// 話題の例。押すと入力欄に text が入る（送信はしない）
export const STARTERS = Object.freeze([
  Object.freeze({ label: "今日の出来事", text: "今日あったことを聞いてほしい。" }),
  Object.freeze({ label: "仕事の悩み", text: "仕事のことで悩んでいて、話を聞いてほしい。" }),
  Object.freeze({ label: "人間関係",   text: "職場の人間関係のことで、聞いてほしいことがある。" }),
  Object.freeze({ label: "雑談したい", text: "少し雑談に付き合ってほしいな。" }),
]);

// つむぎへの1回の発言の上限（文字）。Gemma 4 では、日本語1文字が約0.53語なので、1000文字は約530語。
// 会話が長くなって要約の直前（最大で約6000語）でも、num_ctx（8192）に収まる。
// 上限がないと、とても長い文を送ったときに、Ollama が、つむぎへの指示まで黙って削ってしまう
// （2026-11-20 に確かめた。2万文字の発言で、指示が消えた）
export const MAX_INPUT_CHARS = 1000;
// 残りの文字数を出し始める残りの数（短い発言のときに、数字が目に入らないように）
const INPUT_COUNT_FROM_REST = 200;

// 発言の文字数。送るときと同じく前後の空白を除き、文字（コードポイント）で数える（絵文字も1文字）
export function inputLength(text) {
  if (typeof text !== "string") return 0;
  return [...text.trim()].length;
}

// 上限を超えているか（超えているあいだは送れない）
export function isInputTooLong(text) {
  return inputLength(text) > MAX_INPUT_CHARS;
}

// 入力欄の下に出す文字数の文。残りが INPUT_COUNT_FROM_REST 以上あるあいだは空
export function inputCountText(text) {
  const rest = MAX_INPUT_CHARS - inputLength(text);
  if (rest < 0) return `${MAX_INPUT_CHARS}文字までです（あと${-rest}文字減らしてください）`;
  if (rest < INPUT_COUNT_FROM_REST) return `残り${rest}文字`;
  return "";
}
