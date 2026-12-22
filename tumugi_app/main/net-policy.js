// =========================================
// main/net-policy.js
// アプリの外とのやり取りの決まり：中継先と許すリクエスト、画面側に許す通信、画面の移動先、使ってよいモデル。
//   - 会話などを、PC の外に出さないためのもの。ここは許すかどうかを答えるだけで、実際に断る・止めるのは、呼ぶ側
//   - Electron に依存しない関数だけを置き、main 側のほかのファイルと、テスト（test/net-policy.test.js）から使う
// =========================================
const path = require("path");
const { fileURLToPath } = require("url");

// 表示できる ASCII 文字（! から ~ まで。空白は入らない）だけでできているか。中継するパスと、モデルの名前の確かめに使う
const PRINTABLE_ASCII = /^[\x21-\x7e]+$/;

// -----------------------------------------
// 中継先と、許すリクエスト
// 画面は、直接ネットにつながず、main 側に中継を頼む（main/relay-ipc.js）。中継先は下の3つに決めておき、
// 画面から URL を受け取って中継することは、絶対にしない。画面に悪いスクリプトが入り込んだとき（XSS）に、
// 会話などを外へ送る道になってしまうため。
// -----------------------------------------

// 中継先の、基準の URL。
//   - server は、リポジトリのルートの compose.yaml で起動する API サーバー（ポートを変えるときは、compose.yaml も直す）
//   - localhost と書かずに、IP アドレスを書く。localhost は、先に IPv6（::1）として読まれることがあり、
//     127.0.0.1 でしか待ち受けないサーバー（API サーバーなど）に、つながらないことがあるため
//   - https:// にするとき（サーバーを LAN に置くときなど）は、自己署名証明書だと、Node.js が断って、つながらない。
//     信頼された認証局の証明書を使うか、ほかの対応を考える（まだ決めていない）
const BASE_URLS = Object.freeze({
  ollama:   "http://127.0.0.1:11434",
  voicevox: "http://127.0.0.1:50021",
  server:   "http://127.0.0.1:8080/api",
});

// 許すメソッドとパスの組。query: true の組だけ、「?」以降を付けてよい。
// 使うものだけを書く。Ollama の /api/pull（ネットからモデルを取得する）や /api/delete などを、通さないため。
// 呼ぶ API を足すときは、ここにも足す（ここにないものは断る）
const ALLOWED_REQUESTS = Object.freeze({
  ollama: [
    { method: "POST", path: "/api/chat" },
    { method: "GET",  path: "/api/tags" },
  ],
  voicevox: [
    { method: "POST", path: "/audio_query", query: true },
    { method: "POST", path: "/synthesis",   query: true },
    { method: "GET",  path: "/version" },
  ],
  server: [
    { method: "POST", path: "/login.php" },
    { method: "POST", path: "/save_emotion.php" },
    { method: "GET",  path: "/dashboard_data.php" },
    { method: "POST", path: "/change_password.php" },
    { method: "POST", path: "/logout.php" },
    { method: "GET",  path: "/my_notices.php" },
    { method: "POST", path: "/my_notices_seen.php" },
    { method: "GET",  path: "/admin_employees.php" },
    { method: "POST", path: "/admin_employee_create.php" },
    { method: "POST", path: "/admin_employee_update.php" },
    { method: "POST", path: "/admin_employee_reset.php" },
    { method: "POST", path: "/admin_employee_status.php" },
    { method: "POST", path: "/admin_employee_delete.php" },
  ],
});

// 中継してよければ、つなぐ URL の文字列を返す。だめなら null を返す。
// requestPath と method には、画面から来た値がそのまま入る（文字とは限らない）
function buildRelayUrl(service, requestPath, method) {
  // 先に、中継先の名前とパスの形を確かめる。このあとの一覧との比べと重なるものもあるが、二重の守りなので、減らさない
  if (!Object.prototype.hasOwnProperty.call(BASE_URLS, service)) return null;
  if (typeof requestPath !== "string" || typeof method !== "string") return null;
  if (!PRINTABLE_ASCII.test(requestPath)) return null;
  if (!requestPath.startsWith("/") || requestPath.startsWith("//")) return null;
  if (requestPath.includes("\\") || requestPath.includes("#")) return null;

  const queryIndex = requestPath.indexOf("?");
  const hasQuery = queryIndex !== -1;
  const pathWithoutQuery = hasQuery ? requestPath.slice(0, queryIndex) : requestPath;

  // 一覧の文字と完全に同じパスだけを通す（"/api/../api/chat" や "/api/%2e%2e/api/chat" のように、
  // 正規化すれば同じになる書き方も断る）
  const allowedRequest = ALLOWED_REQUESTS[service].find(
    (request) => request.method === method && request.path === pathWithoutQuery
  );
  if (!allowedRequest) return null;
  if (hasQuery && !allowedRequest.query) return null;

  // 念のため、できた URL の接続先（スキーム・ホスト・ポート）が、基準の URL と同じかも確かめる
  // （基準の URL に "@evil.com/x" のような文字をつなげると、接続先が evil.com に変わることがある）
  const baseUrl = BASE_URLS[service];
  const url = baseUrl + requestPath;
  try {
    if (new URL(url).origin !== new URL(baseUrl).origin) return null;
  } catch {
    return null;
  }
  return url;
}

// -----------------------------------------
// 画面側（HTML）に許す通信
// この PC の中のファイル（file:）、画面の中のデータ（blob:・data:）、開発者ツール（devtools:）だけを許す。
// Ollama や API サーバーには、この PC の中で動いていても、画面から直接はつながせない（上の中継を通す）。
// -----------------------------------------

const LOCAL_PROTOCOLS = new Set(["file:", "blob:", "data:", "devtools:"]);

// url への通信を、画面側に許すか。URL として読めないものは false
function isLocalRequestUrl(url) {
  if (typeof url !== "string") return false;
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return false;
  }
  if (!LOCAL_PROTOCOLS.has(parsedUrl.protocol)) return false;
  if (parsedUrl.protocol === "file:") return isLocalFileUrl(parsedUrl);
  return true;
}

// file: の URL が、この PC の中のファイルを指しているか。
// file://ホスト名/共有名/… の形（UNC。ネットワークの共有フォルダ）は、Windows がネットワークの先まで取りに行くので、断る。
// file://localhost/… は、URL として読んだときにホスト名が空になるので、この PC の中のファイルとして通る
function isLocalFileUrl(parsedUrl) {
  if (parsedUrl.hostname !== "") return false;
  let filePath;
  try {
    filePath = fileURLToPath(parsedUrl);
  } catch {
    return false;
  }
  // 念のため、ホスト名が空でも、共有フォルダのパスの形（\\ か // で始まる）なら断る
  return !filePath.startsWith("\\\\") && !filePath.startsWith("//");
}

// -----------------------------------------
// 画面の移動先
// 移ってよいのは、アプリのフォルダの中の HTML だけ。IPC の送り主が、アプリの画面かを確かめるのにも使う
// （main/ipc-guard.js の isTrustedSender）ので、ここをゆるめると、IPC の守りもゆるむ。
// -----------------------------------------

// url が、appDir（アプリのフォルダ）の中の .html のファイルを指しているか。URL として読めないものは false
function isAllowedNavigation(url, appDir) {
  if (typeof url !== "string" || typeof appDir !== "string") return false;

  let filePath;
  try {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol !== "file:") return false;
    filePath = fileURLToPath(parsedUrl);
  } catch {
    return false;
  }

  // 中にあるかは、appDir から見たパスで確かめる。外にあると ".." で始まり、Windows でドライブが違うと絶対パスになる。
  // 文字の前半だけを比べると、名前の前半が同じ別のフォルダ（tumugi_app2 など）まで通ってしまう
  const relativePath = path.relative(appDir, filePath);
  if (relativePath === "" || path.isAbsolute(relativePath)) return false;
  if (relativePath.split(path.sep)[0] === "..") return false;
  return relativePath.toLowerCase().endsWith(".html");
}

// -----------------------------------------
// 使ってよいモデル
// Ollama の cloud モデル（名前が「-cloud」か「:cloud」で終わる。例：gpt-oss:120b-cloud）は、断る。
// Ollama にサインインしていると、ollama.com のサーバーで動き、会話が PC の外に出るため。
// ここで見るのは名前だけなので、README（「セキュリティ上の前提」）で、Ollama にサインインしないことと、cloud の機能を切ることも頼んでいる。
// -----------------------------------------

const CLOUD_MODEL_PATTERN = /(^|[:-])cloud$/i;

// 会話を渡してよいモデルの名前か。文字でないものと、空白などが入った名前も断る
// （後ろに空白が付くと、cloud モデルの名前の形に当たらなくなるため）
function isAllowedOllamaModel(model) {
  if (typeof model !== "string") return false;
  if (!PRINTABLE_ASCII.test(model)) return false;
  return !CLOUD_MODEL_PATTERN.test(model);
}

module.exports = { buildRelayUrl, isLocalRequestUrl, isAllowedNavigation, isAllowedOllamaModel };
