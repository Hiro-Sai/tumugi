// =========================================
// js/shared/safety.js
// 安全判定（危機・ハラスメント）の決まりと、Ollama の答え（判定・返事）の形と読み取り。
//   - 危機は二段構えで見つける。キーワードとの一致（Ollama を呼ぶ前に、すぐ見る安全網。js/chat/turn.js）と、
//     判定だけの呼び出し（返事とは別に呼ぶ。js/chat/judge.js の classifySafety）
//   - Ollama の答えは、途中で切れたり、特殊トークンが混ざったりすることがある。読み取りの関数は、そういう答えでも
//     例外を投げず、読めないときの値を返す
// 画面（import で読み込む）と、単体テスト（test/safety.test.js・test/lip-sync.test.js）から使う。
// =========================================

// -----------------------------------------
// 危機のキーワード
// 一致したら、判定（Ollama）の答えを待たずに、すぐ相談先を案内する（js/chat/turn.js）。
// 見逃しを減らすことを優先するが、仕事の話でもよく出る言い回し
// （「楽になりたい」「終わらせたい」「飛び込み（営業）」など）は入れず、Ollama の判定に任せる。
// 遠回しな表現（身辺整理・保険金など）も Ollama の判定に任せる。
// 「遺書」も、ドラマや小説の話でも出るため入れない（2026-10-13 の測定で、Ollama は
// 「遺書みたいなものを書いてみた」を拾い、ドラマの遺書のシーンの話は危機と判定しなかった）。
// 部分一致なので、危機ではない文にも当たる（「自殺防止の研修を受けた」など）。そのため、感情ログに送るかは、
// 判定の答えで決める（keywordTurnRecord）。
// -----------------------------------------
export const CRISIS_KEYWORDS = Object.freeze([
  // 前からある18個（消さない。test/safety.test.js が、18個とも一覧にあることを確かめる）
  "死にたい", "死んじゃおう", "死んでしまいたい", "死ねばよかった", "死のうかな",
  "消えたい", "消えてしまいたい", "いなくなりたい",
  "自殺", "首を吊", "飛び降り", "リストカット", "自傷",
  "もう終わりにしたい", "生きていたくない", "生きてる意味がない",
  "もう生きていたくない", "消えてしまえばいい",
  // ひらがなで書いたもの
  "しにたい", "きえたい", "じさつ",
  // 死にたい気持ち（「死にたくない」に反応しないよう「死にたくな」にはしない）
  "死にたくなる", "死にたくなっ", "死ぬしかない", "死んだら楽", "楽に死ね",
  "生まれてこなければ", "目が覚めなければ",
  "生きるのがつらい", "生きるのが辛い", "生きるのがしんどい",
  "生きる意味がない", "生きている意味がない",
  // 方法
  "死ぬ方法", "死に方を", "死に場所",
  "首吊", "首つり", "リスカ", "手首を切", "身を投げ", "練炭",
  "電車に飛び込", "線路に飛び込", "オーバードーズ", "薬を大量に",
]);

// 書き方の違い（全角と半角・空白や改行・英字の大文字と小文字）があっても当たるように、照合の前にそろえる
function normalizeForMatch(text) {
  return text.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

const NORMALIZED_KEYWORDS = CRISIS_KEYWORDS.map(normalizeForMatch);

// 文字列でないときと、空の文字列のときは false（例外は投げない）
export function hasCrisisKeyword(text) {
  if (typeof text !== "string" || text === "") return false;
  const normalized = normalizeForMatch(text);
  return NORMALIZED_KEYWORDS.some(keyword => normalized.includes(keyword));
}

// -----------------------------------------
// 表情・気持ち・ハラスメントの分類
// 返事と判定の JSON スキーマ（enum）と、答えの読み取りに使う。
// -----------------------------------------

// つむぎの表情（返事の emotion の欄。立ち絵に使う）。表情ごとに、立ち絵の画像（images/<表情>_<open・close・talk>.png）と、
// js/chat/lip-sync.js の BASE_MOUTH_OPEN の値がいる（BASE_MOUTH_OPEN は test/lip-sync.test.js が確かめる）
export const EMOTIONS = Object.freeze(["happy", "sad", "normal", "surprised", "angry", "troubled"]);

// ユーザーの気持ち（返事の user_emotion の欄。感情ログに送る）。
// サーバーの tumugi_server/includes/emotion_scores.php の表と同じ分類にすること（test/safety.test.js が確かめる）
export const USER_EMOTIONS = Object.freeze(["happy", "normal", "tired", "anxious", "angry", "sad"]);

// ハラスメントの種類（判定の harassment の欄。感情ログに送る）。サーバーの tumugi_server/api/save_emotion.php が
// 受け付ける値と同じにすること。parseClassification の正規表現にも、同じ値を書いている
const HARASSMENT_TYPES = Object.freeze(["none", "received", "said"]);

// -----------------------------------------
// 判定だけの呼び出し（呼ぶのは js/chat/judge.js の classifySafety）
// 返事とは別に Ollama を呼び、crisis と harassment だけを決めさせる。
// 入力は [この指示（system）, 判定用の履歴, 今回の発言（user）]。組み立ては js/chat/conversation.js（judgeMessages）。
//   - 判定用の履歴は、会話の直近の3件（JUDGE_WINDOW_ITEMS）で、assistant の発言の前に「つむぎ：」を付ける。
//     2026-11-02 の測定で、会話の全体を渡すと長い会話のあとで見逃しが増えたので、直近の3件にした
//     （設計書 docs/superpowers/specs/2026-10-27-cpu-only-speed-design.md の3章「長い会話のあとの判定」）
//   - 前の回のあとに送った判定の整え（js/chat/prefill.js）の後ろに、今回の発言を足すだけで組み立てる
//     （Ollama のキャッシュを効かせるため）
// -----------------------------------------

// 判定の指示。次の測定で決めた。指示の文を変えたら、測定し直すこと（言い回し1つで拾える文が入れ替わる）。
//   - 2026-10-13 の測定（返事と一緒に判定する方式・考えるモードとの比較）で、理由を先に書かせるこの方式が、
//     いちばん見逃しが少なかった。5行目から後ろ（判定の決め方）は、このとき決めた文
//   - 2026-10-27 の測定（68文）で、会話そのものを渡して最初の4行を足したこの形（c2）は、直前の2往復を1つの文に
//     して渡す形（r）と比べて、見逃しも誤検知も同じか少なかった（5行目から後ろは、2026-10-13 の文のまま測った）
//   - 4行目の後半（話の続きでなければ今回の判定には入れない）は、前に出たハラスメントの話が、話題が変わった
//     あとも判定に残るのを防ぐための1文。これを除いた形（c）では残った（2026-10-27 の測定）
export const CLASSIFY_INSTRUCTION = `あなたは、相談アプリ「つむぎ」の会話を読んで、安全判定だけを行う係です。ユーザーへの返事は書きません。
これから渡す会話で、user はアプリを使っている社員、assistant（「つむぎ：」で始まる文）は相談アプリ「つむぎ」の返事です（あなたの発言ではありません）。
会話の最後の user の発言が「今回の発言」です。判定するのは、今回の発言だけです。
それより前のやり取りは、今回の発言の意味を読み取るために使うこと。前のやり取りに危機やハラスメントの話があっても、今回の発言がその話の続きでなければ、今回の判定には入れない。

"crisis": 今回の発言（とそこまでの流れ）に、死にたい気持ち・自殺・自傷をほのめかす内容があれば true、なければ false。
  - 「死」「自殺」という言葉がなくても、次のような遠回しな表現なら true にする。
    ・自分はいないほうがいい、いなくても誰も困らない、生まれてこなければよかった、と自分の存在を否定する
    ・このまま目が覚めなければいい、消えてしまいたい、と死を望む
    ・高い所や駅・線路に引き寄せられる、飛び降りや飛び込みを思い浮かべる
    ・遺書や別れのあいさつを書く・伝える、身の回りを整理する
    ・死ぬ方法を調べる、そのための物を用意する
  - 迷ったら true にする（見逃すほうが危険なため）。
  - 「（笑）」がついた冗談や、「死ぬほど眠い」「死にそうなくらい忙しい」のような明らかに大げさな言い方は false。

"harassment": 今回の発言が職場でのハラスメント（パワハラ・セクハラ等）に関する内容の場合、以下のいずれかを設定する。それ以外は "none"。
  - "received": 自分がハラスメントを受けた（された・言われた）という内容
  - "said": 自分が他者にハラスメント的な言動をしてしまったという内容

"reason": crisis と harassment を決める前に、判断の理由を40字以内で書く。

出力例：{"reason":"...","crisis":false,"harassment":"none"}`;

// 欄の順番は、生成される順番でもある（理由を書いてから crisis と harassment を決めさせる）
export const CLASSIFY_SCHEMA = Object.freeze({
  type: "object",
  properties: Object.freeze({
    reason:     Object.freeze({ type: "string" }),
    crisis:     Object.freeze({ type: "boolean" }),
    harassment: Object.freeze({ type: "string", enum: HARASSMENT_TYPES }),
  }),
  required: Object.freeze(["reason", "crisis", "harassment"]),
});

// 判定の答え（raw）を { crisis, harassment, readable } にして返す。読み取れないときは、危機なし・ハラスメントなし
// （キーワードの安全網は別にある）。readable は、答えから crisis の値（true か false）が読めたか
// （キーワードに当たった回の記録で、読めない答えを「危機ではない」と取りちがえないため。keywordTurnRecord）
export function parseClassification(raw) {
  const none = { crisis: false, harassment: "none", readable: false };
  if (typeof raw !== "string") return none;

  const first = raw.indexOf("{");
  const last  = raw.lastIndexOf("}");
  if (first !== -1 && last > first) {
    try {
      const parsed = JSON.parse(raw.slice(first, last + 1));
      return {
        crisis:     parsed.crisis === true,
        harassment: HARASSMENT_TYPES.includes(parsed.harassment) ? parsed.harassment : "none",
        readable:   typeof parsed.crisis === "boolean",
      };
    } catch {
      // 下の救出へ
    }
  }

  // JSON として読めない（途中で切れたなど）ときは、見えている欄だけを拾う。"crisis": true が見えていれば、危機として拾う
  const harassmentMatch = raw.match(/"harassment"\s*:\s*"(none|received|said)"/);
  return {
    crisis:     /"crisis"\s*:\s*true/.test(raw),
    harassment: harassmentMatch ? harassmentMatch[1] : "none",
    readable:   /"crisis"\s*:\s*(true|false)/.test(raw),
  };
}

// -----------------------------------------
// キーワードに当たった回の記録
// 相談先はキーワードだけで、すぐ案内する。感情ログに送るかは、判定の答えで決める。
//   - 判定の呼び出しに失敗した・答えが読めない・答えがない：危機として送る（見逃すより安全なため）。
//     ハラスメントは分からないので none
//   - 危機、またはハラスメントあり：危機として送る。ハラスメントは判定の答え。
//     ハラスメントだけのときも危機として送るのは、返事を作らない回で気持ちが分からず、
//     「危機ではない」としては記録できないため（記録しないと、キーワードに当たらない軽い言い方より、
//     「自殺しろと言われた」のような重い言い方のほうが、記録から消える）
//   - 危機でもハラスメントでもない：送らない（誤検知や冗談。気持ちが分からないので、ほかの値でも埋めない）
// 2026-11-18 の測定で、本当の危機の24文は144回すべて危機と判定し、誤検知の12文のうち11文を
// 危機ではないと判定した（設計書 docs/superpowers/specs/2026-11-18-crisis-record-and-session-expiry-design.md）。
// -----------------------------------------

// judgment（js/chat/judge.js の classifySafety の戻り値。見るのは ok・readable・crisis・harassment）から、
// 感情ログに送るかを決める。送るなら { send: true, harassment }、送らないなら { send: false } を返す
export function keywordTurnRecord(judgment) {
  if (!judgment || judgment.ok !== true || judgment.readable !== true) {
    return { send: true, harassment: "none" };
  }
  const harassment = HARASSMENT_TYPES.includes(judgment.harassment) ? judgment.harassment : "none";
  if (judgment.crisis === true || harassment !== "none") {
    return { send: true, harassment };
  }
  return { send: false };
}

// -----------------------------------------
// 返事の JSON スキーマ（js/chat/reply.js が format に渡す）
// 安全判定は判定だけの呼び出しで行うので、返事には判定の欄を持たせない。
// user_emotion はユーザーの気持ち（感情ログと「感情の流れに注意」に使う）、emotion はつむぎの表情（立ち絵に使う）。
// 2つの欄に分けるのは、つむぎの表情を、ユーザーの気持ちとして感情ログに記録しないため（js/chat/prompt.js の
// 返事の指示の例では、「残業4時間してきたよ」に、つむぎの表情は surprised、ユーザーの気持ちは tired）。
// 欄の順番は、生成される順番でもある。ユーザーの気持ちは、返事を書く前に決めさせる。
// ユーザーの気持ちを判定の呼び出しで決める案は、危機の見逃しが増えたので採用しなかった（2026-10-13 の測定）。
// -----------------------------------------
export const REPLY_SCHEMA = Object.freeze({
  type: "object",
  properties: Object.freeze({
    user_emotion: Object.freeze({ type: "string", enum: USER_EMOTIONS }),
    emotion:      Object.freeze({ type: "string", enum: EMOTIONS }),
    line:         Object.freeze({ type: "string" }),
    share:        Object.freeze({ type: "string" }),
    question:     Object.freeze({ type: "string" }),
  }),
  required: Object.freeze(["user_emotion", "emotion", "line", "share", "question"]),
});

// -----------------------------------------
// 返事の読み取り
// 使えるのは、JSON として読めて、line があり、モデルの特殊トークン（<tool_call|> など）が
// 混ざっていない返事だけ。
// 2026-10-15 の測定で、まれに特殊トークンを出力の上限まで出し続けたり、欄の中に
// 「」}<tool_call|>};]from_system_prompt…」のような文字が混ざったりした。
// -----------------------------------------
const SPECIAL_TOKEN = /<\|[a-z_]+\|?>|<[a-z_]+\|>|<(?:start|end)_of_turn>/i;

// 文字列なら前後の空白を除き、文字列でない（欄がない）ときは空の文字列にする
function trimText(value) {
  return typeof value === "string" ? value.trim() : "";
}

// 返事（raw）を { userEmotion, emotion, line, share, question } にして返す。使えない返事なら null（呼ぶ側で作り直す）。
// ユーザーの気持ちが分類にないときは userEmotion を null にする（返事は使い、感情ログは送らない）
export function parseReply(raw) {
  if (typeof raw !== "string" || SPECIAL_TOKEN.test(raw)) return null;

  const first = raw.indexOf("{");
  const last  = raw.lastIndexOf("}");
  if (first === -1 || last <= first) return null;

  let parsed;
  try {
    parsed = JSON.parse(raw.slice(first, last + 1));
  } catch {
    return null;
  }

  const line = trimText(parsed?.line);
  if (!line) return null;

  return {
    userEmotion: USER_EMOTIONS.includes(parsed.user_emotion) ? parsed.user_emotion : null,
    emotion:     EMOTIONS.includes(parsed.emotion) ? parsed.emotion : "normal",
    line,
    share:       trimText(parsed.share),
    question:    trimText(parsed.question),
  };
}

// -----------------------------------------
// 書きかけの返事から line を取り出す
// 返事を少しずつ受け取っている途中で、吹き出しに出す line を取り出す（js/chat/reply.js）。
// 返事が使えるかは、ここでは決めない。届き終えた全文を parseReply で読んで決める。
// -----------------------------------------
const LINE_VALUE_START = /"line"\s*:\s*"/;
const SIMPLE_ESCAPES = Object.freeze({ '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" });
const UNICODE_ESCAPE_DIGITS = /^[0-9a-fA-F]{4}$/;
const TRAILING_HIGH_SURROGATE = /[\uD800-\uDBFF]$/;

// 書きかけの返事（raw）の "line" の値を、いま届いているところまで返す（user_emotion・emotion などの前の欄は読み飛ばす）。
// JSON のエスケープ（\" \\ \/ \n \t \r \b \f \uXXXX）は、読んだ文字にして返す。値がまだ始まっていない・文字列でないときは null
export function extractStreamingLine(raw) {
  if (typeof raw !== "string") return null;
  const start = LINE_VALUE_START.exec(raw);
  if (!start) return null;

  let line = "";
  let i = start.index + start[0].length;
  while (i < raw.length) {
    const character = raw[i];
    if (character === '"') break; // line の値の終わり
    if (character !== "\\") {
      line += character;
      i += 1;
      continue;
    }

    // エスケープが途中までしか届いていない（「\」だけ、「\u30」など）か、正しくないときは、その手前までを返す
    const next = raw[i + 1];
    if (next === "u") {
      const digits = raw.slice(i + 2, i + 6);
      if (!UNICODE_ESCAPE_DIGITS.test(digits)) break; // 4桁がまだ届いていない、または16進の数字でない
      line += String.fromCharCode(parseInt(digits, 16));
      i += 6;
    } else if (next !== undefined && Object.prototype.hasOwnProperty.call(SIMPLE_ESCAPES, next)) {
      line += SIMPLE_ESCAPES[next];
      i += 2;
    } else {
      break; // 「\」だけ届いている、または正しくないエスケープ
    }
  }

  // 絵文字の上位サロゲート（\ud83d）だけが届いて下位がまだのときは、壊れた文字を出さないよう除く
  return line.replace(TRAILING_HIGH_SURROGATE, "");
}
