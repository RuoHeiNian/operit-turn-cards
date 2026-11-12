"use strict";
/**
 * 卡片渲染页面 · Compose DSL
 *
 * 数据来源：打开时实时读取当前对话的聊天记录，从中提取 HTML 卡片。
 * 不依赖任何后台抓取，聊天记录是最新的事实来源。
 *
 * 结构：
 *   顶部工具条（标题 / 卡片数 / 刷新）
 *   下方全屏 WebView，由 onInterceptRequest 直接喂 HTML 字符串
 */

var extract = require("../extract.js");
var pageBuilder = require("../page.js");

var HOST = "https://turn-cards.local";
var PAGE_URL = HOST + "/render";
var MAX_MESSAGES = 60;

function respondHtml(text) {
  return {
    action: "respond",
    response: {
      mimeType: "text/html",
      encoding: "UTF-8",
      statusCode: 200,
      reasonPhrase: "OK",
      headers: { "Cache-Control": "no-store" },
      text: text
    }
  };
}

function pathOf(url) {
  var s = String(url || "").trim();
  if (!s || s.indexOf(HOST) !== 0) return "";
  var rest = s.slice(HOST.length) || "/";
  var noHash = rest.split("#")[0] || "/";
  var noQuery = noHash.split("?")[0] || "/";
  return noQuery.charAt(0) === "/" ? noQuery : "/" + noQuery;
}

function dataFile(name) {
  try {
    var dir = ToolPkg.getSpaceDataDir();
    if (!dir) return "";
    var sep = dir.charAt(dir.length - 1) === "/" ? "" : "/";
    return dir + sep + name;
  } catch (e) {
    return "";
  }
}

function lastChatId() {
  try {
    var p = dataFile("last-chat.txt");
    if (!p) return "";
    return String(Tools.Files.read(p) || "").trim();
  } catch (e) {
    return "";
  }
}

/** 找当前对话：优先用记录的 ID，否则取最近一个对话。 */
async function resolveChatId() {
  var remembered = lastChatId();
  if (remembered) return remembered;
  try {
    var list = await Tools.Chat.listChats({ limit: 1 });
    var chats = list && list.chats;
    if (Array.isArray(chats) && chats.length > 0 && chats[0].id) {
      return String(chats[0].id);
    }
  } catch (e) {}
  return "";
}

/**
 * 读聊天记录并提取卡片。
 * 从最新往回扫，凑够上限就停。
 */
async function collectCards() {
  var chatId = await resolveChatId();
  if (!chatId) return [];

  var rows = [];
  try {
    var info = await Tools.Chat.listChats({ chat_ids: [chatId], limit: 1 });
    var chats = info && info.chats;
    var total = Array.isArray(chats) && chats[0] ? Number(chats[0].messageCount || 0) : 0;
    if (total <= 0) return [];

    var start = Math.max(0, total - MAX_MESSAGES);
    var end = total - 1;
    var result = await Tools.Chat.getMessagesRange(chatId, {
      order: "asc",
      start: start,
      end: end
    });

    var messages = (result && result.messages) || [];
    for (var i = 0; i < messages.length; i++) {
      var msg = messages[i];
      if (!msg || msg.sender !== "ai") continue;
      var found = extract.extractCards(String(msg.content || ""));
      for (var j = 0; j < found.length; j++) {
        rows.push({ html: found[j], timestamp: msg.timestamp });
      }
    }
  } catch (e) {
    return [];
  }

  return rows;
}

function subtitleOf(rows) {
  if (!rows || rows.length === 0) return "最近 " + MAX_MESSAGES + " 条消息里没有卡片";
  return "共 " + rows.length + " 张";
}

function Screen(ctx) {
  var UI = ctx.UI;

  var tickState = ctx.useState("tick", 0);
  var tick = tickState[0];
  var setTick = tickState[1];

  var countState = ctx.useState("count", -1);
  var count = countState[0];
  var setCount = countState[1];

  var cacheState = ctx.useState("cache", "");
  var cache = cacheState[0];
  var setCache = cacheState[1];

  var busyState = ctx.useState("busy", false);
  var busy = busyState[0];
  var setBusy = busyState[1];

  var controller = ctx.createWebViewController("turn_cards_browser");

  async function refresh() {
    if (busy) return;
    try {
      setBusy(true);
      var rows = await collectCards();
      var html = pageBuilder.buildPage(rows, {
        title: "卡片渲染",
        subtitle: subtitleOf(rows)
      });
      setCache(html);
      setCount(rows.length);
      setTick(tick + 1);
    } catch (e) {
      var errHtml = pageBuilder.buildPage([], {
        title: "卡片渲染",
        emptyMessage: "读取失败：" + String(e)
      });
      setCache(errHtml);
      setCount(0);
      setTick(tick + 1);
    } finally {
      setBusy(false);
    }
  }

  function handleRequest(request) {
    try {
      var path = pathOf(request && request.url);
      if (!path) return { action: "allow" };
      if (path !== "/render") return { action: "block" };
      if (cache) return respondHtml(cache);
      return respondHtml(
        pageBuilder.buildPage([], { title: "卡片渲染", emptyMessage: "正在读取聊天记录" })
      );
    } catch (e) {
      return respondHtml(
        pageBuilder.buildPage([], { title: "卡片渲染", emptyMessage: String(e) })
      );
    }
  }

  var pageUrl = PAGE_URL + "?r=" + tick;
  var countLabel = busy
    ? "读取中"
    : count < 0
    ? "尚未读取"
    : count + " 张卡片";

  return UI.Column(
    { fillMaxSize: true, backgroundColor: "#0d1017", onLoad: refresh },
    [
      UI.Row(
        {
          fillMaxWidth: true,
          padding: { horizontal: 16, vertical: 12 },
          spacing: 10,
          verticalAlignment: "center"
        },
        [
          UI.Column({ weight: 1 }, [
            UI.Text({
              text: "卡片渲染",
              style: "titleMedium",
              color: "#e8edf7",
              fontWeight: "700"
            }),
            UI.Text({
              text: countLabel,
              style: "bodySmall",
              color: "#8b96ad"
            })
          ]),
          UI.Surface(
            {
              onClick: refresh,
              containerColor: busy ? "#3d4a5c" : "#7aa2f7",
              contentColor: "#0d1017",
              shape: { type: "pill" },
              padding: { horizontal: 18, vertical: 9 }
            },
            UI.Text({
              text: busy ? "读取中" : "刷新",
              style: "labelMedium",
              color: "#0d1017",
              fontWeight: "700"
            })
          )
        ]
      ),
      UI.WebView({
        weight: 1,
        fillMaxWidth: true,
        controller: controller,
        key: "turn_cards_webview_" + tick,
        url: pageUrl,
        javaScriptEnabled: true,
        domStorageEnabled: true,
        supportZoom: false,
        useWideViewPort: true,
        loadWithOverviewMode: false,
        onInterceptRequest: handleRequest
      })
    ]
  );
}

exports.default = Screen;
exports.Screen = Screen;
