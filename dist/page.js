"use strict";
/**
 * 渲染页面构造器。
 * 把若干 HTML 卡片拼成一份完整的暗色文档，交给 WebView 显示。
 */

var AMP = "\x26";

function escapeAttr(value) {
  var s = String(value === null || value === undefined ? "" : value);
  s = s.replace(/&/g, AMP + "amp;");
  s = s.replace(/</g, AMP + "lt;");
  s = s.replace(/>/g, AMP + "gt;");
  s = s.replace(/"/g, AMP + "quot;");
  s = s.replace(/'/g, AMP + "#39;");
  return s;
}

function formatTime(ts) {
  try {
    var d = new Date(Number(ts) || 0);
    if (isNaN(d.getTime())) return "";
    var pad = function (n) { return n < 10 ? "0" + n : String(n); };
    return pad(d.getMonth() + 1) + "/" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  } catch (e) {
    return "";
  }
}

function wrapCard(html, meta) {
  var stamp = meta ? '<span class="stamp">' + escapeAttr(meta) + "</span>" : "";
  return '\n<section class="card">\n<div class="card-meta">' + stamp +
    '</div>\n<div class="card-body">' + html + "</div>\n</section>\n";
}

function emptyState(message) {
  return '<div class="empty">' +
    '<div class="empty-icon">◇</div>' +
    '<p class="empty-title">' + escapeAttr(message || "还没有可渲染的卡片") + "</p>" +
    '<p class="empty-hint">让 AI 在回复里用 html 围栏写一张卡片，回到这里下拉刷新即可。</p>' +
    "</div>";
}

var BASE_CSS = [
  ":root{color-scheme:dark;",
  "--bg:#0d1017;--panel:rgba(22,27,38,.94);--line:rgba(120,140,180,.16);",
  "--line2:rgba(120,140,180,.28);--text:#e8edf7;--muted:#8b96ad;--dim:#5f6a80;",
  "--accent:#7aa2f7;--accent2:#bb9af7;--gold:#e0af68;--teal:#7dcfff;}",
  "*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}",
  "html,body{margin:0;padding:0;background:var(--bg);}",
  "body{font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;",
  "color:var(--text);line-height:1.75;font-size:15px;",
  "background:radial-gradient(1100px 520px at 12% -12%,rgba(122,162,247,.10),transparent 62%),",
  "radial-gradient(900px 460px at 92% 4%,rgba(187,154,247,.09),transparent 58%),",
  "linear-gradient(180deg,#0d1017,#0a0d13);background-attachment:fixed;padding:18px 14px 64px;}",
  ".shell{max-width:760px;margin:0 auto;}",
  ".masthead{margin:6px 0 26px;padding:20px 22px;border-radius:20px;",
  "background:linear-gradient(135deg,rgba(122,162,247,.10),rgba(187,154,247,.07));",
  "border:1px solid var(--line2);",
  "box-shadow:0 18px 44px -22px rgba(0,0,0,.85),inset 0 1px 0 rgba(255,255,255,.05);}",
  ".eyebrow{font-size:11px;letter-spacing:.26em;text-transform:uppercase;",
  "color:var(--accent);font-weight:700;margin:0 0 8px;}",
  ".masthead h1{margin:0;font-size:22px;font-weight:700;}",
  ".masthead .sub{margin:8px 0 0;color:var(--muted);font-size:13px;}",
  ".card{margin:0 0 22px;border-radius:20px;overflow:hidden;background:var(--panel);",
  "border:1px solid var(--line2);position:relative;",
  "box-shadow:0 20px 48px -26px rgba(0,0,0,.92),inset 0 1px 0 rgba(255,255,255,.045);}",
  ".card::before{content:'';position:absolute;top:0;left:0;right:0;height:2px;",
  "background:linear-gradient(90deg,var(--accent),var(--accent2),var(--gold));opacity:.75;}",
  ".card-meta{padding:12px 22px 0;min-height:12px;}",
  ".stamp{display:inline-block;font-size:11px;letter-spacing:.1em;",
  "color:var(--dim);font-variant-numeric:tabular-nums;}",
  ".card-body{padding:14px 22px 24px;}",
  ".card-body>*:first-child{margin-top:0;}",
  ".card-body>*:last-child{margin-bottom:0;}",
  ".card-body h1,.card-body h2,.card-body h3,.card-body h4{margin:20px 0 10px;line-height:1.35;font-weight:700;}",
  ".card-body h1{font-size:21px;}.card-body h2{font-size:18px;}",
  ".card-body h3{font-size:16px;}.card-body h4{font-size:14px;color:var(--muted);}",
  ".card-body h2::after{content:'';display:block;height:1px;margin-top:10px;",
  "background:linear-gradient(90deg,var(--line2),transparent);}",
  ".card-body p{margin:10px 0;color:#d3dae8;}",
  ".card-body strong,.card-body b{color:#fff;font-weight:700;}",
  ".card-body em,.card-body i{color:var(--accent2);font-style:italic;}",
  ".card-body a{color:var(--teal);text-decoration:none;border-bottom:1px solid rgba(125,207,255,.32);}",
  ".card-body ul,.card-body ol{margin:12px 0;padding-left:22px;}",
  ".card-body li{margin:6px 0;color:#d3dae8;}.card-body li::marker{color:var(--accent);}",
  ".card-body blockquote{margin:16px 0;padding:12px 16px;border-left:3px solid var(--accent);",
  "border-radius:0 12px 12px 0;background:rgba(122,162,247,.07);color:#c2cde0;font-style:italic;}",
  ".card-body blockquote p{margin:0;color:inherit;}",
  ".card-body hr{border:0;height:1px;margin:20px 0;",
  "background:linear-gradient(90deg,transparent,var(--line2),transparent);}",
  ".card-body table{width:100%;border-collapse:separate;border-spacing:0;margin:16px 0;",
  "font-size:14px;border-radius:14px;overflow:hidden;border:1px solid var(--line2);}",
  ".card-body thead th{background:rgba(122,162,247,.10);color:var(--accent);",
  "font-weight:700;font-size:12px;letter-spacing:.1em;text-transform:uppercase;",
  "padding:12px 14px;text-align:left;border-bottom:1px solid var(--line2);}",
  ".card-body tbody td{padding:11px 14px;color:#ccd5e6;",
  "border-bottom:1px solid rgba(120,140,180,.08);}",
  ".card-body tbody tr:last-child td{border-bottom:0;}",
  ".card-body tbody tr:nth-child(even){background:rgba(255,255,255,.018);}",
  ".card-body code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;",
  "padding:2px 7px;border-radius:6px;background:rgba(122,162,247,.13);color:var(--teal);}",
  ".card-body pre{margin:16px 0;padding:16px 18px;border-radius:14px;overflow-x:auto;",
  "background:rgba(0,0,0,.34);border:1px solid var(--line);}",
  ".card-body pre code{background:none;padding:0;color:#c8d3e8;font-size:13px;}",
  ".card-body img{max-width:100%;height:auto;border-radius:12px;display:block;margin:12px 0;}",
  ".empty{text-align:center;padding:64px 24px;border-radius:20px;",
  "border:1px dashed var(--line2);background:rgba(255,255,255,.014);}",
  ".empty-icon{font-size:40px;color:var(--dim);margin-bottom:14px;opacity:.55;}",
  ".empty-title{margin:0 0 8px;color:var(--muted);font-size:15px;}",
  ".empty-hint{margin:0;color:var(--dim);font-size:13px;line-height:1.7;}",
  "@media(max-width:480px){body{padding:12px 10px 48px;font-size:14px;}",
  ".masthead{padding:16px 18px;border-radius:16px;}.masthead h1{font-size:19px;}",
  ".card{border-radius:16px;}.card-meta{padding:10px 16px 0;}",
  ".card-body{padding:12px 16px 20px;}.card-body table{font-size:13px;}",
  ".card-body thead th{padding:10px 11px;font-size:11px;}.card-body tbody td{padding:9px 11px;}}"
].join("\n");

/**
 * 生成完整页面。
 * @param {Array} cards 卡片数组 [{html, timestamp}]
 * @param {Object} options {title, subtitle, emptyMessage}
 */
function buildPage(cards, options) {
  var opts = options || {};
  var list = Array.isArray(cards) ? cards : [];
  var body = "";
  var i;

  if (list.length === 0) {
    body = emptyState(opts.emptyMessage);
  } else {
    for (i = 0; i < list.length; i++) {
      var item = list[i] || {};
      body += wrapCard(String(item.html || ""), formatTime(item.timestamp));
    }
  }

  var title = opts.title || "卡片渲染";
  var subtitle = opts.subtitle || (list.length > 0 ? "共 " + list.length + " 张" : "等待内容");

  return "<!doctype html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\">\n" +
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">\n" +
    "<title>" + escapeAttr(title) + "</title>\n<style>\n" + BASE_CSS + "\n</style>\n</head>\n<body>\n" +
    "<div class=\"shell\">\n<header class=\"masthead\">\n<p class=\"eyebrow\">Render</p>\n" +
    "<h1>" + escapeAttr(title) + "</h1>\n<p class=\"sub\">" + escapeAttr(subtitle) + "</p>\n" +
    "</header>\n" + body + "\n</div>\n</body>\n</html>";
}

exports.buildPage = buildPage;
exports.escapeAttr = escapeAttr;
