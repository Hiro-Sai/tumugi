// =========================================
// js/login/page.js
// ログインの画面（login.html）の入り口：読み込んだときに動くもの（ボタンとキーの登録、Ollama の先読み）は、ここにだけ置く。
//   - ログインのフォーム（1段目と、仮のパスワードのときの2段目）は js/login/login-form.js にある
// =========================================

import * as LoginForm from "./login-form.js";
import * as Ollama from "../shared/ollama.js";
import * as Safety from "../shared/safety.js";

// -----------------------------------------
// ログイン画面を開いているあいだの先読み
// 社員がログインの情報を打っているあいだに、Ollama にモデルを読み込ませ、安全判定の指示を読ませておく
// （判定の指示は社員によらないので、ログインの前に読ませておける）。ログインのあとの判定でキャッシュが効いたかは
// 記録していないが、効かなくても、モデルの読み込みの分は早くなる（docs/superpowers/specs/2026-10-27-cpu-only-speed-design.md の 4.4 の3）。
//   - 呼ぶ側は待たない（ログインの操作を遅らせない）。待つ長さも付けない（途中で切ると、作業とキャッシュがむだになるため。
//     test/timeouts.test.js が確かめる）
//   - 失敗してもログインも会話もできるので、console.warn だけにして、例外は外に投げない
// -----------------------------------------

async function prefetchOnLoginScreen() {
  try {
    const startedAt = performance.now();
    const res = await window.electronAPI.netOllama({
      path: "/api/chat",
      method: "POST",
      body: Ollama.buildPrefillRequest(
        Ollama.DEFAULT_MODEL,
        [{ role: "system", content: Safety.CLASSIFY_INSTRUCTION }]
      ),
    });
    const wallMs = Math.round(performance.now() - startedAt);
    if (!res.ok) {
      console.warn("[Prefill] 先読み（ログイン画面）に失敗:", res.reason);
      return;
    }
    Ollama.logTimings("先読み（ログイン画面）", res.data, wallMs);
  } catch (err) {
    console.warn("[Prefill] 先読み（ログイン画面）に失敗:", err?.message ?? err);
  }
}

// -----------------------------------------
// ボタンとキーの登録
// CSP（script-src 'self'）で HTML の onclick が動かないため、ここで登録する。
// -----------------------------------------

document.addEventListener("DOMContentLoaded", () => {
  // 1段目（社員IDとパスワードでログインする）
  const loginBtn = document.getElementById("loginSubmitBtn");
  if (loginBtn) {
    loginBtn.addEventListener("click", () => LoginForm.submitLogin());
    // 先読みを始める。待たない（ログインの操作を遅らせない）
    prefetchOnLoginScreen();
  }

  const passwordInput = document.getElementById("loginPassword");
  if (passwordInput) {
    passwordInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        LoginForm.submitLogin();
      }
    });
  }

  // 2段目（新しいパスワードを決める）
  const firstSubmitBtn = document.getElementById("firstPasswordSubmitBtn");
  if (firstSubmitBtn) {
    firstSubmitBtn.addEventListener("click", () => LoginForm.submitPasswordChangeStep());
  }

  const firstCancelBtn = document.getElementById("firstPasswordCancelBtn");
  if (firstCancelBtn) {
    firstCancelBtn.addEventListener("click", () => LoginForm.cancelPasswordChangeStep());
  }

  const firstConfirmInput = document.getElementById("firstConfirmPassword");
  if (firstConfirmInput) {
    firstConfirmInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        LoginForm.submitPasswordChangeStep();
      }
    });
  }
});
