// =========================================
// main/app-dir.js
// アプリのフォルダ（main.js・preload.js と HTML があるところ）の道。
// main/ の中のファイルの __dirname は main/ を指すので、1つ上のフォルダを、ここで1か所に決めておく。
// =========================================
const path = require("path");

const APP_DIR = path.join(__dirname, "..");

module.exports = { APP_DIR };
