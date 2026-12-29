"use strict";
/**
 * 卡片渲染页面 · Compose DSL
 *
 * 两屏结构：
 *   列表屏：每个对话一张卡片，点开进入阅读屏
 *   阅读屏：顶部 WebView 给内容，底部两个按钮
 *
 * 组件限定：只用 Column / Button / Text / WebView / Dialog 五种。
 */

var extract = require("../extract.js");
var pageBuilder = require("../page.js");
var themeLib = require("../theme.js");
var marks = require("../marks.js");
var cardDoc = pageBuilder.cardDoc;

/* 阅读屏当前页的行数据放在模块级变量，不走 React state，
 * 避免大对象在状态序列化时被宿主截断。 */
var PAGE_ROWS = [];

/* 翻页不再重建 WebView，页面会自己来问现在该第几页。
   这两个数放在模块级，不靠状态闭包，省得回调拿到旧值。 */
var CUR_PAGE = 0;
var CUR_TOTAL = 1;

/* 输入框草稿。翻页会重建 WebView，草稿存在这里才不会被冲掉。 */
var DRAFT_TEXT = "";

/* 发送后等回复用的基线消息数，0 表示没有等待中的任务。 */
var WAIT_BASE = 0;
var CURRENT_CHAT = "";
var SEND_HANDLER = null;
var WAIT_TOKEN = 0;

var HOST = "https://turn-cards.local";
var PAGE_URL = HOST + "/render";
var MAX_MESSAGES = 40;
var LIST_LIMIT = 200;
var PREVIEW_LIMIT = 20;

/**
 * 从 /mark/xxx?d=... 里取出网页上报来的划线坐标。
 * 解不出来就返回 null，调用方照常继续，不因为一次坏请求炸掉。
 */
function parseMarkPayload(url) {
  try {
    var s = String(url || "");
    var i = s.indexOf("?d=");
    if (i < 0) return null;
    var raw = s.slice(i + 3);
    var amp = raw.indexOf("&");
    if (amp >= 0) raw = raw.slice(0, amp);
    var obj = JSON.parse(decodeURIComponent(raw));
    if (!obj || typeof obj.text !== "string") return null;
    return {
      msg: String(obj.msg || ""),
      start: Number(obj.start || 0),
      end: Number(obj.end || 0),
      text: String(obj.text || "")
    };
  } catch (e) {
    return null;
  }
}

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

function respondJson(obj) {
  return {
    action: "respond",
    response: {
      mimeType: "application/json",
      encoding: "UTF-8",
      statusCode: 200,
      reasonPhrase: "OK",
      headers: { "Cache-Control": "no-store" },
      text: JSON.stringify(obj)
    }
  };
}

function pageNoOf(url) {
  var q = String(url || "").split("?")[1] || "";
  var m = q.match(/(?:^|&)p=(\d+)/);
  return m ? Number(m[1]) : 0;
}

function pathOf(url) {
  var s = String(url || "").trim();
  if (!s || s.indexOf(HOST) !== 0) return "";
  var rest = s.slice(HOST.length) || "/";
  var noHash = rest.split("#")[0] || "/";
  var noQuery = noHash.split("?")[0] || "/";
  return noQuery.charAt(0) === "/" ? noQuery : "/" + noQuery;
}

function stampOf(raw) {
  var s = String(raw || "");
  if (!s) return "";
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (m) return m[2] + "-" + m[3] + " " + m[4] + ":" + m[5];
  return s.slice(0, 16);
}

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
        isCurrent: !!c.isCurrent,
        preview: ""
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

  /* 给前若干个对话补一行预览，只读各自最后一条消息，条数太多就不拉了。 */
  var head = Math.min(rows.length, PREVIEW_LIMIT);
  for (var j = 0; j < head; j++) {
    var row = rows[j];
    var count = Number(row.messageCount || 0);
    if (count <= 0) continue;
    try {
      var tail = await Tools.Chat.getMessagesRange(row.id, {
        order: "asc",
        start: count - 1,
        end: count - 1
      });
      var last = tail && tail.messages && tail.messages[0];
      if (last) {
        var split = extract.splitMessage(String(last.content || ""));
        var preview = String(split.text || "").replace(/\s+/g, " ").trim();
        if (preview.length > 46) preview = preview.slice(0, 46) + "…";
        row.preview = preview;
      }
    } catch (e) {}
  }

  return rows;
}

async function collectPages(chatId) {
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
    var picked = { ai: null, user: null };
    for (var i = messages.length - 1; i >= 0; i--) {
      var msg = messages[i];
      if (!msg) continue;
      var sender = String(msg.sender || "");
      if (sender !== "ai" && sender !== "user") continue;
      if (picked[sender]) continue;
      var split = extract.splitMessage(String(msg.content || ""));
      if (!split.text && split.cards.length === 0) continue;
      picked[sender] = {
        role: sender,
        text: split.text,
        cards: split.cards,
        blocks: split.blocks,
        timestamp: msg.timestamp
      };
      if (picked.ai && picked.user) break;
    }

    /* 一问一答：问在上，答在下。 */
    if (picked.user) rows.push(picked.user);
    if (picked.ai) rows.push(picked.ai);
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


  var tickState = ctx.useState("tick", 0);
  var tick = tickState[0];
  var setTick = tickState[1];

  /* 阅读屏当前页号，0 开始。翻页只改这个数再重载 WebView。 */
  var pageState = ctx.useState("page", 0);
  var pageNo = pageState[0];
  var setPageNo = pageState[1];

  var totalState = ctx.useState("total", 1);
  var totalPages = totalState[0];
  var setTotalPages = totalState[1];

  var busyState = ctx.useState("busy", false);
  var busy = busyState[0];
  var setBusy = busyState[1];

  /* 阅读页内嵌的外观面板，展开时 WebView 仍然可见，改一项立刻能在上面看到。 */
  var panelState = ctx.useState("stylePanel", false);
  var stylePanel = panelState[0];
  var setStylePanel = panelState[1];
  var advState = ctx.useState("adv", false);
  var adv = advState[0];
  var setAdv = advState[1];

  /* 外观设置。进页面时从磁盘读一次，改完立刻回写并重载 WebView。 */
  var themeState = ctx.useState("theme", themeLib.loadWithFont());
  var theme = themeState[0];
  var setTheme = themeState[1];

  /* 待提交的划线段数，显示在阅读页底部，提示「还能继续划」。 */
  var markHeldState = ctx.useState("markHeld", 0);
  var markHeld = markHeldState[0];
  var setMarkHeld = markHeldState[1];

  /* 提交成功后的一条短提示，几秒后自己消失。 */
  var markToastState = ctx.useState("markToast", "");
  var markToast = markToastState[0];
  var setMarkToast = markToastState[1];

  /** 当前打开的对话标题，书的名字直接取它。 */
  function currentChatTitle() {
    var id = String(pick || CURRENT_CHAT || "");
    var list = chats || [];
    for (var i = 0; i < list.length; i++) {
      if (String(list[i] && list[i].id) === id) {
        return String(list[i].title || list[i].name || "");
      }
    }
    return "未命名对话";
  }

  var controller = ctx.createWebViewController("turn_cards_browser");

  function applyTheme(patch) {
    var next = themeLib.resolve(Object.assign({}, theme, patch));
    setTheme(next);
    themeLib.save(next);
    /* 不在这里预生成页面。圆体字库进 CSS 后一份页面有六兆多，
       提前 build 会把主线程按住，按钮点了像没反应。
       只推 tick，WebView 重建后由 /render 现算。 */
    setTick(tick + 1);
  }

  async function refreshList() {
    if (busy) return;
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
    if (busy) return;
    try {
      setBusy(true);
      setPick(chatId);
      CURRENT_CHAT = String(chatId);
      DRAFT_TEXT = "";

      /* 把磁盘上还没提交的草稿段数读回内存，翻页时提示条才不会从 0 开始。 */
      marks.syncHeld(String(chatId)).then(function (n) {
        setMarkHeld(Number(n) || 0);
      }).catch(function () {
        setMarkHeld(0);
      });

      setMode("render");
      setPageNo(0);
      CUR_PAGE = 0;
      var rows = await collectPages(chatId);
      PAGE_ROWS = rows;
      var count = pageBuilder.pageCount(rows, { pageBudget: 3500 });
      CUR_TOTAL = count > 0 ? count : 1;
      setTotalPages(count > 0 ? count : 1);
      setTick(tick + 1);
    } catch (e) {
      CUR_TOTAL = 1;
      setTotalPages(1);
      setTick(tick + 1);
    } finally {
      setBusy(false);
    }
  }

  function backToList() {
    setMode("list");
    setPick(null);
  }

  function handleRequest(request) {
    try {
      var path = pathOf(request && request.url);
      if (!path) return { action: "allow" };

      if (path === "/render") {
        var rows = PAGE_ROWS || [];
        var chatId = String(pick || CURRENT_CHAT || "");
        return respondHtml(
          pageBuilder.buildPage(rows, {
            title: "卡片渲染",
            page: Math.max(0, Number(CUR_PAGE || 0)),
            draft: DRAFT_TEXT,
            held: marks.heldCount(chatId),
            theme: theme,
            emptyMessage: "正在读取聊天记录"
          })
        );
      }

      /* 翻页时页面自己来问两件事：现在该第几页，那一页的正文长什么样。 */
      if (path === "/state") {
        return respondJson({ p: Number(CUR_PAGE || 0), t: Number(CUR_TOTAL || 1) });
      }

      if (path === "/pagebody") {
        var parts = String((request && request.url) || "").split("p=");
        var pn = parts.length > 1 ? (parseInt(parts[1], 10) || 0) : 0;
        return respondHtml(
          pageBuilder.pageBody(PAGE_ROWS || [], {
            page: pn,
            theme: theme,
            emptyMessage: "正在读取聊天记录"
          })
        );
      }

      /* 双指缩放用的是整页 zoom，文字自己折行铺满，不是浏览器的视觉缩放。
         页面里算好倍数后到这里报一声，把值存回主题。 */
      if (path === "/pinch") {
        var zm = String((request && request.url) || "").match(/[?&]z=(\d+)/);
        var zv = zm ? Number(zm[1]) : 100;
        var zt = themeLib.resolve(Object.assign({}, theme, { zoom: zv }));
        setTheme(zt);
        themeLib.save(zt);
        return {
          action: "respond",
          response: {
            mimeType: "text/plain",
            encoding: "UTF-8",
            statusCode: 200,
            reasonPhrase: "OK",
            headers: { "Cache-Control": "no-store" },
            text: "ok"
          }
        };
      }

      /* ---- 划线相关 ----
         网页里点按钮就打到这三个地址，写法都是 fire-and-forget，
         返回一个空响应让 fetch 正常结束。 */

      if (path === "/mark/add" || path === "/mark/commit" || path === "/mark/cancel") {
        var chatId2 = String(pick || CURRENT_CHAT || "");
        var frag = parseMarkPayload(request && request.url);

        /* 文件接口是异步的，这里不能等：先把响应回给网页，
           真正的读写在 Promise 里跑，完成后再更新界面状态。
           整个请求处理处在最外层的 try 里，所以这里不必再套一层。 */
        try {
          marks.migrateLegacy();
        } catch (e) {}

        try {
          if (path === "/mark/add") {
            marks.addFragment(chatId2, frag).then(function (n) {
              setMarkHeld(Number(n) || 0);
            });
          } else if (path === "/mark/commit") {
            var title = String(currentChatTitle() || "未命名对话");
            marks.commitDraft(chatId2, title, frag).then(function (pageIdx) {
              setMarkHeld(0);
              if (Number(pageIdx) >= 0) {
                setMarkToast("已存到《" + title + "》");
              } else {
                setMarkToast("这次没划到东西，没存");
              }
              setTick(tick + 1);
            });
          } else {
            marks.cancelDraft().then(function () {
              setMarkHeld(0);
            });
          }
        } catch (e) {}

        return {
          action: "respond",
          response: {
            mimeType: "text/plain",
            encoding: "UTF-8",
            statusCode: 200,
            reasonPhrase: "OK",
            headers: { "Cache-Control": "no-store" },
            text: "ok"
          }
        };
      }

      var m = path.match(/^\/card\/(\d+)-(\d+)$/);
      if (m) {
        var rIdx = Number(m[1]);
        var cIdx = Number(m[2]);
        var emptyCard = '<html><head><meta charset="utf-8"></head><body></body></html>';
        var rows = PAGE_ROWS || [];
        var row = rows[rIdx];
        if (!row) return respondHtml(emptyCard);
        var blks = row.blocks || [];
        if (blks.length) {
          var seen = 0;
          for (var b = 0; b < blks.length; b++) {
            if (!blks[b] || blks[b].type !== "card" || !blks[b].value) continue;
            if (seen === cIdx) return respondHtml(cardDoc(blks[b].value));
            seen++;
          }
        } else {
          var cards = row.cards || [];
          var card = cards[cIdx];
          if (card) return respondHtml(cardDoc(card));
        }
        return respondHtml(emptyCard);
      }

      return { action: "block" };
    } catch (e) {
      return respondHtml(
        pageBuilder.buildPage([], {
          title: "卡片渲染",
          emptyMessage: String(e)
        })
      );
    }
  }

  /** 外观设置屏：分组列出全部选项，点一下立刻生效并写盘。 */
  function appearanceScreen() {
    var Mod = ctx.Modifier;
    var tk = themeLib.tokens(theme);
    var blocks = [];

    function groupTitle(key, title, hint) {
      blocks.push(
        UI.Column(
          { key: key, fillMaxWidth: true, padding: { horizontal: 4, vertical: 2 }, spacing: 2 },
          [
            UI.Text({
              text: title,
              style: "bodyLarge",
              color: "#e8edf7",
              fontWeight: "700"
            }),
            hint
              ? UI.Text({ text: hint, style: "bodySmall", color: "#7c879c", maxLines: 2 })
              : UI.Text({ text: "", style: "bodySmall", color: "#7c879c" })
          ]
        )
      );
    }

    function optionRow(key, options, current, onPick) {
      var buttons = [];
      for (var i = 0; i < options.length; i++) {
        var opt = options[i];
        var active = String(opt.value) === String(current);
        buttons.push(
          UI.Button({
            key: key + "-" + opt.value,
            text: opt.label,
            weight: 1,
            enabled: !active,
            onClick: (function (v) {
              return function () { onPick(v); };
            })(opt.value)
          })
        );
        if (buttons.length === 3) {
          blocks.push(
            UI.Row(
              { key: key + "-row-" + i, fillMaxWidth: true, padding: { horizontal: 2, vertical: 2 }, spacing: 6 },
              buttons
            )
          );
          buttons = [];
        }
      }
      if (buttons.length) {
        while (buttons.length < 3) {
          buttons.push(
            UI.Text({
              key: key + "-pad-" + buttons.length,
              text: "",
              weight: 1,
              style: "bodySmall",
              color: "#00000000"
            })
          );
        }
        blocks.push(
          UI.Row(
            { key: key + "-row-tail", fillMaxWidth: true, padding: { horizontal: 2, vertical: 2 }, spacing: 6 },
            buttons
          )
        );
      }
    }

    function stepperRow(key, label, value, onDelta, min, max) {
      var atMin = Number(value) <= min;
      var atMax = Number(value) >= max;
      blocks.push(
        UI.Row(
          { key: key, fillMaxWidth: true, padding: { horizontal: 2, vertical: 4 }, spacing: 6, verticalAlignment: "center" },
          [
            UI.Text({ key: key + "-label", text: label, weight: 1, style: "bodyMedium", color: "#c2cbdd" }),
            UI.Button({
              key: key + "-minus",
              text: "−",
              weight: 1,
              enabled: !atMin,
              onClick: function () { onDelta(-5); }
            }),
            UI.Text({
              key: key + "-value",
              text: String(value) + "%",
              style: "bodySmall",
              color: "#8b96ad",
              fontWeight: "600"
            }),
            UI.Button({
              key: key + "-plus",
              text: "＋",
              weight: 1,
              enabled: !atMax,
              onClick: function () { onDelta(5); }
            })
          ]
        )
      );
    }

    /* 配色方案 */
    groupTitle("g-mode", "配色", "暮色偏灰蓝，比纯黑柔和；宣纸和青瓷是浅色，白天用");
    var modeOpts = [];
    for (var mk in themeLib.MODES) {
      modeOpts.push({ value: mk, label: themeLib.MODES[mk].label });
    }
    optionRow("mode", modeOpts, theme.mode, function (v) { applyTheme({ mode: v }); });

    /* 强调色 */
    groupTitle("g-accent", "强调色", "影响页头标签、分隔线、引用竖线和斜体字");
    var accentOpts = [];
    for (var ak in themeLib.ACCENTS) {
      accentOpts.push({ value: ak, label: themeLib.ACCENTS[ak].label });
    }
    optionRow("accent", accentOpts, theme.accent, function (v) { applyTheme({ accent: v }); });

    /* 字体 */
    groupTitle("g-font", "正文字体", "选一组预设；想用系统里的自定义字体，在下面那行填字体名");
    var fontOpts = [];
    for (var fk in themeLib.FONTS) {
      fontOpts.push({ value: fk, label: themeLib.FONTS[fk].label });
    }
    optionRow("font", fontOpts, theme.font, function (v) { applyTheme({ font: v, fontCustom: "", fontFile: "" }); });

    blocks.push(
      UI.Column(
        { key: "g-custom", fillMaxWidth: true, padding: { horizontal: 4, vertical: 6 }, spacing: 4 },
        [
          UI.Text({
            text: theme.fontFile ? "已启用你的自定义字体" : "自定义字体：未启用",
            style: "bodySmall",
            color: "#8b96ad",
            maxLines: 2
          }),
          UI.Text({
            text: theme.fontFile
              ? "文件：" + String(theme.fontFile).split("/").pop()
              : "点下面的按钮载入 Operit 里导入的字体文件",
            style: "bodySmall",
            color: "#6b768c",
            maxLines: 2
          })
        ]
      )
    );

    /* 自定义字体开关 */
    var haveFont = !!theme.fontFile;
    var probe = haveFont ? "" : themeLib.probeFontFile();
    blocks.push(
      UI.Row(
        { key: "font-file-row", fillMaxWidth: true, padding: { horizontal: 2, vertical: 4 }, spacing: 8 },
        [
          UI.Button({
            key: "font-file-on",
            text: haveFont ? "已启用" : (probe ? "启用自己的字体" : "未找到字体文件"),
            weight: 1,
            enabled: !haveFont && !!probe,
            onClick: function () {
              var p = themeLib.probeFontFile();
              if (p) applyTheme({ fontFile: p, fontCustom: "" });
            }
          }),
          UI.Button({
            key: "font-file-off",
            text: "用套装字体",
            weight: 1,
            enabled: haveFont,
            onClick: function () { applyTheme({ fontFile: "" }); }
          })
        ]
      )
    );

    /* 字号与行距 */
    groupTitle("g-size", "字号", "正文基准字号，80 到 140 之间");
    stepperRow("size", "正文字号", theme.size, function (d) {
      applyTheme({ size: Number(theme.size) + d });
    }, 80, 140);

    stepperRow("lh", "行距", theme.lineHeight, function (d) {
      applyTheme({ lineHeight: Number(theme.lineHeight) + d });
    }, 80, 200);

    stepperRow("width", "页宽", theme.width, function (d) {
      applyTheme({ width: Number(theme.width) + d * 4 });
    }, 480, 1100);

    /* 底部操作 */
    blocks.push(
      UI.Row(
        { key: "actions", fillMaxWidth: true, padding: { horizontal: 2, vertical: 10 }, spacing: 8 },
        [
          UI.Button({
            key: "reset-theme",
            text: "恢复默认",
            weight: 1,
            onClick: function () {
              var def = themeLib.resolve(themeLib.DEFAULTS);
              setTheme(def);
              themeLib.save(def);
              setTick(tick + 1);
            }
          }),
          UI.Button({
            key: "back-from-style",
            text: "完成",
            weight: 1,
            onClick: function () { setMode("list"); }
          })
        ]
      )
    );

    return UI.Column(
      { fillMaxSize: true, backgroundColor: "#0b0d12" },
      [
        UI.Column(
          { fillMaxWidth: true, padding: { horizontal: 16, vertical: 14 }, spacing: 6 },
          [
            UI.Text({
              text: "外观设置",
              style: "titleLarge",
              color: "#e8edf7",
              fontWeight: "700"
            }),
            UI.Text({
              text: "改一项立刻生效，配置保存在插件目录的 theme.json",
              style: "bodySmall",
              color: "#8b96ad",
              maxLines: 2
            })
          ]
        ),
        UI.LazyColumn({ key: "style-list", weight: 1, fillMaxWidth: true }, blocks)
      ]
    );
  }

  /** 一行带左侧标签的控件，标签固定宽度，右边内容等分。 */
  function labeledRow(key, label, controls) {
    var cells = [
      UI.Text({
        key: key + "-lbl",
        text: label,
        style: "bodySmall",
        color: "#8b96ad",
        fontWeight: "700"
      })
    ];
    for (var i = 0; i < controls.length; i++) cells.push(controls[i]);
    return UI.Row(
      { key: key, fillMaxWidth: true, spacing: 4, verticalAlignment: "center" },
      cells
    );
  }

  /** 阅读页上方的紧凑外观浮层，展开时下方的卡片依然可见。 */
  function styleBar() {
    var nodes = [];

    /* 配色 */
    var modeKeys = ["dim", "dark", "light", "sepia", "porcelain"];
    var modeShort = { dim: "暮", dark: "夜", light: "晨", sepia: "纸", porcelain: "瓷" };
    var mBtns = [];
    for (var i = 0; i < modeKeys.length; i++) {
      mBtns.push(
        UI.Button({
          key: "m-" + modeKeys[i],
          text: modeShort[modeKeys[i]],
          weight: 1,
          enabled: theme.mode !== modeKeys[i],
          onClick: (function (k) {
            return function () { applyTheme({ mode: k }); };
          })(modeKeys[i])
        })
      );
    }
    nodes.push(labeledRow("row-mode", "配色", mBtns));

    /* 字号 */
    nodes.push(
      labeledRow("row-size", "字号", [
        UI.Button({
          key: "sz-minus",
          text: "−",
          weight: 1,
          enabled: Number(theme.size) > 80,
          onClick: function () { applyTheme({ size: Number(theme.size) - 5 }); }
        }),
        UI.Text({
          key: "sz-val",
          text: "字号 " + theme.size + "%",
          style: "bodySmall",
          color: "#e2c98a",
          fontWeight: "700"
        }),
        UI.Button({
          key: "sz-plus",
          text: "＋",
          weight: 1,
          enabled: Number(theme.size) < 140,
          onClick: function () { applyTheme({ size: Number(theme.size) + 5 }); }
        })
      ])
    );

    /* 行距 */
    nodes.push(
      labeledRow("row-lh", "行距", [
        UI.Button({
          key: "lh-minus",
          text: "−",
          weight: 1,
          enabled: Number(theme.lineHeight) > 80,
          onClick: function () { applyTheme({ lineHeight: Number(theme.lineHeight) - 5 }); }
        }),
        UI.Text({
          key: "lh-val",
          text: "行距 " + theme.lineHeight + "%",
          style: "bodySmall",
          color: "#e2c98a",
          fontWeight: "700"
        }),
        UI.Button({
          key: "lh-plus",
          text: "＋",
          weight: 1,
          enabled: Number(theme.lineHeight) < 200,
          onClick: function () { applyTheme({ lineHeight: Number(theme.lineHeight) + 5 }); }
        })
      ])
    );

    /* 字体：五个都要能点 */
    var fontKeys = ["serif", "sans", "kai", "youyuan", "system"];
    var fontShort = { serif: "宋", sans: "黑", kai: "楷", youyuan: "圆", system: "系" };
    var fBtns = [];
    for (var k = 0; k < fontKeys.length; k++) {
      fBtns.push(
        UI.Button({
          key: "f-" + fontKeys[k],
          text: fontShort[fontKeys[k]],
          weight: 1,
          enabled: !(theme.font === fontKeys[k] && !theme.fontFile),
          onClick: (function (key) {
            return function () { applyTheme({ font: key, fontFile: "", fontCustom: "" }); };
          })(fontKeys[k])
        })
      );
    }
    nodes.push(labeledRow("row-font", "字体", fBtns));

    /* 自定义字体单独一行，给足宽度 */
    var haveFont = !!theme.fontFile;
    nodes.push(
      labeledRow("row-own", "自带", [
        UI.Button({
          key: "own-on",
          text: haveFont ? "已启用你的字体" : "启用你的字体",
          weight: 2,
          enabled: !haveFont,
          onClick: function () {
            var p = themeLib.probeFontFile();
            if (p) applyTheme({ fontFile: p, fontCustom: "" });
          }
        }),
        UI.Button({
          key: "own-off",
          text: "用套装",
          weight: 1,
          enabled: haveFont,
          onClick: function () { applyTheme({ fontFile: "" }); }
        })
      ])
    );

    /* 断句与缩放 */
    nodes.push(
      labeledRow("row-misc", "断句", [
        UI.Button({
          key: "sb-toggle",
          text: theme.sentenceBreak ? "句号换行 开" : "句号换行 关",
          weight: 2,
          onClick: function () { applyTheme({ sentenceBreak: !theme.sentenceBreak }); }
        }),
        UI.Button({
          key: "adv-toggle",
          text: adv ? "收起" : "更多",
          weight: 1,
          onClick: function () { setAdv(!adv); }
        })
      ])
    );

    /* 展开后的强调色与复位 */
    if (adv) {
      var accentKeys = ["blue", "purple", "gold", "green", "rose", "mono"];
      var accentShort = { blue: "蓝", purple: "紫", gold: "金", green: "绿", rose: "玫", mono: "素" };
      var aBtns = [];
      for (var j = 0; j < accentKeys.length; j++) {
        aBtns.push(
          UI.Button({
            key: "a-" + accentKeys[j],
            text: accentShort[accentKeys[j]],
            weight: 1,
            enabled: theme.accent !== accentKeys[j],
            onClick: (function (key) {
              return function () { applyTheme({ accent: key }); };
            })(accentKeys[j])
          })
        );
      }
      nodes.push(labeledRow("row-accent", "强调", aBtns));

      nodes.push(
        labeledRow("row-zoom", "整页", [
          UI.Button({
            key: "zoom-minus",
            text: "−",
            weight: 1,
            enabled: Number(theme.zoom) > 80,
            onClick: function () { applyTheme({ zoom: Number(theme.zoom) - 10 }); }
          }),
          UI.Text({
            key: "zoom-val",
            text: "整页 " + theme.zoom + "%",
            style: "bodySmall",
            color: "#e2c98a",
            fontWeight: "700"
          }),
          UI.Button({
            key: "zoom-plus",
            text: "＋",
            weight: 1,
            enabled: Number(theme.zoom) < 200,
            onClick: function () { applyTheme({ zoom: Number(theme.zoom) + 10 }); }
          })
        ])
      );

      nodes.push(
        labeledRow("row-reset", "复位", [
          UI.Button({
            key: "reset-all",
            text: "恢复默认外观",
            weight: 1,
            onClick: function () {
              var def = themeLib.resolve(themeLib.DEFAULTS);
              setTheme(def);
              themeLib.save(def);
              setTick(tick + 1);
            }
          })
        ])
      );
    }

    return UI.Column(
      {
        key: "style-bar",
        fillMaxWidth: true,
        spacing: 4,
        padding: { horizontal: 12, vertical: 8 },
        modifier: ctx.Modifier
          .background({ value: "#1a2130", alpha: 0.98 }, { cornerRadius: 14 })
          .border(1, { value: "#7aa2f7", alpha: 0.30 }, { cornerRadius: 14 })
      },
      nodes
    );
  }

  function listScreen() {
    var items = [];
    var rows = chats || [];
    var Mod = ctx.Modifier;

    if (rows.length === 0) {
      items.push(
        UI.Text({
          key: "empty-state",
          text: busy ? "正在读取对话列表" : "没有读到对话，点下面的刷新重试",
          style: "bodyMedium",
          color: "#8b96ad",
          padding: { horizontal: 20, vertical: 24 }
        })
      );
    }

    function makeOpener(chatId) {
      return function () {
        openChat(chatId);
      };
    }

    /* 每张卡：标题、最新一条消息的开头、条数时间。两列并排，卡片化留白。 */
    var pair = [];
    for (var i = 0; i < rows.length; i++) {
      var c = rows[i];
      var meta = c.messageCount + " 条";
      var stamp = stampOf(c.updatedAt);
      if (stamp) meta = meta + " · " + stamp;
      if (c.isCurrent) meta = meta + " · 当前";

      pair.push(
        UI.Column(
          {
            key: "card-" + c.id,
            weight: 1,
            margin: { horizontal: 7, bottom: 8 },
            spacing: 7,
            padding: { horizontal: 12, vertical: 14 },
            modifier: Mod
              .clip({ cornerRadius: 18 })
              .background({ value: "#1e2536", alpha: 0.62 }, { cornerRadius: 18 })
              .border(1, { value: "#8ca0c8", alpha: 0.14 }, { cornerRadius: 18 })
              .combinedClickable({ onClick: makeOpener(c.id) })
          },
          [
            UI.Text({
              text: c.title,
              style: "bodyLarge",
              color: "#e8edf7",
              fontWeight: "600",
              maxLines: 2,
              overflow: "ellipsis"
            }),
            UI.Text({
              text: c.preview || "",
              style: "bodySmall",
              color: "#8e9bb2",
              maxLines: 3,
              overflow: "ellipsis"
            }),
            UI.Text({
              text: meta,
              style: "bodySmall",
              color: "#6b7890",
              maxLines: 1,
              overflow: "ellipsis"
            })
          ]
        )
      );

      if (pair.length === 2 || i === rows.length - 1) {
        if (pair.length === 1) {
          pair.push(UI.Text({ key: "filler-" + i, text: "", weight: 1, style: "bodySmall" }));
        }
        items.push(
          UI.Row({ key: "row-" + i, fillMaxWidth: true, padding: { horizontal: 4 } }, pair)
        );
        pair = [];
      }
    }

    return UI.Column(
      { fillMaxSize: true, backgroundColor: "#0b0d12", onLoad: refreshList },
      [
        UI.Column(
          {
            fillMaxWidth: true,
            padding: { horizontal: 16, vertical: 14 },
            spacing: 8
          },
          [
            UI.Text({
              text: "卡片渲染",
              style: "titleLarge",
              color: "#e8edf7",
              fontWeight: "700"
            }),
            UI.Text({
              text: rows.length + " 个对话 · 选一个进去读",
              style: "bodySmall",
              color: "#8b96ad"
            })
          ]
        ),
        UI.LazyColumn({ key: "chat-list", weight: 1, fillMaxWidth: true }, items),
        UI.Column(
          { fillMaxWidth: true, padding: { horizontal: 14, vertical: 10 }, spacing: 8 },
          [
            UI.Row(
              { key: "list-actions", fillMaxWidth: true, spacing: 8 },
              [
                UI.Button(
                  { key: "btn-refresh", onClick: refreshList, weight: 1 },
                  UI.Text({
                    text: busy ? "读取中" : "刷新列表",
                    style: "labelMedium",
                    color: "#0d1017",
                    fontWeight: "700"
                  })
                ),
                UI.Button(
                  { key: "btn-style", onClick: function () { setMode("appearance"); }, weight: 1 },
                  UI.Text({
                    text: "外观",
                    style: "labelMedium",
                    color: "#0d1017",
                    fontWeight: "700"
                  })
                )
              ]
            )
          ]
        )
      ]
    );
  }

  /** 阅读屏：WebView 占满上部，底部是翻页、外观、返回列表。 */
  function renderScreen() {
    var pageUrl = PAGE_URL + "?r=" + tick + "&c=" + String(pick || "");

    var canPrev = Number(pageNo) > 0;
    var canNext = Number(pageNo) < Number(totalPages) - 1;

    function gotoPage(target) {
      var next = Math.max(0, Number(target));
      if (next > Number(totalPages) - 1) next = Number(totalPages) - 1;
      if (next === Number(pageNo)) return;
      CUR_PAGE = next;
      setPageNo(next);
      /* 不推 tick。以前这里会重建 WebView，每翻一页都要把六兆多的页面
         重传一遍。现在只改页码，页面自己会来取新正文。 */
    }

    var pagerBar = totalPages > 1
      ? UI.Row(
          {
            fillMaxWidth: true,
            padding: { horizontal: 14, vertical: 8 },
            spacing: 8,
            verticalAlignment: "center"
          },
          [
            UI.Button({
              key: "page-prev",
              text: "上一页",
              enabled: canPrev,
              weight: 1,
              onClick: function () { gotoPage(Number(pageNo) - 1); }
            }),
            UI.Text({
              key: "page-hint",
              text: (Number(pageNo) + 1) + " / " + totalPages,
              style: "bodySmall",
              color: "#8b96ad"
            }),
            UI.Button({
              key: "page-next",
              text: "下一页",
              enabled: canNext,
              weight: 1,
              onClick: function () { gotoPage(Number(pageNo) + 1); }
            })
          ]
        )
      : null;

    /* 顺序从上到下：提示条、正文、翻页、外观面板、底部按钮。
       之前用位置下标插入，加了提示条之后翻页就被顶到了正文上面，
       这里改成按语义依次组装，谁在谁下面一眼能看出来。 */
    var children = [];

    if (Number(markHeld) > 0 || markToast) {
      children.push(
        UI.Column(
          {
            key: "mark-hint",
            fillMaxWidth: true,
            padding: { horizontal: 14, vertical: 6 }
          },
          [
            UI.Text({
              key: "mark-hint-text",
              text: markToast
                ? markToast
                : "已暂存 " + markHeld + " 段，翻页可继续划，点「同步到书」收尾",
              style: "bodySmall",
              color: markToast ? "#9ee8b8" : "#e2c98a"
            })
          ]
        )
      );
    }

    children.push(
      UI.WebView({
        weight: 1,
        fillMaxWidth: true,
        controller: controller,
        key: "turn_cards_webview_" + tick,
        url: pageUrl,
        javaScriptEnabled: true,
        domStorageEnabled: true,
        supportZoom: false,
        builtInZoomControls: false,
        displayZoomControls: false,
        useWideViewPort: true,
        loadWithOverviewMode: false,
        onInterceptRequest: handleRequest
      })
    );

    if (pagerBar) children.push(pagerBar);
    if (stylePanel) children.push(styleBar());

    children.push(
      UI.Column(
        {
          fillMaxWidth: true,
          padding: { horizontal: 14, vertical: 10 },
          spacing: 8
        },
        [
          UI.Row(
            { key: "render-actions", fillMaxWidth: true, spacing: 8 },
            [
              UI.Button(
                { key: "btn-back", onClick: backToList, weight: 1 },
                UI.Text({
                  text: "‹ 返回对话列表",
                  style: "labelMedium",
                  color: "#c8d3e6",
                  fontWeight: "700"
                })
              ),
              UI.Button(
                {
                  key: "btn-style2",
                  onClick: function () {
                    setStylePanel(!stylePanel);
                    if (stylePanel) setAdv(false);
                  },
                  weight: 1
                },
                UI.Text({
                  text: stylePanel ? "收起外观" : "外观",
                  style: "labelMedium",
                  color: "#c8d3e6",
                  fontWeight: "700"
                })
              )
            ]
          )
        ]
      )
    );

    return UI.Column(
      { fillMaxSize: true, backgroundColor: "#0b0d12" },
      children
    );
  }

  if (mode === "appearance") return appearanceScreen();
  return mode === "render" ? renderScreen() : listScreen();
}

exports.default = Screen;
exports.Screen = Screen;