// =========================================
// eslint.config.mjs
// 静的な確かめ（ESLint）の設定（実行：npm run lint。レビューの C5）
//   - 決まりは、ESLint のおすすめ（誤りにつながるものが中心）に、書き方の決まりを2つ足したもの
//       eqeqeq：比べるときは === と !== を使う（== null と != null だけは、null と undefined をまとめて見るために許す）
//       no-var：var を使わない（const と let を使う）
//   - ファイルの種類で、使える名前を分ける
//       main 側（tumugi_app の直下の .js）とテスト（test/）：Node の名前（CommonJS）
//       画面（js/）：ブラウザの名前。ファイルどうしは HTML の <script> で読み込み、名前を分け合う。
//         ほかのファイルの名前を使うときは、使う側の先頭に /* global … */ と書き、
//         ほかのファイルに使わせる名前は、出す側の先頭に /* exported … */ と書く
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
    files: ["*.js", "test/**/*.js"],
    languageOptions: {
      sourceType: "commonjs",
      globals: globals.node,
    },
  },
  {
    // 画面
    files: ["js/**/*.js"],
    languageOptions: {
      sourceType: "script",
      globals: {
        ...globals.browser,
        // テストからも読む部品（chat-view.js など）は、module があれば module.exports で出す（画面では使わない）
        module: "readonly",
      },
    },
  },
];
