// =========================================
// js/admin/dashboard.js
// 管理者の画面の「集計」のタブ：サーバー（tumugi_server/api/dashboard_data.php）から直近7日間の集計を読み、
// 部署別・新卒の平均スコア（棒グラフと詳しい表）と、全社のハラスメントに関する発言を出す。
//   - 管理者かどうかは、サーバーが確かめる（dashboard_data.php が最初に呼ぶ tumugi_server/includes/admin_guard.php の requireAdmin。
//     トークンが通らなければ 401、在籍の管理者（is_admin かつ is_active）でなければ 403）。401 のときはログアウトし、
//     そのほかの失敗は、タブに知らせの文（サーバーの error の文など）と「再読み込み」を出す（loadDashboard）。
//     この画面で表示を分けているのは、使いやすさのためだけ
//   - 人数が少ないグループを出さないことと、まれな事象を3段階に分けることも、サーバーがする。この画面は、返ってきたものを出すだけ
//   - DB やサーバーから来た文字（部署名・note・error の文）は、必ず Html.escapeHtml を通してから innerHTML に入れる
//     （部署名は、管理者が自由に入れられるため）。棒の幅（DashboardView.barPercent の値）だけは、通さずに style に入れる
//     （0〜100 の数しか返さないため）
//   - 読み込むのは js/admin/page.js で、loadDashboard を window.onload に登録する
// =========================================

import * as Auth from "../shared/auth.js";
import * as DashboardView from "./dashboard-view.js";
import * as Html from "../shared/html.js";

// -----------------------------------------
// 集計を読む
// -----------------------------------------

// 読み直すあいだに出す文（admin-dashboard.html の「集計」のタブの、最初の中身と同じ）
const LOADING_HTML = '<p class="admin-loading">集計を読み込んでいます…</p>';

// 集計を読み、「集計」のタブ（#adminContent）に出す。
// トークンがないときと 401 のときは、ログアウトする（この画面は閉じ、チャットのウィンドウはログインの画面に戻る。
// main/login-ipc.js の logout）。そのほかの失敗は、タブに知らせの文と「再読み込み」を出す（showLoadError）
export async function loadDashboard() {
  const summaryPanel = document.getElementById("adminContent");

  const token = await Auth.requireAuthOrRedirect();
  if (!token) return;

  const res = await window.electronAPI.netServer({
    path: "/dashboard_data.php",
    method: "GET",
    token,
  });

  if (!res.ok) {
    if (res.status === 401) {
      await Auth.logout();
      return;
    }
    const message = res.reason === "connection_refused"
      ? "サーバーに接続できませんでした。サーバーが起動しているか確認してください。"
      : res.data?.error || "集計データを取得できませんでした。";
    showLoadError(summaryPanel, message);
    return;
  }

  renderDashboard(res.data);
}

// 読めなかったときの知らせの文（message）と、その下に「再読み込み」を出す（社員の一覧の「再読み込み」と同じ形）。
// 「再読み込み」を押すと、読み込み中の文に戻して、もう一度読む。押したボタンはそこで消えるので、二重には読まない
function showLoadError(summaryPanel, message) {
  summaryPanel.innerHTML =
    '<div class="admin-error">' +
    `<p role="alert">${Html.escapeHtml(message)}</p>` +
    '<button type="button" class="emp-btn sub admin-retry">再読み込み</button>' +
    "</div>";
  summaryPanel.querySelector(".admin-retry").addEventListener("click", () => {
    summaryPanel.innerHTML = LOADING_HTML;
    loadDashboard();
  });
}

// -----------------------------------------
// HTML を組み立てる
// build で始まる関数は、画面に触らず、作ったもの（HTML の文字か、グループの並び）を返すだけ。タブに入れるのは renderDashboard。
// -----------------------------------------

const SECTION_TITLE_HTML = '<h2 class="admin-section-title">直近7日間の平均ネガティブスコア</h2>';

// ハラスメントに関する発言の、表に出す順番と名前（キーは、サーバーの返事の harassment のキーと同じ）
const HARASSMENT_LABELS = {
  received: "受けたという発言",
  said: "言ってしまったという発言",
};

// サーバーの返事から、「集計」のタブの中身を作り直す
function renderDashboard(dashboardData) {
  const summaryPanel = document.getElementById("adminContent");
  const departments = dashboardData.departments || [];
  const newGrad = dashboardData.new_grad || null;
  const harassment = dashboardData.harassment || {};
  // 返事にないときの 10 は、サーバーの最低人数（tumugi_server/includes/aggregate_rules.php の MIN_DEPT_SIZE）と同じ値
  const minGroupSize = dashboardData.min_dept_size ?? 10;

  const groups = buildGroups(departments, newGrad);
  const leadHtml = buildLeadHtml(minGroupSize);

  if (groups.length === 0) {
    summaryPanel.innerHTML = buildNoGroupsHtml({ dashboardData, leadHtml, harassment, minGroupSize });
    return;
  }

  summaryPanel.innerHTML = buildSummaryHtml({
    leadHtml,
    notesHtml: buildNotesHtml(dashboardData, departments, newGrad),
    barsHtml: groups.map(buildBarHtml).join(""),
    rowsHtml: groups.map(buildGroupRowHtml).join(""),
    harassment,
    minGroupSize,
  });
}

// 部署と新卒（全社）を、1つの並びにする。棒グラフの棒と、詳しい表の行は、この並びの順に作る
function buildGroups(departments, newGrad) {
  const groups = departments.map(department => ({ ...department, isNewGrad: false }));
  if (newGrad) {
    groups.push({
      department: "新卒（全社）",
      avg_score: newGrad.avg_score,
      log_count: newGrad.log_count,
      crisis: newGrad.crisis,
      isNewGrad: true,
    });
  }
  return groups;
}

// 説明の文。出せるグループがないときも出す（なぜ出ないかが分かるように）
function buildLeadHtml(minGroupSize) {
  const minGroupSizeText = Html.escapeHtml(String(minGroupSize));
  return `<p class="lead">数値（0〜100）が大きいほど、ネガティブな感情の記録が多いことを示します。社員ごとの平均値を、グループ単位で平均しています。個人の特定を防ぐため、直近7日間に記録のある社員が${minGroupSizeText}名未満のグループは表示しません。危機的な発言は、該当する社員が${minGroupSizeText}名未満のときは件数を表示せず「あり」とだけ表示します。管理者の記録と、仮のパスワードを変えてから（在籍に戻したとき・管理者の権限を外したときは、そこから）7日間の記録は、集計に入りません。退職した社員の記録は、7日たつまで集計に残ります。</p>`;
}

// 出せるグループが1つもないとき：理由（サーバーの note と new_grad_note）を、1つの面にまとめて出す
function buildNoGroupsHtml({ dashboardData, leadHtml, harassment, minGroupSize }) {
  return `
      ${SECTION_TITLE_HTML}
      ${leadHtml}
      <div class="panel empty">
        <h3>現在、表示できるグループがありません</h3>
        <p>${Html.escapeHtml(dashboardData.note || "現在表示できる部署がありません。")}</p>
        ${dashboardData.new_grad_note ? `<p>${Html.escapeHtml(dashboardData.new_grad_note)}</p>` : ""}
      </div>
      ${buildHarassmentCardHtml(harassment, minGroupSize)}
    `;
}

// 出せるグループがあるとき：知らせ・棒グラフ・詳しい表・ハラスメントの欄
function buildSummaryHtml({ leadHtml, notesHtml, barsHtml, rowsHtml, harassment, minGroupSize }) {
  return `
    ${SECTION_TITLE_HTML}
    ${leadHtml}
    ${notesHtml}
    <div class="panel">
      <h3>部署別・新卒</h3>
      <div class="bars">${barsHtml}</div>
    </div>
    <div class="panel">
      <h3>詳細データ</h3>
      <table>
        <thead>
          <tr>
            <th scope="col">グループ</th>
            <th scope="col" class="n">平均スコア</th>
            <th scope="col" class="n">記録件数</th>
            <th scope="col">危機的な発言</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
    ${buildHarassmentCardHtml(harassment, minGroupSize)}
  `;
}

// 部署と新卒の、片方だけが出せないときの知らせ（サーバーの note・new_grad_note）。
// 両方とも出せないときは、buildNoGroupsHtml の面に出す
function buildNotesHtml(dashboardData, departments, newGrad) {
  return [
    (departments.length === 0 && dashboardData.note) ? `<div class="admin-note">${Html.escapeHtml(dashboardData.note)}</div>` : "",
    (!newGrad && dashboardData.new_grad_note) ? `<div class="admin-note">${Html.escapeHtml(dashboardData.new_grad_note)}</div>` : "",
  ].join("");
}

// 棒グラフの1本。棒の幅は style 属性で決める（admin-dashboard.html の CSP が style-src 'unsafe-inline' で許している）
function buildBarHtml(group) {
  return `
    <span class="bar-name">${Html.escapeHtml(group.department)}</span>
    <div class="track"><div class="fill${group.isNewGrad ? " grad" : ""}" style="width:${DashboardView.barPercent(group.avg_score)}%"></div></div>
    <span class="num">${Html.escapeHtml(DashboardView.scoreText(group.avg_score))}</span>
  `;
}

// 詳しい表の1行（グループ・平均スコア・記録件数・危機的な発言）
function buildGroupRowHtml(group) {
  return `
    <tr>
      <td class="name">${Html.escapeHtml(group.department)}</td>
      <td class="n">${Html.escapeHtml(DashboardView.scoreText(group.avg_score))}</td>
      <td class="n">${Html.escapeHtml(group.log_count ?? 0)}</td>
      <td>${buildRareTagHtml(group.crisis)}</td>
    </tr>
  `;
}

// まれな事象（危機的な発言・ハラスメントに関する発言）の札。3段階の意味と札の文は、
// js/admin/dashboard-view.js の rareEventText。count（件数）と flag_only（「あり（人数は非表示）」）は、目立つ色の札にする。
// 値が返事にないとき（rareEvent が undefined）は、「なし」ではなく「—」の札になる
function buildRareTagHtml(rareEvent) {
  const display = rareEvent?.display;
  const isWarning = display === "count" || display === "flag_only";
  return `<span class="tag${isWarning ? " warn" : ""}">${Html.escapeHtml(DashboardView.rareEventText(display, rareEvent?.count))}</span>`;
}

// ハラスメントに関する発言の欄（全社）。種類ごとの状況は、まれな事象の札で出す
// （3段階の意味は、js/admin/dashboard-view.js の rareEventText）
function buildHarassmentCardHtml(harassment, minGroupSize) {
  const minGroupSizeText = Html.escapeHtml(String(minGroupSize));
  const rowsHtml = Object.keys(HARASSMENT_LABELS).map(key => `
    <tr>
      <td>${Html.escapeHtml(HARASSMENT_LABELS[key])}</td>
      <td>${buildRareTagHtml(harassment[key])}</td>
    </tr>
  `).join("");

  return `
    <div class="panel">
      <h3>ハラスメントに関する発言（全社・直近7日間）</h3>
      <p class="hint">部署別ではなく、全社をまとめて集計しています（部署別に出すと、少人数の部署で個人が特定されるおそれがあるためです）。「受けたという発言」はハラスメントを受けたと述べた件数、「言ってしまったという発言」は自分がハラスメントに当たる言動をしてしまったと述べた件数です。</p>
      <table>
        <thead><tr><th scope="col">種類</th><th scope="col">状況</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <p class="hint">件数は、同じ種類の発言をした社員が${minGroupSizeText}名以上の場合にのみ表示します。${minGroupSizeText}名未満のときは、個人の特定を防ぐため「あり」とだけ表示し、件数は表示しません。</p>
    </div>
  `;
}
