// =========================================
// test/login-form.test.js
// js/login/login-form.js のテスト：ログインの返事を待つあいだに、もう一度送らないこと（実行：npm test）
// 画面の部品と通信は、submitLogin が使うものだけの偽物を用意する。
// =========================================

const test   = require("node:test");
const assert = require("node:assert/strict");

const { submitLogin } = require("../js/login/login-form");

// ログインの画面の偽物を用意し、画面の部品と、サーバーに送ったものの一覧を返す。
// 送ったものは、テストが reply(返事) を呼ぶまで、返事を待つ
function setUpLoginScreen() {
  const elements = {
    loginEmployeeCode: { value: "E001" },
    loginPassword: { value: "test-password" },
    loginError: { textContent: "" },
    loginSubmitBtn: { disabled: false, textContent: "ログイン" },
  };
  const requests = [];
  globalThis.document = { getElementById: (id) => elements[id] ?? null };
  globalThis.window = {
    electronAPI: {
      netServer: (options) => new Promise((resolve) => requests.push({ options, reply: resolve })),
    },
  };
  return { elements, requests };
}

test("ログイン：返事を待つあいだに、もう一度 Enter を押しても、1回しか送らない", async () => {
  const { elements, requests } = setUpLoginScreen();
  const failedReply = { ok: false, status: 401, data: { error: "ログインできませんでした（テスト）" } };

  // Enter は、ボタンを押せなくしているあいだも届く（js/login/page.js が、パスワードの欄で受けるため）
  const firstSubmit = submitLogin();
  const secondSubmit = submitLogin();
  assert.equal(requests.length, 1);

  requests[0].reply(failedReply);
  await Promise.all([firstSubmit, secondSubmit]);
  assert.equal(elements.loginError.textContent, failedReply.data.error);

  // 返事が来たあとは、もう一度送れる
  const thirdSubmit = submitLogin();
  assert.equal(requests.length, 2);
  requests[1].reply(failedReply);
  await thirdSubmit;
});
