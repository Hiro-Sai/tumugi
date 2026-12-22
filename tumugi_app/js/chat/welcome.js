// =========================================
// js/chat/welcome.js
// ログインしてから会話を始めるまで：感情ログの同意の窓、「はじめに」の窓、つむぎからのあいさつ。
//   - 出す順番は、同意の窓（まだ選んでいない社員だけ）→「はじめに」の窓（まだ記憶がない社員だけ）→ あいさつ。
//     どこから始めるかは js/chat/page.js が決める
//   - どちらの窓も、ボタンで選ぶまで閉じない（Esc では閉じない）
//   - 発言を送れるようにするのは、あいさつの所（greetOnLogin）。それまでは js/chat/page.js が止めている（理由はそちら）
// =========================================
import * as Conversation from "./conversation.js";
import * as CurrentConversation from "./current-conversation.js";
import * as DialogFocus from "./dialog-focus.js";
import * as EmotionLog from "./emotion-log.js";
import * as Face from "./face.js";
import * as Input from "./input.js";
import * as Memory from "./memory.js";
import * as Prompt from "./prompt.js";
import * as ReplyDisplay from "./reply-display.js";
import * as Voice from "./voice.js";

// 窓を0.25秒かけて薄くしてから隠す（CSS の fadeIn を逆に流す）
function fadeOutModal(modal) {
  modal.style.animation = "fadeIn 0.25s ease reverse both";
  setTimeout(() => { modal.style.display = "none"; }, 250);
}

// -----------------------------------------
// 感情ログの同意の窓
// -----------------------------------------

// 「送信する」か「送信しない」を選ぶまで閉じないので、Esc では閉じない
export function showNoticeModal() {
  const modal = document.getElementById("noticeModal");
  if (!modal) return;
  modal.style.display = "flex";
  DialogFocus.opened(modal);
}

function hideNoticeModal() {
  const modal = document.getElementById("noticeModal");
  if (!modal) return;
  DialogFocus.closing(modal, Input.focusTextInputWhenReady);
  fadeOutModal(modal);
}

// 「送信する」「送信しない」：選んだ答えを保存して窓を閉じ、記憶がなければ「はじめに」の窓を、あればあいさつを出す
export async function handleNoticeConsent(isConsented) {
  await EmotionLog.setConsentForCurrentEmployee(isConsented);
  hideNoticeModal();

  if (!Memory.hasSavedMemory()) {
    setTimeout(() => showSetupModal(), 300); // 同意の窓が消えきってから（0.25秒）出す
  } else {
    greetOnLogin();
  }
}

// -----------------------------------------
// 「はじめに」の窓
// -----------------------------------------

// 「スキップ」か「会話を始める」を押すまで閉じないので、Esc では閉じない
export function showSetupModal() {
  // 前の記憶を読めなかったときだけ、もう一度聞く理由を出す
  const lostNote = document.getElementById("setupLost");
  if (lostNote) lostNote.hidden = !Memory.isMemoryLost();
  const modal = document.getElementById("setupModal");
  if (!modal) return;
  modal.style.display = "flex";
  DialogFocus.opened(modal);
}

function hideSetupModal() {
  const modal = document.getElementById("setupModal");
  if (!modal) return;
  DialogFocus.closing(modal, Input.focusTextInputWhenReady);
  fadeOutModal(modal);
}

// 「会話を始める」：入れたものを記憶に保存して、あいさつを出す
export function submitSetup() {
  const name  = document.getElementById("setupName")?.value.trim();
  const age   = document.getElementById("setupAge")?.value.trim();
  const hobby = document.getElementById("setupHobby")?.value.trim();
  const mood  = document.getElementById("setupMood")?.value.trim();

  // 何も入力しなくても保存する（記憶が保存されていること＝「はじめに」済み、として扱うため）
  const memory = Memory.loadMemory();
  if (name)  memory["名前"]         = name;
  if (age)   memory["年齢"]         = age;
  if (hobby) memory["趣味・好きなこと"] = hobby;
  if (mood)  memory["最近の気分"]    = mood;
  Memory.saveMemory(memory);

  hideSetupModal();
  greetOnLogin();
}

// 「スキップ」：空のままでも保存して「はじめに」済みにし、あいさつを出す
export function skipSetup() {
  Memory.saveMemory(Memory.loadMemory());
  hideSetupModal();
  greetOnLogin();
}

// -----------------------------------------
// ログインのときのあいさつ
// ログインした直後に1回だけ、つむぎから話しかける（文は js/chat/prompt.js の buildGreeting）。
//   - チャット画面が読み込み直されたときは、main/login-ipc.js の印がもう使われているので出さない
//   - 会話の流れにも入れて、ユーザーの最初の発言が、あいさつへの答えだと分かるようにする
//   - あいさつを出すかどうかによらず、会話を作って先読みする（出さないときは、履歴が空のまま、システムプロンプトだけを読ませる）。
//     先読みは、声を読むのを待たせないよう、待たずに始める
//   - 会話を作ってあいさつを足したら、発言を送れるようにする（出さないときも）。
//     あいさつを読むのは待たない（読んでいるあいだは送れない。js/chat/turn.js の sendTextInput が isSpeaking を見る）
//   - 声の準備（VOICEVOX）がまだのときは、文字だけで出し、準備ができたときに、まだ何も送っていなければ読む
// -----------------------------------------

// 2つの窓のあとに呼ぶ。どちらの窓も要らない社員のときは、js/chat/page.js が呼ぶ
export async function greetOnLogin() {
  let greeting;
  try {
    const shouldGreet = await window.electronAPI.consumeGreeting();
    const conversation = CurrentConversation.ensureConversation();

    greeting = shouldGreet
      ? Prompt.buildGreeting(new Date().getHours(), Memory.loadMemory()["名前"])
      : null;
    if (greeting !== null) Conversation.addGreeting(conversation, greeting);
  } finally {
    // 失敗したときも止めたままにしない（会話は、最初の発言のときに ensureConversation で作られる）
    Input.setButtonBusy(false);
  }

  CurrentConversation.prefetchConversation();

  if (greeting === null) return;

  Face.setEmotion("happy");
  Face.updateFace();
  // 声の準備がまだなら、あいさつは文字だけで出し、準備ができたときに読む（onVoicevoxSettled）
  if (Voice.getVoiceState() === "starting") Voice.setPendingGreeting(greeting);
  await ReplyDisplay.showAndSpeakReply(greeting, "", "");
}
