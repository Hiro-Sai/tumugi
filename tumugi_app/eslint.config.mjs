// =========================================
// eslint.config.mjs
// コードを動かさずに誤りを見つける道具（ESLint）の設定（実行：npm run lint）。
//   - 決まりは、ESLint のおすすめ（誤りにつながるものが中心）に、書き方の決まりを2つ足したもの
//       eqeqeq：比べるときは === と !== を使う（== null と != null だけは、null と undefined をまとめて見るために許す）
//       no-var：var を使わない（const と let を使う）
//   - ファイルの種類で、使える名前（グローバル変数）と、ファイルどうしのつなぎ方が違う
//       main 側（tumugi_app の直下の .js と main/）とテスト（test/・test-helpers/）：Node の名前。require でつなぐ
//       画面（js/）：ブラウザの名前。import と export でつなぐ（js/package.json の "type": "module"）
//   - 配る形の出力（dist/）は見ない（node_modules は、ESLint が初めから見ない）
// 書き方の決まりの全体は、リポジトリの docs/coding-rules.md にある。
// =========================================
import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["dist/"] },
  js.configs.recommended,
  {
    rules: {
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-var": "error",
    },
  },
  {
    // main 側とテスト（CommonJS）
    files: ["*.js", "main/**/*.js", "test/**/*.js", "test-helpers/**/*.js"],
    languageOptions: {
      sourceType: "commonjs",
      globals: globals.node,
    },
  },
  {
    // 画面（ES モジュール）
    files: ["js/**/*.js"],
    languageOptions: {
      sourceType: "module",
      globals: globals.browser,
    },
  },
];
