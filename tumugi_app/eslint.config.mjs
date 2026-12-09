// =========================================
// eslint.config.mjs
// 静的な確かめ（ESLint）の設定（実行：npm run lint。レビューの C5）
//   - 決まりは、ESLint のおすすめ（誤りにつながるものが中心）に、書き方の決まりを2つ足したもの
//       eqeqeq：比べるときは === と !== を使う（== null と != null だけは、null と undefined をまとめて見るために許す）
//       no-var：var を使わない（const と let を使う）
//   - ファイルの種類で、使える名前を分ける
//       main 側（tumugi_app の直下の .js）とテスト（test/・test-helpers/）：Node の名前（CommonJS）
//       画面（js/）：ブラウザの名前。ES モジュールで、ファイルどうしは import と export でつなぐ
//         （js/package.json の "type": "module"。書き方の決まりは、リポジトリの docs/coding-rules.md の3章）
//   - 配る形の出力（dist/）は見ない（node_modules は、ESLint が初めから見ない）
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
    // main 側とテスト
    files: ["*.js", "test/**/*.js", "test-helpers/**/*.js"],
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
