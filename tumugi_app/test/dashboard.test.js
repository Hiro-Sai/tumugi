// =========================================
// test/dashboard.test.js
// js/admin/dashboard.js のテスト（実行：npm test）
//   - 危機的な発言・ハラスメントの値が返事にないときに、「なし」と出さないこと
//   - 集計を読めなかったときに、知らせの下に「再読み込み」を出し、押すと読み直すこと
// 画面・保存・通信は、loadDashboard が使うものだけの偽物を用意する。
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const { loadDashboard } = require("../js/admin/dashboard");

// 「集計」のタブ（summaryPanel）と、ログインの情報・サーバーへの問い合わせ（netServer）の偽物を置く
function setUpFakes(summaryPanel, netServer) {
  const fakeLogin = "test-login";   // 偽のトークンの値
  const session = {
    auth_token: fakeLogin,
    auth_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  };
  globalThis.document = { getElementById: () => summaryPanel };
  globalThis.window = {
    electronAPI: {
      storeGet: async (key) => session[key],
      netServer,
    },
  };
}

// サーバーの返事が dashboardData のときの、「集計」のタブの札の文を、出ている順に返す
async function shownTagTexts(dashboardData) {
  const summaryPanel = { innerHTML: "" };
  setUpFakes(summaryPanel, async () => ({ ok: true, status: 200, data: dashboardData }));
  await loadDashboard();
  return [...summaryPanel.innerHTML.matchAll(/<span class="tag[^"]*">([^<]*)<\/span>/g)].map((match) => match[1]);
}

// 「再読み込み」を押せる、「集計」のタブの偽物。入れた HTML は読まないので、querySelector は、
// 「再読み込み」のボタン（.admin-retry）を探されたときだけ、押したときの動きを受け取る偽物のボタンを返す
function fakePanelWithRetry() {
  const panel = {
    innerHTML: "",
    pressRetry: null,   // 「再読み込み」に登録された、押したときの動き
    querySelector: (selector) => (selector === ".admin-retry"
      ? { addEventListener: (type, onClick) => { if (type === "click") panel.pressRetry = onClick; } }
      : null),
  };
  return panel;
}

test("集計：危機的な発言・ハラスメントの値が返事にないときは、「なし」ではなく「—」を出す", async () => {
  const department = { department: "営業部", avg_score: "38.2", log_count: 40 };
  const none = { display: "none" };

  // 札は、部署の危機的な発言、ハラスメントの「受けた」「言ってしまった」の順
  assert.deepEqual(await shownTagTexts({ departments: [department] }), ["—", "—", "—"]);
  assert.deepEqual(
    await shownTagTexts({ departments: [{ ...department, crisis: none }], harassment: { received: none } }),
    ["なし", "なし", "—"]
  );
  // サーバーが「なし」と返したときは、「なし」のまま
  assert.deepEqual(
    await shownTagTexts({ departments: [{ ...department, crisis: none }], harassment: { received: none, said: none } }),
    ["なし", "なし", "なし"]
  );
});

test("集計：読めなかったときは、知らせの下に「再読み込み」を出し、押すと読み直す", async () => {
  // 1回目はサーバーにつながらず、2回目は集計が返る
  const answers = [
    { ok: false, reason: "connection_refused" },
    { ok: true, status: 200, data: { departments: [{ department: "営業部", avg_score: "38.2", log_count: 40 }] } },
  ];
  const summaryPanel = fakePanelWithRetry();
  setUpFakes(summaryPanel, async () => answers.shift());

  await loadDashboard();
  assert.match(summaryPanel.innerHTML, /サーバーに接続できませんでした。サーバーが起動しているか確認してください。/);
  assert.match(summaryPanel.innerHTML, /<button [^>]*class="[^"]*\badmin-retry\b[^"]*"[^>]*>再読み込み<\/button>/);

  // 押すと、すぐ「読み込んでいます」に戻す。読み終えたら集計を出し、「再読み込み」は消える
  summaryPanel.pressRetry();
  assert.match(summaryPanel.innerHTML, /集計を読み込んでいます…/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(answers.length, 0);
  assert.match(summaryPanel.innerHTML, /営業部/);
  assert.doesNotMatch(summaryPanel.innerHTML, /再読み込み/);
});
