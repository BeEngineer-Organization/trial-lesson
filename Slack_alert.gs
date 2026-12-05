/**
 * Slack通知（無料体験の申込）
 *
 * スクリプト プロパティ:
 *   SLACK_MODE           test | prod | off（未設定のときは test）
 *   SLACK_TEST_BOT_TOKEN Test_BeEngineer_Contact の Bot User OAuth Token
 *   SLACK_PROD_BOT_TOKEN BeEngineer_Contact の Bot User OAuth Token
 * 本番へ切り替えるときは SLACK_MODE を prod にするだけでよい（再デプロイ不要）。
 */
var SLACK_CHANNELS = {
  test: "C0739EYTLL9", // #2_beengineer_テストweb通知（Bot: Test_BeEngineer_Contact）
  prod: "C071M097HFY"  // #社外_wao_been_web通知（Bot: BeEngineer_Contact）
};
var SLACK_TOKEN_KEYS = {
  test: "SLACK_TEST_BOT_TOKEN",
  prod: "SLACK_PROD_BOT_TOKEN"
};

function slackMode_() {
  var mode = PropertiesService.getScriptProperties().getProperty("SLACK_MODE") || "test";
  return String(mode).trim().toLowerCase();
}

function notifySlack_(text) {
  try {
    var mode = slackMode_();
    if (mode === "off") return { ok: false, error: "off" };
    var channel = SLACK_CHANNELS[mode];
    var token = PropertiesService.getScriptProperties().getProperty(SLACK_TOKEN_KEYS[mode] || "");
    if (!channel || !token) {
      console.warn("Slack通知: 設定が足りません（SLACK_MODE=" + mode + "）");
      return { ok: false, error: "config" };
    }
    var res = UrlFetchApp.fetch("https://slack.com/api/chat.postMessage", {
      method: "post",
      contentType: "application/json; charset=utf-8",
      headers: { Authorization: "Bearer " + token },
      payload: JSON.stringify({ channel: channel, text: text }),
      muteHttpExceptions: true
    });
    var body = JSON.parse(res.getContentText());
    if (!body.ok) console.error("Slack通知失敗: " + body.error);
    return { ok: body.ok === true, error: body.error || "" };
  } catch (e) {
    console.error("Slack通知エラー: " + e);
    return { ok: false, error: String(e) };
  }
}

/** 申込者が入力した文字の & < > をそのまま表示させる（勝手なメンションやリンクを防ぐ） */
function slackEscape_(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * 申込通知の本文を作る
 * app = { source: "LINE" | "メール", campus, name, grade, school,
 *         courses: [{ title, datetime }], footer }
 */
function buildApplicationMessage_(app) {
  var line = "----------------------------------";
  var prefix = slackMode_() === "prod" ? "" : "【テスト】";
  var lines = [
    "<!channel>",
    "*" + prefix + app.source + "からの体験会申し込み*",
    line,
    "• *校舎:* " + slackEscape_(app.campus)
  ];
  (app.courses.length ? app.courses : [{ title: "", datetime: "" }]).forEach(function(c) {
    lines.push("• *日程:* " + slackEscape_(c.datetime) + " " + slackEscape_(c.title));
  });
  lines.push(
    "• *氏名:* " + slackEscape_(app.name),
    "• *学年:* " + slackEscape_(app.grade),
    "• *学校名:* " + slackEscape_(app.school),
    line,
    app.footer
  );
  return lines.join("\n");
}

/** LINE申込の通知。data は doPost で受け取った申込内容 */
function notifyLineApplication_(data) {
  try {
    var c = splitCourseLines(data.courseTitles, data.courseDatetimes, data.courses);
    var n = Math.max(c.titles.length, c.datetimes.length);
    var courses = [];
    for (var i = 0; i < n; i++) {
      courses.push({ title: c.titles[i] || "", datetime: c.datetimes[i] || "" });
    }
    notifySlack_(buildApplicationMessage_({
      source: "LINE",
      campus: data.campus,
      name: data.name,
      grade: data.grade,
      school: data.school,
      courses: courses,
      footer: "校舎の担当者は、校舎のLINEを確認して、メッセージを受け取っていればそこからやりとりしてください。校舎LINEに来ていない場合は申し込みLINEよりやり取りをしてください。"
    }));
  } catch (e) {
    console.error("Slack通知エラー: " + e);
  }
}

/** エディタから実行する動作確認用（シートには書き込まない） */
function sendSlackTestNotification() {
  var result = notifySlack_(buildApplicationMessage_({
    source: "LINE",
    campus: "梅田校",
    name: "テスト太郎",
    grade: "新中学1年",
    school: "テスト中学校",
    courses: [{ title: "無料体験（動作確認）", datetime: "1月1日(木) 10:00〜" }],
    footer: "これは動作確認用の通知です。"
  }));
  Logger.log(JSON.stringify(result));
}
