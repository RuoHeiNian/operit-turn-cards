"use strict";
/**
 * 渲染页面构造器。
 * 纵向流式布局：每条消息一个独立圆角卡片，往下滚动阅读。
 * 不依赖翻页脚本，脚本失效时所有内容依然可见。
 * 卡片放进 iframe，用自己的文档承载，卡片里写的样式不会污染整页排版。
 */

var AMP = "\x26";

var themeLib = require("./theme.js");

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
  if (ts === null || ts === undefined || ts === "") return "";
  var n = Number(ts);
  var d = isNaN(n) ? new Date(String(ts)) : new Date(n);
  if (isNaN(d.getTime())) return "";
  var pad = function (v) { return v < 10 ? "0" + v : String(v); };
  return pad(d.getMonth() + 1) + "/" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
}

function cardDoc(html) {
  return "<!doctype html><html><head><meta charset=\"utf-8\">" +
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
    "<style>html,body{margin:0;padding:0;background:transparent;}" +
    "body{font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;" +
    "color:#e8edf7;font-size:15px;line-height:1.7;word-break:break-word;}" +
    "img{max-width:100%;height:auto;}</style></head><body>" +
    String(html || "") + "</body></html>";
}

var quoteSeq = 0;

/* 引号着色只按出现顺序轮换，与说话人无关，每生成一页就从头开始。 */
function colorizeQuotes(html) {
  var s = String(html || "");
  if (s.indexOf("\u201C") < 0) return s;
  return s.replace(/\u201C([^\u201C\u201D]*)\u201D/g, function (whole, inner) {
    var cls = "q" + (quoteSeq % 8);
    quoteSeq++;
    return '<span class="' + cls + '">\u201C' + inner + '\u201D</span>';
  });
}

function inline(s) {
  var out = s
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  return colorizeQuotes(out);
}

function paragraph(block) {
  var lines = block.split("\n");
  var kept = [];
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].replace(/[ \t]+$/, "");
    if (line.trim() === "") continue;
    kept.push(line);
  }
  return "<p>" + inline(escapeAttr(kept.join("\n"))).replace(/\n/g, "<br>") + "</p>";
}

function renderNarrative(raw) {
  var text = String(raw === null || raw === undefined ? "" : raw).replace(/\r\n?/g, "\n").trim();
  if (!text) return "";

  var blocks = text.split(/\n{2,}/);
  var out = [];
  for (var i = 0; i < blocks.length; i++) {
    var block = blocks[i].trim();
    if (!block) continue;

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(block)) {
      out.push("<hr>");
      continue;
    }

    var head = block.match(/^(#{1,6})\s+(.*)$/);
    if (head) {
      var lv = Math.min(6, head[1].length + 1);
      out.push("<h" + lv + ">" + inline(escapeAttr(head[2].trim())) + "</h" + lv + ">");
      continue;
    }

    if (/^>/.test(block)) {
      var quoteLines = block.split("\n");
      var quoted = [];
      for (var q = 0; q < quoteLines.length; q++) {
        quoted.push(quoteLines[q].replace(/^>\s?/, ""));
      }
      out.push("<blockquote>" + paragraph(quoted.join("\n")) + "</blockquote>");
      continue;
    }

    if (/^(\-|\*|\+)\s+/.test(block)) {
      var ulines = block.split("\n");
      var lis = [];
      for (var u = 0; u < ulines.length; u++) {
        if (!/^(\-|\*|\+)\s+/.test(ulines[u])) continue;
        lis.push("<li>" + inline(escapeAttr(ulines[u].replace(/^(\-|\*|\+)\s+/, ""))) + "</li>");
      }
      if (lis.length) out.push("<ul>" + lis.join("") + "</ul>");
      continue;
    }

    if (/^\d+[.、)]\s+/.test(block)) {
      var olines = block.split("\n");
      var ols = [];
      for (var o = 0; o < olines.length; o++) {
        if (!/^\d+[.、)]\s+/.test(olines[o])) continue;
        ols.push("<li>" + inline(escapeAttr(olines[o].replace(/^\d+[.、)]\s+/, ""))) + "</li>");
      }
      if (ols.length) out.push("<ol>" + ols.join("") + "</ol>");
      continue;
    }

    out.push(paragraph(block));
  }
  return out.join("\n");
}

function emptyState(message) {
  return '<div class="empty">' +
    '<div class="empty-icon">◇</div>' +
    '<p class="empty-title">' + escapeAttr(message || "还没有可读的内容") + "</p>" +
    '<p class="empty-hint">让 AI 在回复里写正文，也可以顺手带一张 html 卡片，再回到这里刷新。</p>' +
    "</div>";
}

var BASE_CSS = [
  ":root{color-scheme:dark;--panel:rgba(21,26,37,.74);--line:rgba(140,160,200,.14);",
  "--line2:rgba(140,160,200,.24);--text:#e6ecf8;--muted:#8b96ad;--dim:#5f6a80;",
  "--accent:#7aa2f7;--accent2:#bb9af7;--gold:#e0af68;--teal:#7dcfff;}",
  "*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}",
  "html,body{margin:0;padding:0}",
  "body{font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;",
  "color:var(--text);line-height:1.7;font-size:15px;padding:18px 13px 34px;",
  "background:radial-gradient(900px 520px at 14% -12%,rgba(122,162,247,.10),transparent 60%),",
  "radial-gradient(820px 460px at 96% 0%,rgba(187,154,247,.08),transparent 56%),",
  "linear-gradient(180deg,#0b0d12,#090b10);background-attachment:fixed;}",
  ".book{max-width:700px;margin:0 auto;display:flex;flex-direction:column;gap:18px;}",
  ".page{position:relative;overflow:hidden;border-radius:22px;padding:20px 18px 22px;",
  "background:var(--panel);border:1px solid var(--line2);",
  "box-shadow:0 18px 44px -30px rgba(0,0,0,.92),inset 0 1px 0 rgba(255,255,255,.04);}",
  ".page::before{content:'';position:absolute;top:0;left:0;right:0;height:2px;",
  "background:linear-gradient(90deg,var(--accent),var(--accent2));opacity:.55;}",
  ".page[data-role=\"user\"]::before{background:linear-gradient(90deg,var(--gold),var(--accent2));opacity:.5;}",
  ".page-head{display:flex;align-items:center;gap:10px;margin:0 0 15px;",
  "padding-bottom:11px;border-bottom:1px solid var(--line);}",
  ".tag{font-size:11px;letter-spacing:.2em;padding:4px 11px;border-radius:999px;",
  "border:1px solid rgba(122,162,247,.3);color:var(--accent);background:rgba(122,162,247,.08);}",
  ".page[data-role=\"user\"] .tag{color:var(--gold);",
  "border-color:rgba(224,175,104,.3);background:rgba(224,175,104,.08);}",
  ".time{margin-left:auto;font-size:11.5px;color:var(--dim);",
  "letter-spacing:.08em;font-variant-numeric:tabular-nums;}",
  ".story{font-family:'Noto Serif SC','Songti SC','STSong',Georgia,serif;",
  "font-size:17px;line-height:2;letter-spacing:.01em;color:#dbe2f3;",
  "text-align:justify;word-break:break-word;}",
  ".page[data-role=\"user\"] .story{color:#ccd6ec;font-size:16px}",
  ".story p{margin:0 0 1em;text-indent:2em}",
  ".story h2,.story h3,.story h4,.story h5{margin:1.4em 0 .65em;",
  "line-height:1.4;font-weight:700;text-indent:0;color:#f2f6ff}",
  ".story h2{font-size:19px}.story h3{font-size:17px}.story h4{font-size:16px;color:var(--muted)}",
  ".story blockquote{margin:1.2em 0;padding:.65em .95em;border-left:2px solid var(--accent);",
  "background:rgba(122,162,247,.07);color:#c3cee4;font-style:italic;border-radius:0 10px 10px 0}",
  ".story blockquote p{margin:0;text-indent:0}",
  ".story ul,.story ol{margin:.9em 0;padding-left:1.5em}",
  ".story li{margin:.3em 0;text-indent:0}",
  ".story hr{border:0;height:1px;margin:1.5em 0;",
  "background:linear-gradient(90deg,transparent,var(--line2),transparent)}",
  ".story strong{color:#fff}",
  ".story em{color:var(--accent2);font-style:italic}",
  ".story code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em;",
  "padding:2px 6px;border-radius:6px;background:rgba(122,162,247,.14);color:var(--teal)}",
  ".cards{display:grid;gap:14px;margin:18px 0 0}",
  ".page-solo{overflow:visible}",
  ".page-solo .cards{margin:0}",
  ".page-composer{padding-bottom:18px}",
  ".composer{margin:18px 0 0;display:flex;flex-direction:column;gap:10px}",
  ".composer textarea{width:100%;box-sizing:border-box;min-height:96px;resize:vertical;",
  "padding:12px 14px;border-radius:14px;background:rgba(30,37,54,.72);color:#e8edf7;",
  "border:1px solid rgba(140,160,200,.22);font:inherit;font-size:15px;line-height:1.6;",
  "outline:none;}",
  ".composer textarea:focus{border-color:rgba(122,162,247,.55)}",
  ".composer-bar{display:flex;align-items:center;justify-content:space-between;gap:12px}",
  ".composer-status{font-size:13px;color:#8b96ad}",
  "#tc-send{padding:10px 22px;border-radius:12px;border:1px solid rgba(122,162,247,.45);",
  "background:rgba(122,162,247,.16);color:#c8d3e6;font-size:14px;font-weight:600;cursor:pointer;}",
  "#tc-send:disabled{opacity:.45;cursor:default}",
  ".nav{display:flex;justify-content:space-between;align-items:center;gap:10px;",
  "max-width:700px;margin:0 auto 18px;font-size:13px;color:#8b96ad;}",
  ".nav a{color:#a8c0ff;text-decoration:none;padding:9px 16px;border-radius:12px;",
  "background:rgba(122,162,247,.13);border:1px solid rgba(122,162,247,.26);}",
  ".nav .navidx{opacity:.72;letter-spacing:.06em;}",
  ".nav .navoff{opacity:.35;padding:9px 16px;}",
  ".card-frame{width:100%;height:90px;border:0;display:block;",
  "background:transparent;overflow:hidden;border-radius:14px}",
  ".empty{text-align:center;padding:60px 24px;border-radius:22px;",
  "border:1px dashed var(--line2);background:rgba(255,255,255,.014);}",
  ".empty-icon{font-size:38px;color:var(--dim);margin-bottom:12px;opacity:.55}",
  ".empty-title{margin:0 0 8px;color:var(--muted);font-size:15px}",
  ".empty-hint{margin:0;color:var(--dim);font-size:13px;line-height:1.75}",
  ".q0{color:#7aa2f7}.q1{color:#e0af68}.q2{color:#9ece6a}.q3{color:#f7768e}",
  ".q4{color:#bb9af7}.q5{color:#7dcfff}.q6{color:#ff9e64}.q7{color:#73daca}",
  "@media(max-width:480px){body{padding:14px 10px 26px;font-size:14.5px}",
  ".book{gap:14px}.page{border-radius:18px;padding:17px 15px 19px}",
  ".story{font-size:16.5px;line-height:1.95}}"
].join("\n");

/**
 * 把主题变量注入到基础 CSS 里。
 * 做法是替换掉 :root 段、body 段的背景与字号、.story 段的字体与行高，
 * 其余规则原样保留。这样新增主题只需要改 theme.js，不用动这份样式表。
 */
function buildCss(tk) {
  var css = BASE_CSS;

  if (tk.fontFace) css = tk.fontFace + "\n" + css;

  css = css.replace(/:root\{[\s\S]*?\}/, tk.root);

  css = css.replace(
    /body\{font-family:[^}]*\}/,
    "body{font-family:" + tk.font + ";" +
    "color:var(--text);line-height:1.7;font-size:" + tk.size + "px;" +
    "padding:18px 13px 34px;background:" + tk.bg + ";background-attachment:fixed;}"
  );

  css = css.replace(
    /\.story\{[^}]*\}/,
    ".story{font-family:" + tk.storyFont + ";" +
    "font-size:" + tk.storySize + "px;" +
    "line-height:" + tk.lineHeight + ";" +
    "letter-spacing:.01em;color:" + tk.bodyText + ";" +
    "text-align:justify;word-break:break-word;}"
  );

  css = css.replace(/\.page\[data-role="user"\] \.story\{[^}]*\}/,
    '.page[data-role="user"] .story{color:' + tk.bodyText + ';opacity:.92;}');

  css = css.replace(/\.story strong\{color:#fff\}/,
    ".story strong{color:" + (tk.mode.scheme === "light" ? "#111820" : "#ffffff") + "}");

  css = css.replace(/\.story h2,\.story h3,\.story h4,\.story h5\{[^}]*color:#f2f6ff\}/,
    ".story h2,.story h3,.story h4,.story h5{margin:1.4em 0 .65em;" +
    "line-height:1.4;font-weight:700;text-indent:0;color:" + tk.text + "}");

  css = css.replace(/\.book\{max-width:700px/, ".book{max-width:" + tk.width + "px");
  css = css.replace(/max-width:700px;margin:0 auto 18px/, "max-width:" + tk.width + "px;margin:0 auto 18px");

  return css;
}

var PAGE_JS = [
  "(function(){",
  "  var frames = [].slice.call(document.querySelectorAll('.card-frame'));",
  "  function fit(f){",
  "    try{",
  "      var d = f.contentDocument;",
  "      if (!d || !d.body) { return; }",
  "      f.style.height = '20px';",
  "      var h = d.body.scrollHeight;",
  "      var r = d.body.getBoundingClientRect();",
  "      if (r && r.height > h) { h = r.height; }",
  "      if (!(h > 0)) { h = 90; }",
  "      f.style.height = Math.round(h + 2) + 'px';",
  "    }catch(e){}",
  "  }",
  "  for (var i = 0; i < frames.length; i++) {",
  "    (function(f){",
  "      f.addEventListener('load', function(){",
  "        fit(f);",
  "        try{",
  "          var d = f.contentDocument;",
  "          if (window.ResizeObserver && d && d.body) {",
  "            var ro = new ResizeObserver(function(){ fit(f); });",
  "            ro.observe(d.body);",
  "          }",
  "          var imgs = d.querySelectorAll('img');",
  "          for (var k = 0; k < imgs.length; k++) {",
  "            imgs[k].addEventListener('load', function(){ fit(f); });",
  "            imgs[k].addEventListener('error', function(){ fit(f); });",
  "          }",
  "        }catch(e){}",
  "        setTimeout(function(){ fit(f); }, 200);",
  "      });",
  "      var src = f.getAttribute('data-src') || '';",
  "      if (src) f.src = src;",
  "      fit(f);",
  "      setTimeout(function(){ fit(f); }, 60);",
  "      setTimeout(function(){ fit(f); }, 300);",
  "    })(frames[i]);",
  "  }",
  "})();"
 ].join("\n");

var VOID_TAGS = {
  br: 1, hr: 1, img: 1, input: 1, meta: 1, link: 1, area: 1, base: 1,
  col: 1, embed: 1, param: 1, source: 1, track: 1, wbr: 1
};

/**
 * 把一段可能缺胳膊少腿的卡片 HTML 修成平衡的。
 * 做法是扫一遍标签，用栈记账：开标签压栈，闭标签只认栈里最近的那个，
 * 对不上的闭标签直接丢掉，跑到末尾还有没关的，按倒序补齐。
 * 修完之后，这张卡再怎么残缺也只是自己多几个 div，不会把外层页面撕开，
 * 导航按钮也就不会再被卷进正文里。
 */
function fixHtml(html) {
  var s = String(html || "");
  var bodyMatch = s.match(/<body([^>]*)>/i);
  var bodyStyle = "";
  if (bodyMatch) {
    var sm = String(bodyMatch[1] || "").match(/style\s*=\s*"([\s\S]*?)"/i);
    if (sm) bodyStyle = sm[1];
  }
  s = s.replace(/<!doctype[^>]*>/gi, "");
  s = s.replace(/<\/?html[^>]*>/gi, "");
  s = s.replace(/<head[^>]*>/gi, "");
  s = s.replace(/<\/head>/gi, "");
  s = s.replace(/<\/?body[^>]*>/gi, "");
  s = s.replace(/<script[\s\S]*?<\/script>/gi, "");

  var out = "";
  var stack = [];
  var re = /<\/?([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g;
  var last = 0;
  var m;
  while ((m = re.exec(s)) !== null) {
    out += s.slice(last, m.index);
    last = re.lastIndex;
    var full = m[0];
    var tag = m[1].toLowerCase();
    var isClose = full.charAt(1) === "/";
    var selfClose = /\/>$/.test(full);

    if (VOID_TAGS[tag] || selfClose) {
      out += full;
      continue;
    }
    if (isClose) {
      var idx = stack.lastIndexOf(tag);
      if (idx < 0) {
        continue;
      }
      while (stack.length - 1 > idx) {
        out += "</" + stack.pop() + ">";
      }
      stack.pop();
      out += full;
    } else {
      stack.push(tag);
      out += full;
    }
  }
  out += s.slice(last);
  while (stack.length) {
    out += "</" + stack.pop() + ">";
  }
  return { html: out, style: bodyStyle };
}

function cardInline(html, tk) {
  var fixed = fixHtml(html);

  /* 卡片里的 <style> 不能直接扔进主文档，body 选择器会把整页改掉。
     这里把每条规则的选择器都套上本卡片的唯一作用域，样式只落在自己身上。 */
  var uid = "c" + (Math.random().toString(36).slice(2, 9));
  var scope = ".card-" + uid;
  var cssOut = "";

  fixed.html = fixed.html.replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, function (_m, _a, css) {
    cssOut += scopeCss(css, scope);
    return "";
  });

  var style = fixed.style || "";
  style = style.replace(/"/g, "'").replace(/^;+/, "").replace(/;;+/g, ";");
  if (style && style.charAt(style.length - 1) !== ";") style += ";";
  /* 卡片没写底色时，用当前主题的卡片底色补上，换主题时跟着换。 */
  var defBg = (tk && tk.cardBg) || "#252d3e";
  var defColor = (tk && tk.cardText) || "#ece8f6";
  if (style.indexOf("background") < 0) style += ";background:" + defBg + ";";
  if (style.indexOf("color") < 0) style += ";color:" + defColor + ";";
  if (style.indexOf("padding") < 0) style += ";padding:14px;";
  style += ";overflow:hidden;border-radius:14px;";
  style = style.replace(/^;+/, "").replace(/;;+/g, ";");

  return '<div class="card-inline ' + scope.slice(1) + '" style="' + style + '">' +
    (cssOut ? "<style>" + cssOut + "</style>" : "") +
    fixed.html + "</div>";
}

/**
 * 把一条规则的每个选择器都挂到 scope 下面。
 * html / body / :root 这种根选择器直接换成 scope 本身，
 * 其余普通选择器前面补上 scope 前缀，这样 .t 只命中本卡片里的 .t。
 */
function scopeCss(css, scope) {
  var s = String(css || "").replace(/\/\*[\s\S]*?\*\//g, "");
  var out = "";
  var parts = s.split("}");
  for (var i = 0; i < parts.length; i++) {
    var part = parts[i];
    var open = part.indexOf("{");
    if (open < 0) continue;
    var sel = part.slice(0, open).trim();
    var body = part.slice(open + 1);
    if (!sel || !body.trim()) continue;

    if (sel.charAt(0) === "@") {
      continue;
    }

    var pieces = sel.split(",");
    var scoped = [];
    for (var j = 0; j < pieces.length; j++) {
      var one = pieces[j].trim();
      if (!one) continue;
      var mapped = one.replace(/^(html|body|:root)(?=[\s>+~.:#\[]|$)/i, scope);
      if (mapped === one) mapped = scope + " " + one;
      scoped.push(mapped);
    }
    if (scoped.length) out += scoped.join(",") + "{" + body + "}";
  }
  return out;
}

/**
 * 卡片走 iframe，用 srcdoc 带完整文档。
 * 卡片里的标签就算缺闭合、样式就算写死，也只在自己的文档里生效，
 * 不会把外层页面结构撕开，导航和后面的卡片都能正常落位。
 * 高度交给 PAGE_JS 里的 fit() 自适应。
 */
function cardFrame(html) {
  var s = String(html || "");
  var doc;
  if (/<html[\s>]/i.test(s)) {
    doc = s;
  } else {
    doc = "<!doctype html><html><head><meta charset=\"utf-8\">" +
      "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
      "</head><body style=\"margin:0;background:transparent;\">" + s + "</body></html>";
  }
  var esc = doc
    .replace(/&/g, "\u0026amp;")
    .replace(/"/g, "\u0026quot;")
    .replace(/</g, "\u0026lt;")
    .replace(/>/g, "\u0026gt;");
  return '<iframe class="card-frame" scrolling="no" srcdoc="' + esc + '"></iframe>';
}

/**
 * 有 blocks 时按原文顺序交替渲染：读到文字块就接一段正文，
 * 读到卡片块就当场插一张卡，卡片落在它原本的位置上。
 * 没有 blocks 的旧数据退回「正文 + 底部卡片墙」的排法。
 */
function pageSection(item, tk) {
  var it = item || {};
  var role = it.role === "user" ? "user" : "ai";
  var label = role === "user" ? "我" : "回应";
  var inner = "";

  var blocks = it.blocks;
  if (blocks && blocks.length) {
    for (var b = 0; b < blocks.length; b++) {
      var blk = blocks[b];
      if (!blk) continue;
      if (blk.type === "card") {
        if (blk.value) inner += '<div class="cards">' + cardInline(blk.value, tk) + "</div>";
        continue;
      }
      var part = renderNarrative(blk.value);
      if (part) inner += '<article class="story">' + part + "</article>";
    }
  } else {
    var story = renderNarrative(it.text);
    var list = it.cards || [];
    var frames = "";
    for (var i = 0; i < list.length; i++) {
      frames += cardInline(list[i], tk);
    }
    if (story) inner += '<article class="story">' + story + "</article>";
    if (frames) inner += '<div class="cards">' + frames + "</div>";
  }

  return '<section class="page" data-role="' + role + '">' +
    '<header class="page-head"><span class="tag">' + label + "</span>" +
    '<span class="time">' + escapeAttr(formatTime(it.timestamp)) + "</span></header>" +
    inner +
    "</section>";
}

/**
 * 单节超预算时，按内容块边界切成能装下的多块。
 * 每一块都重新补上 section 外壳和页头，任意一块单独渲染都是完整卡片。
 */
function splitSection(html, budget, role) {
  var s = String(html || "");
  var r = role === "user" ? "user" : "ai";
  var headMatch = s.match(/^<section[^>]*>([\s\S]*?)<\/header>/);
  var head = headMatch ? headMatch[1] + "</header>" : "";
  var inner = s.replace(/^<section[^>]*>/, "").replace(/<\/section>$/, "");
  if (head) inner = inner.slice(head.length);

  function wrap(chunk) {
    return '<section class="page" data-role="' + r + '">' + head + chunk + "</section>";
  }

  var out = [];
  var parts = inner.split(/(?=<div class="cards">)|(?=<article class="story">)/);
  var current = "";
  for (var i = 0; i < parts.length; i++) {
    var piece = parts[i];
    if (piece.length > budget) {
      if (current) { out.push(wrap(current)); current = ""; }
      for (var k = 0; k < piece.length; k += budget) {
        out.push(wrap(piece.slice(k, k + budget)));
      }
      continue;
    }
    if (current && (current.length + piece.length) > budget) {
      out.push(wrap(current));
      current = "";
    }
    current += piece;
  }
  if (current) out.push(wrap(current));
  if (out.length === 0) out.push(wrap(""));
  return out;
}

/**
 * 取正文里的完整块。切分只发生在这些块之间，段落本身不被切开。
 */
function storyPieces(html) {
  var s = String(html || "");
  var parts = s.match(/<p[\s\S]*?<\/p>|<h\d[\s\S]*?<\/h\d>|<ul[\s\S]*?<\/ul>|<ol[\s\S]*?<\/ol>|<blockquote[\s\S]*?<\/blockquote>|<hr>/g);
  if (!parts || parts.length === 0) parts = s ? [s] : [];
  return parts;
}

/** 单段就超预算时，退到句末标点处切，绝不切在字中间。 */
function chopBySentence(piece, room) {
  var out = [];
  var rest = String(piece || "");
  var marks = "\u3002\uff01\uff1f\uff1b\u2026\u201d";
  var floor = Math.max(60, Math.floor(room * 0.45));
  while (rest.length > room) {
    var win = rest.slice(0, room);
    var cut = -1;
    for (var i = win.length - 1; i >= floor; i--) {
      if (marks.indexOf(win.charAt(i)) >= 0) { cut = i; break; }
    }
    if (cut < 0) cut = room - 1;
    out.push(rest.slice(0, cut + 1));
    rest = rest.slice(cut + 1);
  }
  if (rest) out.push(rest);
  return out;
}

/** 把一段正文拆成不超过 room 的完整段落序列。 */
function atomicPieces(story, room) {
  var raw = storyPieces(story);
  var out = [];
  for (var i = 0; i < raw.length; i++) {
    var p = raw[i];
    if (!p) continue;
    if (p.length <= room) { out.push(p); continue; }
    var chopped = chopBySentence(p, room);
    for (var k = 0; k < chopped.length; k++) {
      if (chopped[k]) out.push(chopped[k]);
    }
  }
  return out;
}

/**
 * 把条目切成若干页，返回 HTML 字符串数组。
 *
 * 两条规矩：
 *   正文只在段落之间翻页，一段话永远完整落在同一页；
 *   卡片各自独占一页，多张卡挤一页会被宿主截掉后几张。
 */
function paginate(items, options) {
  quoteSeq = 0;
  var opts = options || {};
  var list = Array.isArray(items) ? items : [];
  var budget = Number(opts.pageBudget || 3500);
  var TAIL = "</article></section>";
  var tk = themeLib.tokens(opts.theme || {});

  var pages = [];
  var curOpen = "";
  var curInner = "";
  var curRoom = 0;
  var curRole = "";

  function closeText() {
    if (curInner) pages.push(curOpen + curInner + TAIL);
    curOpen = "";
    curInner = "";
    curRoom = 0;
    curRole = "";
  }

  function openText(role, head) {
    curOpen = '<section class="page" data-role="' + role + '">' + head + '<article class="story">';
    curInner = "";
    curRole = role;
    curRoom = budget - curOpen.length - TAIL.length;
    if (curRoom < 400) curRoom = 400;
  }

  function addText(role, head, story) {
    if (!curOpen || curRole !== role) {
      closeText();
      openText(role, head);
    }
    var atoms = atomicPieces(story, curRoom);
    for (var i = 0; i < atoms.length; i++) {
      var atom = atoms[i];
      if (!atom) continue;
      if (curInner && (curInner.length + atom.length) > curRoom) {
        closeText();
        openText(role, head);
      }
      curInner += atom;
    }
  }

  function addCard(role, head, cardHtml) {
    closeText();
    pages.push('<section class="page page-solo" data-role="' + role + '">' + head +
      '<div class="cards">' + cardHtml + "</div></section>");
  }

  if (list.length === 0) {
    pages.push(emptyState(opts.emptyMessage));
  } else {
    for (var i = 0; i < list.length; i++) {
      var item = list[i] || {};
      if (item.role) item.rowIndex = i;
      var role = item.role === "user" ? "user" : "ai";
      var label = role === "user" ? "我" : "回应";
      var head = '<header class="page-head"><span class="tag">' + label +
        '</span><span class="time">' + escapeAttr(formatTime(item.timestamp)) + "</span></header>";

      var blks = item.blocks;
      if (blks && blks.length) {
        for (var b = 0; b < blks.length; b++) {
          var blk = blks[b];
          if (!blk) continue;
          if (blk.type === "card") {
            if (blk.value) addCard(role, head, cardInline(blk.value, tk));
            continue;
          }
          var story = renderNarrative(blk.value);
          if (story) addText(role, head, story);
        }
        continue;
      }

      var story2 = renderNarrative(item.text);
      if (story2) addText(role, head, story2);
      var cards = item.cards || [];
      for (var c = 0; c < cards.length; c++) {
        if (cards[c]) addCard(role, head, cardInline(cards[c], tk));
      }
    }
  }

  closeText();
  if (pages.length === 0) pages.push(emptyState(opts.emptyMessage));
  return pages;
}

/** 只算总页数，不生成 HTML，给原生按钮判断边界用。 */
function pageCount(items, options) {
  return paginate(items, options).length;
}

/**
 * 生成单页 HTML。页号由外部传入，网页里只留一行页码文字，
 * 不做任何可点元素，翻页交给原生按钮。
 */
function buildPage(items, options) {
  var opts = options || {};
  var pages = paginate(items, opts);
  var total = pages.length;
  var pageNo = Math.max(0, Number(opts.page || 0));
  if (pageNo > total - 1) pageNo = total - 1;
  var body = pages[pageNo] || "";

  var isLast = pageNo === total - 1 ? "true" : "false";
  var draft = JSON.stringify(String(opts.draft || ""));
  var boot = "<script>window.TC_LAST=" + isLast + ";window.TC_DRAFT=" + draft + ";</script>\n";

  var nav = "";
  if (total > 1) {
    nav = '<div class="nav"><span class="navidx">第 ' + (pageNo + 1) + " 页 / 共 " + total + " 页</span></div>";
  }

  var title = opts.title || "卡片渲染";
  var tk = themeLib.tokens(opts.theme || {});

  return "<!doctype html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\">\n" +
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">\n" +
    "<title>" + escapeAttr(title) + "</title>\n<style>\n" + buildCss(tk) + "\n</style>\n</head>\n<body>\n" +
    nav +
    '<main class="book">\n' + body + "\n</main>\n" +
    boot +
    "<script>\n" + PAGE_JS + "\n</script>\n</body>\n</html>";
}

exports.buildPage = buildPage;
exports.pageCount = pageCount;
exports.paginate = paginate;
exports.escapeAttr = escapeAttr;
exports.cardDoc = cardDoc;
exports.cardInline = cardInline;
exports.fixHtml = fixHtml;