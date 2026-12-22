// =========================================
// main/windows.js
// チャットと管理者ダッシュボードの、2つのウィンドウ。
//   - ログインの画面は、チャットと同じウィンドウに出す
//   - ダッシュボードは、チャットとは別のウィンドウで開く。同じウィンドウでページを移ると、チャットの画面が作り直されて、
//     会話が消えるため
//   - 2つは独立したウィンドウにする（親子にもモーダルにもしない）。集計を見ながら、チャットも操作できるように。
//     親子にすると、Windows ではダッシュボードがいつもチャットの手前に出て、重なった所のチャットが見えなくなる
// =========================================
const path = require("path");
const { BrowserWindow, Menu } = require("electron");

const { APP_DIR } = require("./app-dir");
const { onIpc } = require("./ipc-register");
const { WEB_PREFERENCES, hardenWindow } = require("./screen-guard");

// どちらのウィンドウにも付ける設定（webPreferences は、ウィンドウごとに写しを渡すので、下でそれぞれに書く）
const COMMON_OPTIONS = Object.freeze({
  minWidth: 800,
  minHeight: 560,
  title: "つむぎ",
  icon: path.join(APP_DIR, "images", "icon.ico"),
  backgroundColor: "#090704",
});
// ダッシュボードを開くとき、チャットから右下にずらす幅
const ADMIN_WINDOW_OFFSET_PX = 32;

// 開いていないときは null
let mainWindow = null;  // ログインの画面とチャット
let adminWindow = null; // 管理者ダッシュボード

// -----------------------------------------
// ログインの画面とチャット
// -----------------------------------------

// ウィンドウを作って、ログインの画面を開く
function createMainWindow() {
  mainWindow = new BrowserWindow({
    ...COMMON_OPTIONS,
    width: 1100,
    height: 720,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    webPreferences: { ...WEB_PREFERENCES },
  });

  Menu.setApplicationMenu(null);
  mainWindow.loadFile("login.html");

  // 開発者ツールを開く行（消さずに残しておく）。メニューを消していて Ctrl+Shift+I では開けないので、
  // 確かめるときだけ次の行のコメントを外し、終わったら戻す（README の「CPU だけの PC をまねて確かめるとき」）
  //mainWindow.webContents.openDevTools();

  hardenWindow(mainWindow);

  mainWindow.on("closed", () => {
    mainWindow = null;
    // 独立したウィンドウなので、チャットを閉じただけでは、ダッシュボードが残ってしまう
    closeAdminWindow();
  });
}

function showChatPage() {
  if (mainWindow) mainWindow.loadFile("index.html");
}

function showLoginPage() {
  if (mainWindow) mainWindow.loadFile("login.html");
}

// 最小化していれば戻して、前に出す
function focusMainWindow() {
  if (!mainWindow) return; // mac で、ウィンドウを全部閉じたあとなど（Dock から開き直せる）
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

// -----------------------------------------
// 管理者ダッシュボード
// 閉じるのは、「チャットに戻る」か × を押したとき、チャットを閉じたとき、ログアウトしたとき（main/login-ipc.js）。
// 見せてよい社員かは、集計や社員の一覧を返すサーバーが、頼みのたびに DB で確かめる（ここは開くだけ）。
// -----------------------------------------

// ダッシュボードを開く。もう開いていれば、前に出すだけにする
function openAdminWindow(sender) {
  // チャットのウィンドウから頼まれたときだけ開く
  if (!mainWindow || sender !== mainWindow.webContents) return;
  if (adminWindow) {
    adminWindow.focus();
    return;
  }

  // チャットと同じ大きさで、少し右下にずらして開く（チャットが下にあると分かるように）
  const bounds = mainWindow.getBounds();
  adminWindow = new BrowserWindow({
    ...COMMON_OPTIONS,
    x: bounds.x + ADMIN_WINDOW_OFFSET_PX,
    y: bounds.y + ADMIN_WINDOW_OFFSET_PX,
    width: bounds.width,
    height: bounds.height,
    webPreferences: { ...WEB_PREFERENCES },
  });

  hardenWindow(adminWindow);
  adminWindow.loadFile("admin-dashboard.html");

  adminWindow.on("closed", () => {
    adminWindow = null;
  });
}

function closeAdminWindow() {
  if (adminWindow) adminWindow.close();
}

function registerWindowIpc() {
  onIpc("admin:open", (event) => openAdminWindow(event.sender));
}

module.exports = {
  createMainWindow,
  showChatPage,
  showLoginPage,
  focusMainWindow,
  closeAdminWindow,
  registerWindowIpc,
};
