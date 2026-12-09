// =========================================
// js/chat/notices.js
// 本人あての知らせ：管理者が所属などを変えたときにサーバーが残す知らせを、本人に見せる（my_notices.php・my_notices_seen.php）。
//   - ログインのあとに、まだ確認していないものを、会話の欄の上の面に出す。「確認」を押すと、確認したことをサーバーに記録する
//   - 設定の窓には、直近90日分の履歴を出す（確認したものも、まだのものも）
//   - 文は js/chat/notice-view.js が作る。画面には必ず textContent で入れる（部署名は管理者が自由に入れられるため）
//   - 読みこみに失敗しても、チャットの準備は止めない（呼ぶ側は await しない）
//   - 展示モードでは API を呼ばず、面を出さない（展示モードか確かめられないときも、展示モードとして扱う）。
//     設定の窓の履歴の欄は、js/chat/settings-dialog.js が隠す
// =========================================
import * as Auth from "../shared/auth.js";
import * as NoticeView from "./notice-view.js";

let noticeUpToId = null;      // 面に並べた中で、いちばん大きい id（「確認」で送る）
let historyLoadNumber = 0;    // 履歴の読みこみの番号（古い返事で上書きしないため）

// -----------------------------------------
// サーバーから読む・画面に並べる
// -----------------------------------------

// 自分の知らせを読む。読めなければ null（401 のときも、ここでは何もしない）
async function fetchMyNotices() {
  const token = await Auth.getStoredToken();
  if (!token) return null;
  const res = await window.electronAPI.netServer({ path: "/my_notices.php", method: "GET", token });
  if (!res.ok || !Array.isArray(res.data?.notices)) return null;
  return res.data.notices;
}

// 一覧（ul）を、知らせの文で並べ直す。順番は、渡された順のまま
function renderNoticeItems(list, notices) {
  if (!list) return;
  const items = notices.map((notice) => {
    const li = document.createElement("li");
    li.textContent = NoticeView.noticeText(notice);
    return li;
  });
  list.replaceChildren(...items);
}

// -----------------------------------------
// 会話の欄の上の面（まだ確認していない知らせ）
// -----------------------------------------

function showNoticePanel(isVisible) {
  const panel = document.getElementById("noticePanel");
  if (panel) panel.hidden = !isVisible;
}

function showNoticeConfirmError(message) {
  const el = document.getElementById("noticeConfirmError");
  if (el) el.textContent = message;
}

// ログインのあとに呼ぶ。まだ確認していない知らせがあれば、面に並べて出す。
// 読めないときは何も出さない（console に書くだけ）
export async function loadNoticePanel() {
  try {
    const isExhibit = await window.electronAPI.isExhibitMode().catch(() => true);
    if (isExhibit) {
      showNoticePanel(false);
      return;
    }
    const notices = await fetchMyNotices();
    if (!notices) return;
    const unseenNotices = notices.filter((notice) => !notice.seen);
    if (unseenNotices.length === 0) {
      showNoticePanel(false);
      return;
    }
    noticeUpToId = Math.max(...unseenNotices.map((notice) => Number(notice.id)));
    renderNoticeItems(document.getElementById("noticeList"), unseenNotices);
    showNoticeConfirmError("");
    showNoticePanel(true);
  } catch (err) {
    console.warn("[Notice] 知らせを読みこめませんでした:", err.message);
  }
}

// 「確認」：並べた中でいちばん大きい id まで、確認したことをサーバーに記録する。
// 返事が来るまでボタンを押せなくする。失敗したら、面は出したまま、理由を横に出す
export async function confirmNotices() {
  if (noticeUpToId === null) return;
  const btn = document.getElementById("noticeConfirmBtn");
  if (btn) btn.disabled = true;
  showNoticeConfirmError("");
  try {
    const token = await Auth.getStoredToken();
    if (!token) {
      await Auth.logout();
      return;
    }
    const res = await window.electronAPI.netServer({
      path: "/my_notices_seen.php",
      method: "POST",
      body: { up_to_id: noticeUpToId },
      token,
    });
    if (!res.ok) {
      if (res.status === 401) {
        await Auth.logout();
        return;
      }
      showNoticeConfirmError("確認を記録できませんでした");
      return;
    }
    noticeUpToId = null;
    renderNoticeItems(document.getElementById("noticeList"), []);
    showNoticePanel(false);
  } catch (err) {
    console.warn("[Notice] 確認を記録できませんでした:", err.message);
    showNoticeConfirmError("確認を記録できませんでした");
  } finally {
    if (btn) btn.disabled = false;
  }
}

// -----------------------------------------
// 設定の窓の履歴
// -----------------------------------------

// 一覧の下の一言（「変更の履歴はありません」など）。空の文のときは隠す
function showHistoryMessage(message) {
  const el = document.getElementById("noticeHistoryEmpty");
  if (!el) return;
  el.textContent = message;
  el.hidden = message === "";
}

// 窓を開くたびに読み直す（確認したものも、まだのものも、新しい順に並べる）。面には触らない
export async function refreshNoticeHistory() {
  const loadNumber = ++historyLoadNumber;
  const historyList = document.getElementById("noticeHistoryList");
  renderNoticeItems(historyList, []);
  showHistoryMessage("");
  try {
    const notices = await fetchMyNotices();
    if (loadNumber !== historyLoadNumber) return;
    if (!notices) {
      showHistoryMessage("履歴を読みこめませんでした");
      return;
    }
    renderNoticeItems(historyList, notices);
    showHistoryMessage(notices.length === 0 ? "変更の履歴はありません" : "");
  } catch (err) {
    if (loadNumber !== historyLoadNumber) return;
    console.warn("[Notice] 履歴を読みこめませんでした:", err.message);
    showHistoryMessage("履歴を読みこめませんでした");
  }
}

// -----------------------------------------
// ログアウト
// -----------------------------------------

// 面と履歴の中身を空にして隠す（次にログインした人に、前の人の知らせが見えないように）。
// 読みこみの途中の履歴は、番号を進めて、返事が来ても並べないようにする
function clearNotices() {
  noticeUpToId = null;
  historyLoadNumber++;
  renderNoticeItems(document.getElementById("noticeList"), []);
  renderNoticeItems(document.getElementById("noticeHistoryList"), []);
  showHistoryMessage("");
  showNoticeConfirmError("");
  showNoticePanel(false);
}

export async function logoutAndClearNotices() {
  clearNotices();
  await Auth.logout();
}
