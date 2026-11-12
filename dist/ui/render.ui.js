"use strict";
/**
 * 卡片渲染页面 · Compose DSL
 *
 * 两屏结构：
 *   列表屏：列出全部对话（标题 / 条数 / 更新时间），点一个进入渲染屏
 *   渲染屏：读取该对话最近若干条消息，把里面的 HTML 卡片提出来，全屏渲染
 *
 * 为什么不让它自己猜对话：不同对话属于不同世界观，抓错就全错了。
 * 所以对话必须由人来点，插件只负责把选中的那一个读出来。
 *
 * 数据全部实时读聊天记录，不依赖任何后台抓取，也不会碰气泡渲染。
 */

var extract = require("../extract.js");
var pageBuilder = require("../page.js");

var HOST = "https://turn-cards.local";
var PAGE_URL = HOST + "/render";
var MAX_MESSAGES = 80;
var LIST_LIMIT = 200;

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

/** 把 ISO 时间压成「月-日 时:分」，读列表时一眼能认出是哪个对话。 */
function stampOf(raw) {
  var s = String(raw || "");
  if (!s) return "";
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (m) return m[2] + "-" + m[3] + " " + m[4] + ":" + m[5];
  return s.slice(0, 16);
}

/** 拉全部对话，按更新时间倒序，最近动过的排前面。 */
async function loadChats() {
  var rows = [];
  try {
    var result = await Tools.Chat.listChats({ limit: LIST_LIMIT });
    var chats = (result && result.chats) || [];
    for (var i = 0; i < chats.length; i++) {
      var c = chats[i];
      if (!c || !c.id) continue;
      rows.push({
        id: String(c.id),
        title: String(c.title || "未命名对话"),
        updatedAt: String(c.updatedAt || ""),
        messageCount: Number(c.messageCount || 0),
        isCurrent: !!c.isCurrent
      });
    }
  } catch (e) {
    return [];
  }

  rows.sort(function (a, b) {
    var x = String(a.updatedAt || "");
    var y = String(b.updatedAt || "");
    if (x === y) return 0;
    return x < y ? 1 : -1;
  });

  return rows;
}

/**
 * 读指定对话的最新若干条 AI 消息，把 HTML 卡片提出来。
 * 只扫尾部窗口，老消息里的卡片不去动它，避免一屏塞满过时内容。
 */
async function collectCards(chatId) {
  if (!chatId) return [];

  var rows = [];
  try {
    var info = await Tools.Chat.listChats({ chat_ids: [chatId], limit: 1 });
    var chats = (info && info.chats) || [];
    var meta = chats[0];
    var total = meta ? Number(meta.messageCount || 0) : 0;
    if (total <= 0) return [];

    var start = Math.max(0, total - MAX_MESSAGES);
    var result = await Tools.Chat.getMessagesRange(chatId, {
      order: "asc",
      start: start,
      end: total - 1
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

function Screen(ctx) {
  var UI = ctx.UI;

  var modeState = ctx.useState("mode", "list");
  var mode = modeState[0];
  var setMode = modeState[1];

  var chatsState = ctx.useState("chats", null);
  var chats = chatsState[0];
  var setChats = chatsState[1];

  var pickState = ctx.useState("pick", null);
  var pick = pickState[0];
  var setPick = pickState[1];

  var cacheState = ctx.useState("cache", "");
  var cache = cacheState[0];
  var setCache = cacheState[1];

  var countState = ctx.useState("count", -1);
  var count = countState[0];
  var setCount = countState[1];

  var tickState = ctx.useState("tick", 0);
  var tick = tickState[0];
  var setTick = tickState[1];

  var busyState = ctx.useState("busy", false);
  var busy = busyState[0];
  var setBusy = busyState[1];

  var controller = ctx.createWebViewController("turn_cards_browser");

  async function refreshList() {
    if (busy) {
      return;
    }
    try {
      setBusy(true);
      var rows = await loadChats();
      setChats(rows);
    } catch (e) {
      setChats([]);
    } finally {
      setBusy(false);
    }
  }

  async function openChat(chatId) {
    if (busy) {
      return;
    }
    try {
      setBusy(true);
      setPick(chatId);
      setMode("render");
      var rows = await collectCards(chatId);
      var html = pageBuilder.buildPage(rows, {
        title: "卡片渲染",
        subtitle: rows.length > 0 ? "共 " + rows.length + " 张" : "这个对话最近没有卡片",
        emptyMessage: "这个对话最近 " + MAX_MESSAGES + " 条消息里没有 HTML 卡片。"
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

  async function reloadSame() {
    if (!pick) {
      return;
    }
    await openChat(pick);
  }

  function backToList() {
    setMode("list");
    setPick(null);
    setCache("");
    setCount(-1);
  }

  function handleRequest(request) {
    try {
      var path = pathOf(request && request.url);
      if (!path) return { action: "allow" };
      if (path !== "/render") return { action: "block" };
      if (cache) return respondHtml(cache);
      return respondHtml(
        pageBuilder.buildPage([], {
          title: "卡片渲染",
          emptyMessage: "正在读取聊天记录"
        })
      );
    } catch (e) {
      return respondHtml(
        pageBuilder.buildPage([], {
          title: "卡片渲染",
          emptyMessage: String(e)
        })
      );
    }
  }

  /** 头部：标题 + 当前状态，右侧一个操作按钮。 */
  function header(title, subtitle, actionLabel, onAction) {
    return UI.Row(
      {
        fillMaxWidth: true,
        padding: { horizontal: 16, vertical: 12 },
        spacing: 10,
        verticalAlignment: "center"
      },
      [
        UI.Column({ weight: 1 }, [
          UI.Text({
            text: title,
            style: "titleMedium",
            color: "#e8edf7",
            fontWeight: "700"
          }),
          UI.Text({
            text: subtitle,
            style: "bodySmall",
            color: "#8b96ad"
          })
        ]),
        UI.Surface(
          {
            onClick: onAction,
            containerColor: busy ? "#3d4a5c" : "#7aa2f7",
            contentColor: "#0d1017",
            shape: { type: "pill" },
            padding: { horizontal: 18, vertical: 9 }
          },
          UI.Text({
            text: busy ? "读取中" : actionLabel,
            style: "labelMedium",
            color: "#0d1017",
            fontWeight: "700"
          })
        )
      ]
    );
  }

  /** 列表屏：一个对话一行，标题在上，条数和时间在下。 */
  function listScreen() {
    var items = [];
    var rows = chats || [];

    if (rows.length === 0) {
      items.push(
        UI.Text({
          text: busy ? "正在读取对话列表" : "没有读到对话，点右上角刷新试试",
          style: "bodyMedium",
          color: "#8b96ad",
          padding: { horizontal: 20, vertical: 24 }
        })
      );
    }

    for (var i = 0; i < rows.length; i++) {
      var c = rows[i];
      var meta = c.messageCount + " 条";
      var stamp = stampOf(c.updatedAt);
      if (stamp) meta = meta + " · " + stamp;
      if (c.isCurrent) meta = meta + " · 当前";

      items.push(
        UI.Surface(
          {
            onClick: function () {
              openChat(c.id);
            },
            fillMaxWidth: true,
            containerColor: "#161b25",
            contentColor: "#e8edf7",
            shape: { type: "rounded", radius: 12 },
            margin: { horizontal: 14, bottom: 8 }
          },
          UI.Row(
            {
              fillMaxWidth: true,
              padding: { horizontal: 16, vertical: 14 },
              spacing: 12,
              verticalAlignment: "center"
            },
            [
              UI.Column({ weight: 1 }, [
                UI.Text({
                  text: c.title,
                  style: "bodyLarge",
                  color: "#e8edf7",
                  fontWeight: "600",
                  maxLines: 1
                }),
                UI.Text({
                  text: meta,
                  style: "bodySmall",
                  color: "#7f8ba3",
                  maxLines: 1
                })
              ]),
              UI.Text({
                text: "›",
                style: "titleLarge",
                color: "#5d6a82"
              })
            ]
          )
        )
      );
    }

    return UI.Column(
      { fillMaxSize: true, backgroundColor: "#0d1017", onLoad: refreshList },
      [
        header("选择对话", rows.length + " 个对话", "刷新", refreshList),
        UI.Column({ weight: 1, scrollable: true }, items)
      ]
    );
  }

  /** 渲染屏：WebView 铺满，头部带返回。 */
  function renderScreen() {
    var pageUrl = PAGE_URL + "?r=" + tick + "&c=" + String(pick || "");
    var countLabel = busy
      ? "读取中"
      : count < 0
      ? "尚未读取"
      : count + " 张卡片";

    return UI.Column(
      { fillMaxSize: true, backgroundColor: "#0d1017" },
      [
        UI.Row(
          {
            fillMaxWidth: true,
            padding: { horizontal: 16, vertical: 12 },
            spacing: 10,
            verticalAlignment: "center"
          },
          [
            UI.Surface(
              {
                onClick: backToList,
                containerColor: "#1d2430",
                contentColor: "#c8d3e6",
                shape: { type: "pill" },
                padding: { horizontal: 14, vertical: 9 }
              },
              UI.Text({
                text: "返回",
                style: "labelMedium",
                color: "#c8d3e6",
                fontWeight: "700"
              })
            ),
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
                onClick: reloadSame,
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

  return mode === "render" ? renderScreen() : listScreen();
}

exports.default = Screen;
exports.Screen = Screen;
