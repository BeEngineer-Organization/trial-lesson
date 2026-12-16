// データ保存処理
// 保存先シート: LINE申込
// 列: 送信日時, 新学年, 校舎, 講座名, 日時, 参加者氏名, 学校名, 電話番号, LINE表示名
// 複数講座は講座ごとに1行とし、申込者情報は各行へ同じ内容を保存する。
//
// トーク以外（リッチメニューなど）から開いた申込を、公式アカウントから本人のLINEへ送るには
// スクリプト プロパティ LINE_CHANNEL_ACCESS_TOKEN にチャネルアクセストークンを設定する。
// 友だち追加時のカードのボタンは、このLIFFを開く。
//
// 定員（残席）の管理:
// 申込の保存は、メールフォームのApps Scriptに頼んで「残席の確認→LINE申込シートへの書き込み」を
// 1か所でまとめて行う（メールとLINEで同時に最後の1席を取り合っても、定員を超えないため）。
// スクリプト プロパティ:
//   MAIL_GAS_URL      メールフォームのウェブアプリURL（.../exec）
//   SEAT_GATE_SECRET  メールフォーム側と同じ合言葉（任意の長い文字列）
// 未設定、またはメールフォーム側に届かないときは、これまでどおりこのスクリプトで直接保存する。
var LIFF_URL = "https://liff.line.me/2011967447-JLPxTrfL";
var CLOSE_DAYS_BEFORE = 2;
var SINGLE_CHOICE_MINUTES = 60;
var HEADERS = ["送信日時", "新学年", "校舎", "講座名", "日時", "参加者氏名", "学校名", "電話番号", "LINE表示名"];

function doGet(e) {
  if (e && e.parameter && e.parameter.webhook === "1") {
    var last = PropertiesService.getScriptProperties().getProperty("LAST_WEBHOOK") || "";
    return ContentService.createTextOutput(last || "{\"status\":\"none\"}")
      .setMimeType(ContentService.MimeType.JSON);
  }
  if (e && e.parameter && e.parameter.seats === "1") {
    return ContentService.createTextOutput(JSON.stringify(seatStatus()))
      .setMimeType(ContentService.MimeType.JSON);
  }
  if (e && e.parameter && e.parameter.botinfo === "1") {
    return ContentService.createTextOutput(JSON.stringify(lineBotInfo()))
      .setMimeType(ContentService.MimeType.JSON);
  }
  if (!e || !e.parameter || !e.parameter.payload) {
    reformatCourseColumn();
    return ContentService.createTextOutput(JSON.stringify({ status: "success", version: 8 }))
      .setMimeType(ContentService.MimeType.JSON);
  }
  var callback = "callback";
  if (e && e.parameter && /^[A-Za-z0-9_]+$/.test(e.parameter.callback || "")) {
    callback = e.parameter.callback;
  }
  var result;
  try {
    var data = JSON.parse((e && e.parameter && e.parameter.payload) || "{}");
    result = handleRequest(data);
  } catch (error) {
    result = { status: "error", lineSent: false, message: "送信できませんでした。もう一度お試しください。" };
  }
  return ContentService
    .createTextOutput(callback + "(" + JSON.stringify(result) + ")")
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    if (data && Array.isArray(data.events)) {
      handleLineWebhook(data);
      return HtmlService.createHtmlOutput("OK");
    }
    var result = handleRequest(data);
    return ContentService.createTextOutput(JSON.stringify(result))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (error) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      lineSent: false,
      message: "送信できませんでした。もう一度お試しください。"
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

function handleRequest(data) {
  if (data && data.action === "push") {
    var push = pushLineMessage(data.userId, data.messageText, data.flexMessage);
    return { status: "success", lineSent: push.ok, message: push.ok ? "" : push.message };
  }
  return saveApplication(data);
}

function saveApplication(data) {
  if (!data || !data.name || !data.campus) {
    return { status: "error", lineSent: false, message: "申込内容が不足しているため、保存できませんでした。" };
  }
  var closed = closedCourses(data);
  if (closed.length > 0) {
    return {
      status: "error",
      lineSent: false,
      message: closed.map(function(course) { return "「" + course + "」"; }).join("、") + "は、開催2日前のため申込受付を終了しました。"
    };
  }
  var duplicated = duplicatedSingleCourses(data);
  if (duplicated.length > 0) {
    return {
      status: "error",
      lineSent: false,
      message: duplicated.map(function(title) { return "「" + title + "」"; }).join("、") + "は、1つの日程・時間帯だけ選んでください。"
    };
  }
  if (!data.lineName && data.userId) {
    data.lineName = getLineDisplayName(data.userId);
  }
  var gate = reserveViaMailGas_(data);
  if (gate.status === "rejected") {
    return { status: "error", full: Boolean(gate.full), lineSent: false, message: gate.message };
  }
  if (gate.status !== "saved") appendApplication(data);
  notifyLineApplication_(data);
  var lineSent = false;
  var lineMessage = "";
  if (data.deliverLine && data.userId) {
    var pushResult = pushLineMessage(data.userId, data.messageText, data.flexMessage);
    lineSent = pushResult.ok;
    lineMessage = pushResult.ok ? "" : pushResult.message;
  } else if (data.deliverLine) {
    lineMessage = "LINEのユーザーIDを取得できなかったため、公式アカウントから送れませんでした。";
  }
  return { status: "success", lineSent: lineSent, message: lineMessage };
}

function closedCourses(data) {
  var courses = splitCourseLines(data.courseTitles, data.courseDatetimes, data.courses);
  var closed = [];
  for (var i = 0; i < courses.datetimes.length; i++) {
    if (isClosedDatetime(courses.datetimes[i])) {
      closed.push(String(courses.titles[i] || "") + " " + courses.datetimes[i]);
    }
  }
  return closed;
}

function duplicatedSingleCourses(data) {
  var courses = splitCourseLines(data.courseTitles, data.courseDatetimes, data.courses);
  var counts = {};
  var duplicated = [];
  // 60分コースは同じ講座を1日程だけ、それ以外は同じ講座・同じ日なら1つの時間帯だけ
  for (var i = 0; i < courses.datetimes.length; i++) {
    var title = String(courses.titles[i] || "");
    var day = (String(courses.datetimes[i] || "").match(/^\d{1,2}月\d{1,2}日/) || [""])[0];
    var key = courseMinutes(courses.datetimes[i]) === SINGLE_CHOICE_MINUTES ? title : title + " " + day;
    counts[key] = (counts[key] || 0) + 1;
    if (counts[key] === 2 && duplicated.indexOf(title) === -1) duplicated.push(title);
  }
  return duplicated;
}

function courseMinutes(text) {
  var match = String(text || "").match(/(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})/);
  if (!match) return 0;
  return (Number(match[3]) * 60 + Number(match[4])) - (Number(match[1]) * 60 + Number(match[2]));
}

function isClosedDatetime(text) {
  var match = String(text || "").match(/^(\d{1,2})月(\d{1,2})日/);
  if (!match) return false;
  var today = Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyy-M-d").split("-").map(Number);
  var month = Number(match[1]);
  var day = Number(match[2]);
  var year = today[0] + (month < today[1] - 6 ? 1 : 0);
  var daysUntil = (Date.UTC(year, month - 1, day) - Date.UTC(today[0], today[1] - 1, today[2])) / 86400000;
  return daysUntil <= CLOSE_DAYS_BEFORE;
}

function lineBotInfo() {
  var token = PropertiesService.getScriptProperties().getProperty("LINE_CHANNEL_ACCESS_TOKEN");
  if (!token) return { status: "error", message: "LINE_CHANNEL_ACCESS_TOKEN が未設定です。" };
  var response = UrlFetchApp.fetch("https://api.line.me/v2/bot/info", {
    method: "get",
    headers: { Authorization: "Bearer " + token },
    muteHttpExceptions: true
  });
  if (response.getResponseCode() !== 200) {
    return { status: "error", code: response.getResponseCode(), message: response.getContentText().slice(0, 200) };
  }
  var info = JSON.parse(response.getContentText() || "{}");
  return { status: "success", displayName: info.displayName || "", basicId: info.basicId || "" };
}

function getLineDisplayName(userId) {
  var token = PropertiesService.getScriptProperties().getProperty("LINE_CHANNEL_ACCESS_TOKEN");
  if (!token || !userId) return "";
  try {
    var response = UrlFetchApp.fetch(
      "https://api.line.me/v2/bot/profile/" + encodeURIComponent(userId),
      {
        method: "get",
        headers: { Authorization: "Bearer " + token },
        muteHttpExceptions: true
      }
    );
    if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) return "";
    var profile = JSON.parse(response.getContentText() || "{}");
    return profile.displayName || "";
  } catch (error) {
    return "";
  }
}

function applicationSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("LINE申込");
  if (!sheet) {
    sheet = ss.insertSheet("LINE申込", 0);
  }
  if (!hasCurrentHeaders(sheet)) ensureApplicationSheet(sheet);
  return sheet;
}

function appendApplication(data) {
  var sheet = applicationSheet();
  var rows = applicationRows(data);
  var firstRow = sheet.getLastRow() + 1;
  ensureRowCapacity(sheet, firstRow + rows.length - 1);
  sheet.getRange(firstRow, 1, rows.length, HEADERS.length).setValues(rows);

  layoutNewRows(sheet, firstRow, rows);
}

function applicationRows(data) {
  var courses = splitCourseLines(data.courseTitles, data.courseDatetimes, data.courses);
  var courseCount = Math.max(courses.titles.length, courses.datetimes.length, 1);
  var submittedAt = data.submittedAt ? new Date(data.submittedAt) : new Date();
  if (isNaN(submittedAt.getTime())) submittedAt = new Date();
  var rows = [];
  for (var i = 0; i < courseCount; i++) {
    rows.push([
      submittedAt,
      data.grade || "",
      data.campus || "",
      courses.titles[i] || "",
      courses.datetimes[i] || "",
      data.name || "",
      data.school || "",
      data.phone || "",
      data.lineName || ""
    ]);
  }
  return rows;
}

function mailGasConfig_() {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty("MAIL_GAS_URL");
  var secret = props.getProperty("SEAT_GATE_SECRET");
  return url && secret ? { url: url, secret: secret } : null;
}

/**
 * メールフォームのApps Scriptに、残席の確認とLINE申込シートへの書き込みをまとめて頼む。
 * 戻り値 status: saved（保存済み） / rejected（満員御礼などで受付不可） / unavailable（頼めなかった）
 */
function reserveViaMailGas_(data) {
  var config = mailGasConfig_();
  if (!config) return { status: "unavailable" };
  try {
    var sheet = applicationSheet();
    var rows = applicationRows(data);
    var response = UrlFetchApp.fetch(config.url, {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify({
        action: "lineReserve",
        secret: config.secret,
        rows: rows.map(function(row) {
          return row.map(function(value) { return value instanceof Date ? value.toISOString() : value; });
        })
      }),
      followRedirects: true,
      muteHttpExceptions: true
    });
    var body = JSON.parse(response.getContentText() || "{}");
    if (body.ok) {
      CacheService.getScriptCache().remove("seat-status");
      try {
        layoutNewRows(sheet, Number(body.firstRow), rows);
      } catch (layoutError) {
        console.warn("LINE申込シートの体裁調整に失敗: " + layoutError);
      }
      return { status: "saved" };
    }
    if (body.full || body.busy) {
      return { status: "rejected", full: Boolean(body.full), message: body.message };
    }
    warnSeatGate_("メールフォーム側の応答：" + (body.message || ("HTTP " + response.getResponseCode())));
  } catch (error) {
    warnSeatGate_(String(error));
  }
  return { status: "unavailable" };
}

/** 残席の確認を通さずにLINE側で保存したときは、Slackに警告を出す（定員を超えている可能性があるため） */
function warnSeatGate_(reason) {
  console.error("残席確認に失敗: " + reason);
  try {
    notifySlack_("⚠️ LINE申込を、定員チェックを通さずに保存しました。定員を超えていないか確認してください。\n理由: " + reason);
  } catch (ignore) {}
}

/** 設定確認：GASエディタでこの関数を実行すると、メールフォーム側との接続状態をログに出す（何も保存しない） */
function checkSeatGate() {
  var config = mailGasConfig_();
  if (!config) {
    Logger.log("MAIL_GAS_URL または SEAT_GATE_SECRET が未設定です。");
    return;
  }
  var response = UrlFetchApp.fetch(config.url, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({ action: "ping", secret: config.secret }),
    followRedirects: true,
    muteHttpExceptions: true
  });
  var text = response.getContentText();
  try {
    Logger.log(JSON.parse(text).message);
  } catch (error) {
    Logger.log("メールフォーム側からJSONが返りませんでした（HTTP " + response.getResponseCode() + "）。MAIL_GAS_URL と、ウェブアプリのアクセス権（全員）を確認してください。\n" + text.slice(0, 300));
  }
  Logger.log(JSON.stringify(seatStatus()));
}

/** LINEの申込画面に出す残席。メールフォームのApps Scriptから受け取り、30秒キャッシュする。 */
function seatStatus() {
  var config = mailGasConfig_();
  if (!config) return { status: "success", seats: {} };
  var cache = CacheService.getScriptCache();
  var stored = cache.get("seat-status");
  if (stored) return JSON.parse(stored);
  try {
    var response = UrlFetchApp.fetch(config.url + "?seats=1", { followRedirects: true, muteHttpExceptions: true });
    var body = JSON.parse(response.getContentText() || "{}");
    if (body && body.seats) {
      var result = { status: "success", seats: body.seats };
      cache.put("seat-status", JSON.stringify(result), 15);
      return result;
    }
  } catch (error) {
    console.error("残席の取得に失敗: " + error);
  }
  return { status: "error", seats: {} };
}

function hasCurrentHeaders(sheet) {
  if (sheet.getLastRow() === 0) return false;
  var current = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0];
  for (var i = 0; i < HEADERS.length; i++) {
    if (String(current[i] || "") !== HEADERS[i]) return false;
  }
  return true;
}

function layoutNewRows(sheet, firstRow, rows) {
  var range = sheet.getRange(firstRow, 4, rows.length, 2);
  range.setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);
  range.setVerticalAlignment("middle");
  var titleWidth = Math.max(sheet.getColumnWidth(4), 280);
  var timeWidth = Math.max(sheet.getColumnWidth(5), 240);
  for (var i = 0; i < rows.length; i++) {
    var lineCount = Math.max(
      visualLineCount(String(rows[i][3] || "").split("\n"), titleWidth),
      visualLineCount(String(rows[i][4] || "").split("\n"), timeWidth)
    );
    sheet.setRowHeight(firstRow + i, Math.max(32, lineCount * 32));
  }
}

function ensureRowCapacity(sheet, requiredLastRow) {
  if (requiredLastRow > sheet.getMaxRows()) {
    sheet.insertRowsAfter(sheet.getMaxRows(), requiredLastRow - sheet.getMaxRows());
  }
}

function ensureApplicationSheet(sheet) {
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    return;
  }
  var headerD = String(sheet.getRange(1, 4).getValue() || "");
  var headerE = String(sheet.getRange(1, 5).getValue() || "");
  if (headerD === "無料講座" && headerE !== "日時") {
    sheet.insertColumnBefore(5);
    sheet.getRange(1, 4).setValue("講座名");
    sheet.getRange(1, 5).setValue("日時");
    splitExistingCourseColumn(sheet);
  } else if (headerD === "無料講座") {
    sheet.getRange(1, 4).setValue("講座名");
  }
  var headerH = String(sheet.getRange(1, 8).getValue() || "");
  if (headerH === "LINE表示名" || headerH === "LINEユーザーID") {
    sheet.insertColumnBefore(8);
  }
  if (String(sheet.getRange(1, 8).getValue() || "") !== "電話番号") {
    sheet.getRange(1, 8).setValue("電話番号");
  }
  if (String(sheet.getRange(1, 9).getValue() || "") === "LINEユーザーID") {
    sheet.getRange(1, 9).clearContent();
  }
  if (String(sheet.getRange(1, 9).getValue() || "") !== "LINE表示名") {
    sheet.getRange(1, 9).setValue("LINE表示名");
  }
}

function splitExistingCourseColumn(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  var range = sheet.getRange(2, 4, lastRow - 1, 2);
  var values = range.getValues();
  for (var i = 0; i < values.length; i++) {
    var split = splitCourseLines(null, null, values[i][0]);
    values[i][0] = split.titles.join("\n");
    values[i][1] = split.datetimes.join("\n");
  }
  range.setValues(values);
}

function splitCourseLines(titles, datetimes, courses) {
  var titleList = listFrom(titles);
  var timeList = listFrom(datetimes);
  if (titleList.length) {
    return { titles: titleList, datetimes: timeList };
  }
  var lines = courseLinesFrom(courses);
  var splitTitles = [];
  var splitTimes = [];
  for (var i = 0; i < lines.length; i++) {
    var parts = splitCourseLine(lines[i]);
    splitTitles.push(parts.title);
    splitTimes.push(parts.datetime);
  }
  return { titles: splitTitles, datetimes: splitTimes };
}

function splitCourseLine(line) {
  var text = String(line || "");
  var match = text.match(/^(.*)\s(\d{1,2}月\d{1,2}日（[^）]+）\d{1,2}:\d{2}-\d{1,2}:\d{2})$/);
  if (!match) return { title: text, datetime: "" };
  return { title: match[1], datetime: match[2] };
}

function listFrom(values) {
  var lines = [];
  if (Array.isArray(values)) {
    lines = values;
  } else if (values) {
    lines = String(values).split(/\n/);
  }
  var result = [];
  for (var i = 0; i < lines.length; i++) {
    var line = String(lines[i] || "").replace(/^\s+|\s+$/g, "");
    if (line) result.push(line);
  }
  return result;
}

function reformatCourseColumn() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("LINE申込");
  if (!sheet) return 0;
  ensureApplicationSheet(sheet);
  expandCourseRows(sheet);
  return layoutCourseColumns(sheet);
}

function expandCourseRows(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  var sourceRange = sheet.getRange(2, 1, lastRow - 1, HEADERS.length);
  var sourceRows = sourceRange.getValues();
  var expandedRows = [];
  var expandedCount = 0;

  for (var i = 0; i < sourceRows.length; i++) {
    var row = sourceRows[i];
    var titles = listFrom(row[3]);
    var datetimes = listFrom(row[4]);
    var courseCount = Math.max(titles.length, datetimes.length, 1);
    if (courseCount > 1) expandedCount += courseCount - 1;
    for (var j = 0; j < courseCount; j++) {
      var expanded = row.slice();
      expanded[3] = titles[j] || "";
      expanded[4] = datetimes[j] || "";
      expandedRows.push(expanded);
    }
  }

  if (expandedCount === 0) return 0;
  ensureRowCapacity(sheet, expandedRows.length + 1);
  sourceRange.clearContent();
  sheet.getRange(2, 1, expandedRows.length, HEADERS.length).setValues(expandedRows);
  return expandedCount;
}

function layoutCourseColumns(sheet) {
  if (sheet.getColumnWidth(4) < 280) sheet.setColumnWidth(4, 280);
  if (sheet.getColumnWidth(5) < 240) sheet.setColumnWidth(5, 240);
  if (sheet.getColumnWidth(8) < 160) sheet.setColumnWidth(8, 160);
  if (sheet.getColumnWidth(9) < 160) sheet.setColumnWidth(9, 160);
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  var range = sheet.getRange(2, 4, lastRow - 1, 2);
  range.setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);
  range.setVerticalAlignment("middle");
  var values = range.getValues();
  for (var i = 0; i < values.length; i++) {
    var titleLines = String(values[i][0] || "").split("\n");
    var timeLines = String(values[i][1] || "").split("\n");
    var lineCount = Math.max(
      visualLineCount(titleLines, sheet.getColumnWidth(4)),
      visualLineCount(timeLines, sheet.getColumnWidth(5))
    );
    sheet.setRowHeight(i + 2, Math.max(32, lineCount * 32));
  }
  return lastRow - 1;
}

function visualLineCount(lines, columnWidth) {
  var usable = Math.max(columnWidth - 16, 80);
  var total = 0;
  for (var i = 0; i < lines.length; i++) {
    var width = 0;
    var text = lines[i];
    for (var j = 0; j < text.length; j++) {
      width += text.charCodeAt(j) > 255 ? 13 : 7;
    }
    total += Math.max(1, Math.ceil(width / usable));
  }
  return Math.max(total, 1);
}

function courseLinesFrom(courses) {
  var lines = [];
  if (Array.isArray(courses)) {
    lines = courses;
  } else if (courses) {
    lines = String(courses).split(/\n|、/);
  }
  var result = [];
  for (var i = 0; i < lines.length; i++) {
    var line = String(lines[i] || "").replace(/^\s+|\s+$/g, "");
    if (line) result.push(line);
  }
  return result;
}

function handleLineWebhook(body) {
  var events = body.events || [];
  if (events.length === 0) {
    rememberWebhook({ status: "empty" });
    return;
  }
  for (var i = 0; i < events.length; i++) {
    handleLineEvent(events[i]);
  }
}

function handleLineEvent(event) {
  var type = event && event.type ? event.type : "";
  rememberWebhook({ status: "received", type: type });
  try {
    if (type === "follow" || isTestMessage(event)) {
      var userId = event.source && event.source.userId;
      var result = sendWelcome(event.replyToken, userId);
      result.type = type;
      rememberWebhook(result);
      return;
    }
    rememberWebhook({ status: "ignored", type: type });
  } catch (error) {
    rememberWebhook({
      status: "error",
      type: type,
      message: String(error && error.message ? error.message : error).slice(0, 180)
    });
  }
}

function isTestMessage(event) {
  if (!event || event.type !== "message" || !event.message || event.message.type !== "text") return false;
  return String(event.message.text || "").replace(/^\s+|\s+$/g, "") === "テスト";
}

function sendWelcome(replyToken, userId) {
  var messages = [buildWelcomeFlex(), buildWelcomeCard()];
  var errors = [];
  for (var i = 0; i < messages.length; i++) {
    var sent = deliverLineMessage(replyToken, userId, messages[i]);
    if (sent.ok) return { status: "sent", via: sent.via };
    if (sent.message) errors.push(sent.message);
  }
  var reason = errors.join(" / ").slice(0, 300);
  if (userId) {
    postLine("https://api.line.me/v2/bot/message/push", {
      to: userId,
      messages: [{
        type: "text",
        text: "申込カードを送れませんでした。\n" + reason + "\n" + LIFF_URL
      }]
    });
  }
  return { status: "failed", message: reason };
}

function deliverLineMessage(replyToken, userId, message) {
  if (userId) {
    var push = postLine("https://api.line.me/v2/bot/message/push", {
      to: userId,
      messages: [message]
    });
    if (push.ok) return { ok: true, via: "push" };
    var reply = replyLineMessage(replyToken, message);
    if (reply.ok) return { ok: true, via: "reply" };
    return { ok: false, message: push.message || reply.message };
  }
  var replyOnly = replyLineMessage(replyToken, message);
  return replyOnly.ok ? { ok: true, via: "reply" } : replyOnly;
}

function authorizeLineSend() {
  UrlFetchApp.fetch("https://api.line.me/", { muteHttpExceptions: true });
}

function postLine(url, payload) {
  try {
    var token = PropertiesService.getScriptProperties().getProperty("LINE_CHANNEL_ACCESS_TOKEN");
    if (!token) return { ok: false, message: "トークンが未設定です" };
    var response = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      headers: { Authorization: "Bearer " + token },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
    if (response.getResponseCode() >= 200 && response.getResponseCode() < 300) {
      return { ok: true, message: "" };
    }
    return { ok: false, message: response.getContentText().slice(0, 180) };
  } catch (error) {
    return { ok: false, message: String(error && error.message ? error.message : error).slice(0, 180) };
  }
}

function buildWelcomeCard() {
  return {
    type: "template",
    altText: "2027年度 BeEngineer 春の無料体験講座のお申し込みはこちら",
    template: {
      type: "buttons",
      title: "春の無料体験講座",
      text: "2027年度 BeEngineer。下のボタンから、校舎と講座を選んでお申し込みください。",
      actions: [
        { type: "uri", label: "申し込む", uri: LIFF_URL }
      ]
    }
  };
}

function rememberWebhook(note) {
  note.at = new Date().toISOString();
  PropertiesService.getScriptProperties().setProperty("LAST_WEBHOOK", JSON.stringify(note));
}

function buildWelcomeFlex() {
  return {
    type: "flex",
    altText: "2027年度 BeEngineer 春の無料体験講座のお申し込みはこちら",
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#0f9b20",
        paddingAll: "20px",
        contents: [
          { type: "text", text: "2027年度　BeEngineer", color: "#b5f6b7", size: "sm", weight: "bold", wrap: true },
          { type: "text", text: "春の無料体験講座", color: "#FFFFFF", weight: "bold", size: "xl", wrap: true, margin: "md" }
        ]
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "20px",
        backgroundColor: "#FFFFFF",
        contents: [
          {
            type: "image",
            url: "https://beengineer-organization.github.io/trial-lesson/logo_color.png",
            size: "lg",
            aspectRatio: "5:2",
            aspectMode: "fit",
            align: "center"
          },
          {
            type: "text",
            text: "無料体験講座へのお申込みは下のボタンから行えます。校舎と講座をご選択ください。",
            margin: "lg",
            size: "sm",
            color: "#333333",
            wrap: true
          }
        ]
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "16px",
        backgroundColor: "#FFFFFF",
        contents: [
          {
            type: "button",
            style: "primary",
            color: "#0f9b20",
            height: "sm",
            action: {
              type: "uri",
              label: "申し込む",
              uri: LIFF_URL
            }
          }
        ]
      }
    }
  };
}

function replyLineMessage(replyToken, message) {
  try {
    var token = PropertiesService.getScriptProperties().getProperty("LINE_CHANNEL_ACCESS_TOKEN");
    if (!token) return { ok: false, message: "トークンが未設定です" };
    if (!replyToken) return { ok: false, message: "replyTokenがありません" };
    var response = UrlFetchApp.fetch("https://api.line.me/v2/bot/message/reply", {
      method: "post",
      contentType: "application/json",
      headers: { Authorization: "Bearer " + token },
      payload: JSON.stringify({
        replyToken: replyToken,
        messages: [message]
      }),
      muteHttpExceptions: true
    });
    if (response.getResponseCode() >= 200 && response.getResponseCode() < 300) {
      return { ok: true, message: "" };
    }
    return { ok: false, message: response.getContentText().slice(0, 180) };
  } catch (error) {
    return { ok: false, message: String(error && error.message ? error.message : error).slice(0, 180) };
  }
}

function pushLineMessage(userId, text, flexMessage) {
  var token = PropertiesService.getScriptProperties().getProperty("LINE_CHANNEL_ACCESS_TOKEN");
  if (!token) {
    return {
      ok: false,
      message: "LINEへ申込内容を送れませんでした。公式アカウントとのトークから開き直してください。"
    };
  }
  if (!userId || (!text && !flexMessage)) {
    return {
      ok: false,
      message: "LINEへ申込内容を送れませんでした。公式アカウントとのトークから開き直してください。"
    };
  }

  var messages = [];
  if (flexMessage && flexMessage.type) messages.push(flexMessage);
  if (text) messages.push({ type: "text", text: text });
  if (messages.length === 0) {
    return {
      ok: false,
      message: "LINEへ申込内容を送れませんでした。公式アカウントとのトークから開き直してください。"
    };
  }
  var last = { ok: false, message: "LINEへ申込内容を送れませんでした。しばらくしてから、もう一度お試しください。" };
  for (var i = 0; i < messages.length; i += 1) {
    last = postLinePush(userId, token, messages[i]);
    if (last.ok) return last;
  }
  return last;
}

function postLinePush(userId, token, message) {
  var response = UrlFetchApp.fetch("https://api.line.me/v2/bot/message/push", {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + token },
    payload: JSON.stringify({
      to: userId,
      messages: [message]
    }),
    muteHttpExceptions: true
  });
  if (response.getResponseCode() >= 200 && response.getResponseCode() < 300) {
    return { ok: true, message: "" };
  }
  var body = response.getContentText();
  if (body.indexOf("INVALID_RECEIVER") !== -1 || body.indexOf("Failed to send messages") !== -1) {
    return {
      ok: false,
      message: "確認メッセージを届けるには、この公式アカウントを友だち追加してください。"
    };
  }
  return {
    ok: false,
    message: "確認メッセージをトークへ送れませんでした。（LINE " + response.getResponseCode() + "：" + body.slice(0, 200) + "）"
  };
}
