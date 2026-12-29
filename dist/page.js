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

/* 引号着色只按出现顺序轮换，与说话人无关，每生成一页就从头开始。
   以前只认弯引号，AI 改成半角 " 之后就全都上不了色。
   半角双引号进到这里之前已被 escapeAttr 转成 &quot;，所以按 &quot; 成对去找，一样能配。 */
function colorizeQuotes(html) {
  var s = String(html || "");
  if (!s) return s;

  var QUOT = "&quot;";
  var out = "";
  var i = 0;
  var len = s.length;
  var changed = false;

  while (i < len) {
    var ch = s.charAt(i);

    /* 弯引号、直角引号、方头括号（物品名、称号）：认准左半边，去找它的右半边。 */
    if (ch === "“" || ch === "「" || ch === "『" || ch === "【") {
      var closer = ch === "“" ? "”" : (ch === "「" ? "」" : (ch === "『" ? "』" : "】"));
      var end = s.indexOf(closer, i + 1);
      if (end < 0) { out += s.slice(i); break; }
      out += '<span class="q' + (quoteSeq % 8) + '">' + s.slice(i, end + 1) + "</span>";
      quoteSeq++;
      changed = true;
      i = end + 1;
      continue;
    }

    /* 半角双引号（已经变成 &quot;）：按出现顺序两两成对。 */
    if (s.substr(i, 6) === QUOT) {
      var endq = s.indexOf(QUOT, i + 6);
      if (endq < 0) { out += s.slice(i); break; }
      out += '<span class="q' + (quoteSeq % 8) + '">' + s.slice(i, endq + 6) + "</span>";
      quoteSeq++;
      changed = true;
      i = endq + 6;
      continue;
    }

    out += ch;
    i++;
  }

  return changed ? out : s;
}

function inline(s) {
  var out = s
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  /* 括号里的备注压成灰色，一眼能看出是旁注。 */
  out = out.replace(/（[^（）]*）/g, '<span class="note">$&</span>');
  return colorizeQuotes(out);
}

function paragraph(block, sentenceBreak) {
  var lines = block.split("\n");
  var kept = [];
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].replace(/[ \t]+$/, "");
    if (line.trim() === "") continue;
    kept.push(line);
  }
  var raw = escapeAttr(kept.join("\n"));

  /* 引号被甩到单独一行，或者开引号后面直接换行的，把这点空行抹掉。 */
  raw = raw.replace(/\n+(?=[”」』】])/g, "").replace(/([“「『【])\n+/g, "$1");

  /* 断句模式下，一句话就是一个独立的段落。
     每段自带首行缩进和段间距，读起来才像排版过的书页。 */
  if (sentenceBreak) {
    var pieces = splitStory(raw);
    if (pieces.length > 1) {
      var out = [];
      for (var j = 0; j < pieces.length; j++) {
        var piece = String(pieces[j] || "").trim();
        if (piece) out.push('<p class="sent">' + inline(piece).replace(/\n/g, "<br>") + "</p>");
      }
      if (out.length) return out.join("");
    }
  }

  return "<p>" + inline(raw).replace(/\n/g, "<br>") + "</p>";
}

/* 按长度决定这一段要不要拆开。
   80 字左右（约四行）以上的段落才动手；短的整块不动。
   断点：。！？，以及长段里的 …… 和 ； （； 顺手换成 。）。
   断在引号里面时，前后自动补上一对引号，颜色照样能上。
   引号说完紧接叙述时，在闭引号后面换行。
   冒号后面紧跟引号时，冒号后面换行。 */
var TERM_PUNCT = "。！？!?";
var QUOTE_PAIR = { "“": "”", "「": "」", "『": "』", "【": "】" };

function storyLength(raw) {
  var t = String(raw || "").replace(/&(?:[a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);/g, "x");
  return t.replace(/\s+/g, "").length;
}

function splitStory(raw) {
  var s = String(raw || "");
  if (!s) return [s];

  var long = storyLength(s) >= 80;
  var out = [];
  var cur = "";
  var inQuote = false;
  var qOpen = "";
  var qClose = "";

  function pushPiece(text) {
    var t = String(text || "").trim();
    if (t) out.push(t);
  }

  /* 断在引号里：这段补上闭引号，下一段补上开引号。 */
  function breakInsideQuote() {
    cur += qClose;
    pushPiece(cur);
    cur = qOpen;
  }

  /* 闭引号后面要不要换行：引号里以句末标点收尾，且后面直接跟叙述。 */
  function shouldBreakAfterQuote(prev) {
    if (!long) return false;
    if (TERM_PUNCT.indexOf(prev) < 0 && prev !== "…") return false;
    var rest = s.slice(i);
    if (!rest) return false;
    if (/^[\s，。；：、！？…,.!?;:]/.test(rest)) return false;
    return true;
  }

  var i = 0;
  var n = s.length;

  while (i < n) {
    var ch = s.charAt(i);

    /* 断句后新一段开头的空行不要带进来 */
    if (cur === qOpen && (ch === "\n" || ch === " " || ch === "\t")) { i++; continue; }

    /* 开引号 */
    if (!inQuote && (ch === "“" || ch === "「" || ch === "『" || ch === "【")) {
      inQuote = true;
      qOpen = ch;
      qClose = QUOTE_PAIR[ch];
      cur += ch;
      i++;
      continue;
    }

    /* 半角双引号（已被 escapeAttr 转成 &quot;） */
    if (s.substr(i, 6) === "&quot;") {
      if (!inQuote) {
        inQuote = true;
        qOpen = "&quot;";
        qClose = "&quot;";
        cur += "&quot;";
        i += 6;
        continue;
      }
      if (qOpen === "&quot;") {
        var pv1 = cur.charAt(cur.length - 1);
        cur += "&quot;";
        i += 6;
        inQuote = false;
        if (shouldBreakAfterQuote(pv1)) {
          pushPiece(cur);
          cur = "";
        }
        continue;
      }
    }

    /* 句末标点：长段才断 */
    if (TERM_PUNCT.indexOf(ch) >= 0) {
      var j = i;
      while (j < n && TERM_PUNCT.indexOf(s.charAt(j)) >= 0) j++;
      cur += s.slice(i, j);
      i = j;
      if (!long) continue;

      /* 紧跟的闭引号收进这一句 */
      if (inQuote) {
        if (qClose !== "&quot;" && s.charAt(i) === qClose) {
          cur += s.charAt(i);
          i++;
          inQuote = false;
        } else if (qClose === "&quot;" && s.substr(i, 6) === "&quot;") {
          cur += "&quot;";
          i += 6;
          inQuote = false;
        }
      }

      if (inQuote) breakInsideQuote();
      else { pushPiece(cur); cur = ""; }
      continue;
    }

    /* 省略号：只有长段里、引号内才当断点 */
    if (ch === "…") {
      var k = i;
      while (k < n && s.charAt(k) === "…") k++;
      cur += s.slice(i, k);
      i = k;
      if (long && inQuote) {
        if (qClose !== "&quot;" && s.charAt(i) === qClose) {
          cur += s.charAt(i);
          i++;
          inQuote = false;
          pushPiece(cur);
          cur = "";
        } else if (qClose === "&quot;" && s.substr(i, 6) === "&quot;") {
          cur += "&quot;";
          i += 6;
          inQuote = false;
          pushPiece(cur);
          cur = "";
        } else {
          breakInsideQuote();
        }
      }
      continue;
    }

    /* 分号：长段里换成句号断开 */
    if (ch === "；" && long) {
      cur += "。";
      i++;
      if (inQuote) {
        if (qClose !== "&quot;" && s.charAt(i) === qClose) {
          cur += s.charAt(i);
          i++;
          inQuote = false;
          pushPiece(cur);
          cur = "";
        } else if (qClose === "&quot;" && s.substr(i, 6) === "&quot;") {
          cur += "&quot;";
          i += 6;
          inQuote = false;
          pushPiece(cur);
          cur = "";
        } else {
          breakInsideQuote();
        }
      } else {
        pushPiece(cur);
        cur = "";
      }
      continue;
    }

    /* 冒号后面紧跟引号：换行，把台词让到下一行开头 */
    if (ch === "：" && !inQuote) {
      var rest = s.slice(i + 1).replace(/^[ \t]+/, "");
      var isQuote = rest.charAt(0) === "“" || rest.charAt(0) === "「" ||
        rest.charAt(0) === "『" || rest.substr(0, 6) === "&quot;";
      if (isQuote) {
        cur += ch;
        i++;
        pushPiece(cur);
        cur = "";
        continue;
      }
    }

    /* 闭引号（弯引号一类） */
    if (inQuote && qClose !== "&quot;" && ch === qClose) {
      var pv = cur.charAt(cur.length - 1);
      cur += ch;
      i++;
      inQuote = false;
      if (shouldBreakAfterQuote(pv)) {
        pushPiece(cur);
        cur = "";
      }
      continue;
    }

    cur += ch;
    i++;
  }

  pushPiece(cur);
  return out.length ? out : [s];
}

/* 数一数这一块里还没合上的引号，正数说明话还没说完。 */
function quoteBalance(s) {
  var t = String(s || "");
  var b = 0;
  var straight = 0;
  for (var i = 0; i < t.length; i++) {
    var c = t.charAt(i);
    if (c === "“" || c === "「" || c === "『" || c === "【") b++;
    else if (c === "”" || c === "」" || c === "』" || c === "】") b--;
    else if (c === '"') straight++;
  }
  if (straight % 2 === 1) b++;
  return b;
}

function renderNarrative(raw, sentenceBreak) {
  var text = String(raw === null || raw === undefined ? "" : raw).replace(/\r\n?/g, "\n").trim();
  if (!text) return "";

  var blocks = text.split(/\n{2,}/);

  /* 台词被空行拆到几段里时，引号还没合上，后面那几段其实还在同一个人嘴里。
     先把它们接回同一块，配色和断句才认得出来。 */
  var merged = [];
  for (var bi = 0; bi < blocks.length; bi++) {
    var acc = blocks[bi];
    while (bi + 1 < blocks.length && quoteBalance(acc) > 0) {
      bi++;
      acc += "\n" + blocks[bi];
    }
    merged.push(acc);
  }
  blocks = merged;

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
      out.push("<blockquote>" + paragraph(quoted.join("\n"), sentenceBreak) + "</blockquote>");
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

    out.push(paragraph(block, sentenceBreak));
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
  ".note{color:#9aa8bd}",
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

  /* 用户手动缩放整页。跟 WebView 的双指缩放叠加，两个手段互不干扰。 */
  var zoom = Number(tk.theme && tk.theme.zoom) || 100;
  if (zoom !== 100) {
    css = "html{zoom:" + (zoom / 100).toFixed(2) + ";}\n" + css;
  }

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

  css = css.replace(/\.story code\{[^}]*\}/,
    ".story code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;" +
    "font-size:.9em;padding:2px 6px;border-radius:6px;" +
    "background:" + tk.codeInlineBg + ";color:" + tk.codeInlineText + "}");

  css = css.replace(/\.story pre\{[^}]*\}/,
    ".story pre{margin:1em 0;padding:14px 16px;border-radius:12px;overflow-x:auto;" +
    "background:" + tk.codeBg + ";border:1px solid var(--line);" +
    "font-size:" + Math.round(13 * tk.theme.size / 100) + "px;line-height:1.7}");

  css = css.replace(/\.story pre code\{[^}]*\}/,
    ".story pre code{background:none;padding:0;color:" + tk.codeText + "}");

  css = css.replace(/\.story p\{margin:0 0 1em;text-indent:2em\}/,
    ".story p{margin:0 0 1em;text-indent:2em}" +
    ".story p.sent{margin:0 0 .55em;text-indent:2em}" +
    ".story p.sent:last-child{margin-bottom:0}");

  css = css.replace(/\.book\{max-width:700px/, ".book{max-width:" + tk.width + "px");
  css = css.replace(/max-width:700px;margin:0 auto 18px/, "max-width:" + tk.width + "px;margin:0 auto 18px");

  /* 亮色主题下那组引号颜色偏浅，换一套压暗的。 */
  if (tk.mode && tk.mode.scheme === "light") {
    css += "\n.q0{color:#2f6fdd}.q1{color:#a86a10}.q2{color:#2f8a4f}.q3{color:#d04660}" +
      ".q4{color:#7a4fbf}.q5{color:#1a7f9c}.q6{color:#b8541b}.q7{color:#1d8a78}" +
      ".note{color:#5f7076}";
  }

  return css;
}

var PAGE_JS = [
  "(function(){",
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
  "  window.TC_FIT = function(){",
  "    var fs = [].slice.call(document.querySelectorAll('.card-frame'));",
  "    for (var i = 0; i < fs.length; i++) fit(fs[i]);",
  "  };",
  "  window.TC_SCAN = function(){",
  "    var frames = [].slice.call(document.querySelectorAll('.card-frame'));",
  "    for (var i = 0; i < frames.length; i++) {",
  "      (function(f){",
  "        f.addEventListener('load', function(){",
  "          fit(f);",
  "          try{",
  "            var d = f.contentDocument;",
  "            if (window.ResizeObserver && d && d.body) {",
  "              var ro = new ResizeObserver(function(){ fit(f); });",
  "              ro.observe(d.body);",
  "            }",
  "            var imgs = d.querySelectorAll('img');",
  "            for (var k = 0; k < imgs.length; k++) {",
  "              imgs[k].addEventListener('load', function(){ fit(f); });",
  "              imgs[k].addEventListener('error', function(){ fit(f); });",
  "            }",
  "          }catch(e){}",
  "          setTimeout(function(){ fit(f); }, 200);",
  "        });",
  "        var src = f.getAttribute('data-src') || '';",
  "        if (src) f.src = src;",
  "        fit(f);",
  "        setTimeout(function(){ fit(f); }, 60);",
  "        setTimeout(function(){ fit(f); }, 300);",
  "      })(frames[i]);",
  "    }",
  "  };",
  "  window.TC_SCAN();",
  "})();",
  "(function(){",
  "  var root = document.documentElement;",
  "  var pinching = false, startDist = 0, startZoom = 100, nowZoom = 100;",
  "  function pt(t, k){",
  "    var v = t[k];",
  "    if (v && isFinite(v.screenX) && isFinite(v.screenY)) return [v.screenX, v.screenY];",
  "    return [v.clientX, v.clientY];",
  "  }",
  "  function dist(t){",
  "    var a = pt(t, 0), b = pt(t, 1);",
  "    var dx = a[0] - b[0];",
  "    var dy = a[1] - b[1];",
  "    return Math.sqrt(dx * dx + dy * dy) || 1;",
  "  }",
  "  function curZoom(){",
  "    var z = 1;",
  "    try { z = parseFloat(getComputedStyle(root).zoom); } catch(e) {}",
  "    if (!z || isNaN(z)) z = 1;",
  "    return Math.round(z * 100);",
  "  }",
  "  document.addEventListener('touchstart', function(e){",
  "    if (e.touches && e.touches.length === 2) {",
  "      pinching = true;",
  "      startDist = dist(e.touches);",
  "      startZoom = curZoom();",
  "      nowZoom = startZoom;",
  "    }",
  "  }, {passive: true});",
  "  document.addEventListener('touchmove', function(e){",
  "    if (!pinching || !e.touches || e.touches.length !== 2) return;",
  "    e.preventDefault();",
  "    var z = Math.round(startZoom * dist(e.touches) / startDist);",
  "    if (z < 80) z = 80;",
  "    if (z > 200) z = 200;",
  "    nowZoom = z;",
  "    root.style.zoom = (z / 100).toFixed(2);",
  "    if (window.TC_FIT) window.TC_FIT();",
  "  }, {passive: false});",
  "  function done(){",
  "    if (!pinching) return;",
  "    pinching = false;",
  "    try { fetch('/pinch?z=' + nowZoom, {cache:'no-store'}); } catch(e) {}",
  "  }",
  "  document.addEventListener('touchend', function(e){",
  "    if (pinching && (!e.touches || e.touches.length < 2)) done();",
  "  });",
  "  document.addEventListener('touchcancel', done);",
  "})();",
  "(function(){",
  "  var cur = 0;",
  "  var nav = document.querySelector('.nav .navidx');",
  "  if (nav) {",
  "    var mm = String(nav.textContent || '').match(/(\\d+)/);",
  "    cur = mm ? Number(mm[1]) - 1 : 0;",
  "  }",
  "  var busy = false;",
  "  function apply(n){",
  "    fetch('/pagebody?p=' + n, {cache:'no-store'}).then(function(r){ return r.text(); }).then(function(h){",
  "      var main = document.querySelector('main.book');",
  "      if (main) main.innerHTML = h;",
  "      cur = n;",
  "      var idx = document.querySelector('.nav .navidx');",
  "      if (idx) idx.textContent = '第 ' + (n + 1) + ' 页 / 共 ' + (window.TC_TOTAL || 0) + ' 页';",
  "      if (window.TC_SCAN) window.TC_SCAN();",
  "      if (window.TC_FIT) window.TC_FIT();",
  "      window.scrollTo(0, 0);",
  "      busy = false;",
  "    }).catch(function(){ busy = false; });",
  "  }",
  "  setInterval(function(){",
  "    if (busy) return;",
  "    fetch('/state', {cache:'no-store'}).then(function(r){ return r.text(); }).then(function(s){",
  "      var o = null;",
  "      try { o = JSON.parse(s); } catch(e) {}",
  "      if (!o) return;",
  "      if (Number(o.t) > 0) window.TC_TOTAL = Number(o.t);",
  "      if (Number(o.p) !== cur) { busy = true; apply(Number(o.p)); }",
  "    }).catch(function(){});",
  "  }, 250);",
  "})()"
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

/**
 * 颜色工具：把浅色压深，保留色相。
 *
 * 卡片是 AI 写的，配色按深色底设计，文字普遍是接近白的浅色。
 * 换到日间主题后，这些浅字落在浅底上就看不见了。
 * 做法是把每个颜色转成 HSL，只下调亮度，色相和饱和度留着，
 * 这样该红的还是红，只是红得更沉，层次不会全糊成一片灰。
 */

/** #abc / #aabbcc / rgb() / rgba() 一律转成 [r,g,b,a]。 */
function parseColor(raw) {
  var s = String(raw || "").trim();
  var m;

  if ((m = s.match(/^#([0-9a-fA-F]{3})$/))) {
    var h3 = m[1];
    return [
      parseInt(h3.charAt(0) + h3.charAt(0), 16),
      parseInt(h3.charAt(1) + h3.charAt(1), 16),
      parseInt(h3.charAt(2) + h3.charAt(2), 16),
      1
    ];
  }

  if ((m = s.match(/^#([0-9a-fA-F]{6})$/))) {
    var h6 = m[1];
    return [
      parseInt(h6.slice(0, 2), 16),
      parseInt(h6.slice(2, 4), 16),
      parseInt(h6.slice(4, 6), 16),
      1
    ];
  }

  if ((m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/))) {
    return [
      Math.round(Number(m[1])),
      Math.round(Number(m[2])),
      Math.round(Number(m[3])),
      m[4] === undefined ? 1 : Number(m[4])
    ];
  }

  return null;
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  var max = Math.max(r, g, b);
  var min = Math.min(r, g, b);
  var l = (max + min) / 2;
  var h = 0;
  var s = 0;

  if (max !== min) {
    var d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }

  return [h, s, l];
}

function hslToRgb(h, s, l) {
  var r, g, b;
  if (s === 0) {
    r = g = b = l;
  } else {
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    var p = 2 * l - q;
    var hue = function (t) {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    r = hue(h + 1 / 3);
    g = hue(h);
    b = hue(h - 1 / 3);
  }
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

function toHex(rgb) {
  var pad = function (v) {
    var s = v.toString(16);
    return s.length === 1 ? "0" + s : s;
  };
  return "#" + pad(rgb[0]) + pad(rgb[1]) + pad(rgb[2]);
}

/**
 * 把单个颜色调成适合浅色底的版本。
 *
 * 亮度过高就往下压。压的同时要收一点饱和度，
 * 因为亮度降下来之后同样的饱和度会显得更艳，收一下才沉稳。
 * 原本就偏暗的颜色原样返回，不去动它。
 */
function darkenColor(raw) {
  var rgb = parseColor(raw);
  if (!rgb) return raw;

  var hsl = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  var h = hsl[0];
  var s = hsl[1];
  var l = hsl[2];

  if (l < 0.45) return raw;

  var target;
  var satScale;

  if (l >= 0.9) {
    /* 接近纯白的一组，压到深灰，不保留彩度，否则会发紫发蓝。 */
    if (s < 0.12) {
      return toHex(hslToRgb(h, 0, 0.22));
    }
    target = 0.26;
    satScale = 0.62;
  } else if (l >= 0.78) {
    target = 0.28;
    satScale = 0.68;
  } else if (l >= 0.65) {
    target = 0.31;
    satScale = 0.74;
  } else if (l >= 0.55) {
    target = 0.35;
    satScale = 0.82;
  } else {
    target = 0.40;
    satScale = 0.90;
  }

  var ns = Math.min(1, s * satScale);
  var out = hslToRgb(h, ns, target);

  if (rgb[3] < 1) {
    return "rgba(" + out[0] + "," + out[1] + "," + out[2] + "," + rgb[3] + ")";
  }
  return toHex(out);
}

/** 把一段 CSS 或内联样式里的所有 color 值压暗。 */
/** 把一个颜色翻到另一边：亮变暗 or 暗变亮。亮度反相，饱和度收三成，避免发紫发绿。 */
function flipColor(raw, toLight) {
  var rgb = parseColor(raw);
  if (!rgb) return raw;
  var hsl = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  var h = hsl[0], s = hsl[1], l = hsl[2];
  if (toLight) {
    if (l > 0.55) return raw;
    var nl = 0.93 - l * 0.22;
    if (nl > 0.97) nl = 0.97;
    var outL = hslToRgb(h, Math.min(1, s * 0.32), nl);
    if (rgb[3] < 1) return "rgba(" + outL[0] + "," + outL[1] + "," + outL[2] + "," + rgb[3] + ")";
    return toHex(outL);
  }
  if (l < 0.5) return raw;
  var nd = 0.14 + (1 - l) * 0.18;
  var outD = hslToRgb(h, Math.min(1, s * 0.55), nd);
  if (rgb[3] < 1) return "rgba(" + outD[0] + "," + outD[1] + "," + outD[2] + "," + rgb[3] + ")";
  return toHex(outD);
}

/** 把一段声明值里的所有颜色翻转。 */
function flipValue(val, toLight) {
  return String(val || "").replace(/#[0-9a-fA-F]{3,6}\b|rgba?\([^)]*\)/g, function (m) {
    return flipColor(m, toLight);
  });
}

/**
 * 双向配色翻转。
 * toLight=true 的浅色主题：背景翻成浅的，文字翻成深的。
 * toLight=false 的深色主题：背景翻成深的，文字翻成浅的。
 * 只碰 background / background-color / color 三样，其他声明原样不动。
 */
function flipCssColors(css, toLight) {
  var s = String(css || "");
  if (!s) return s;
  return s.replace(/(background(?:-color)?|color)\s*:\s*([^;"']+)/gi, function (whole, key, val) {
    var isBg = /^background/i.test(key);
    var wantLight = toLight ? isBg : !isBg;
    return key + ":" + flipValue(val, wantLight);
  });
}

function darkenCssColors(css) {
  var s = String(css || "");
  if (!s) return s;

  /* 只碰 color 属性，背景色不在此列，免得把卡片底纹搞花。 */
  return s.replace(/(^|[;"'\s])color\s*:\s*(#[0-9a-fA-F]{3,6}|rgba?\([^)]*\))/gi, function (whole, pre, val) {
    return pre + "color:" + darkenColor(val);
  });
}

var MARK_JS = [
  "(function(){",
  "if(window.__tcMark)return;window.__tcMark=1;",
  "var MIN=4;",
  "var bar=null,cur=null;",
  "function q(s){return document.querySelector(s);}",
  /* 把 DOM 里的位置换算成纯文本字符偏移，跨标签也能算准。 */
  "function off(root,node,o){",
  "  if(!root)return 0;",
  "  var w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,null);",
  "  var acc=0;",
  "  while(w.nextNode()){var c=w.currentNode;",
  "    if(c===node)return acc+o;",
  "    acc+=c.textContent.length;}",
  "  return acc;",
  "}",
  "function hide(){if(bar){bar.style.display='none';}}",
  "function show(anchor,label){",
  "  if(!bar){",
  "    bar=document.createElement('div');",
  "    bar.id='tc-bar';",
  "    document.body.appendChild(bar);",
  "  }",
  "  var txt=anchor&&anchor.text?anchor.text.slice(0,26):'';",
  "  if(txt.length>26)txt+='\\u2026';",
  "  bar.innerHTML='<div class=\"tc-row\"><span class=\"tc-hint\">'+label+'</span></div>'",
  "    +'<div class=\"tc-quote\">'+txt+'</div>'",
  "    +'<div class=\"tc-row\">'",
  "    +'<button class=\"tc-btn tc-ghost\" data-act=\"cancel\">\\u53d6\\u6d88</button>'",
  "    +'<button class=\"tc-btn tc-ghost\" data-act=\"hold\">\\u7ee7\\u7eed\\u5212</button>'",
  "    +'<button class=\"tc-btn tc-main\" data-act=\"commit\">\\u540c\\u6b65\\u5230\\u4e66</button>'",
  "    +'</div>';",
  "  bar.style.display='block';",
  "  cur=anchor;",
  "}",
  "function post(path,payload){",
  "  try{",
  "    var url=path;",
  "    if(payload)url+='?d='+encodeURIComponent(JSON.stringify(payload));",
  "    fetch(url,{cache:'no-store'});",
  "  }catch(e){}",
  "}",
  "function onSel(){",
  "  var sel=window.getSelection();",
  "  if(!sel||sel.isCollapsed||sel.rangeCount===0){hide();return;}",
  "  var raw=sel.toString().replace(/\\s+/g,' ').trim();",
  "  if(raw.length<MIN){hide();return;}",
  "  var r=sel.getRangeAt(0);",
  "  var sn=r.startContainer,en=r.endContainer;",
  "  var se=sn.nodeType===1?sn:sn.parentElement;",
  "  var ee=en.nodeType===1?en:en.parentElement;",
  "  if(!se||!ee)return;",
  "  var art=se.closest('article.story');",
  "  if(!art)return;",
  "  var sec=art.closest('section.page');",
  "  var msg=sec?sec.getAttribute('data-msg'):'';",
  "  var s=off(art,sn,r.startOffset);",
  "  var e=off(art,en,r.endOffset);",
  "  if(e<s){var t=s;s=e;e=t;}",
   "  var held=Number(document.body.getAttribute('data-held')||0);",
   "  /* 把这段字的实际样式一起记下来。纪念册里没有原始卡片的样式表，",
   "     只有把颜色和字重带过去，翻看时才还是当初看到的那个样子。 */",
   "  var cs=window.getComputedStyle(se);",
   "  var col=cs.color||'';",
   "  var wt=cs.fontWeight||'';",
   "  var fam=cs.fontFamily||'';",
   "  var label=held>0?('\\u5df2\\u6682\\u5b58 '+held+' \\u6bb5\\uff0c\\u672c\\u6b21\\u9009\\u4e2d '+raw.length+' \\u5b57'):('\\u9009\\u4e2d '+raw.length+' \\u5b57');",
   "  show({msg:msg,start:s,end:e,text:raw,color:col,weight:wt,font:fam},label);",
  "}",
  "document.addEventListener('selectionchange',function(){",
  "  clearTimeout(window.__tcT);",
  "  window.__tcT=setTimeout(onSel,320);",
  "});",
  "document.addEventListener('click',function(ev){",
  "  var b=ev.target.closest&&ev.target.closest('.tc-btn');",
  "  if(!b)return;",
  "  ev.preventDefault();ev.stopPropagation();",
  "  var act=b.getAttribute('data-act');",
  "  if(act==='cancel'){post('/mark/cancel');hide();return;}",
  "  if(!cur)return;",
  "  if(act==='hold'){post('/mark/add',cur);hide();return;}",
  "  if(act==='commit'){post('/mark/commit',cur);hide();return;}",
  "},true);",
  "})();"
].join("\n");

/* 浮条样式，跟着主题一起变。 */
var MARK_CSS = [
  "#tc-bar{position:fixed;left:12px;right:12px;bottom:14px;z-index:9999;display:none;",
  "padding:11px 13px;border-radius:15px;",
  "background:rgba(24,30,44,.94);backdrop-filter:blur(14px);",
  "border:1px solid rgba(122,162,247,.34);",
  "box-shadow:0 12px 32px rgba(0,0,0,.42);",
  "font-size:13px;line-height:1.55;color:#e6ecf8;}",
  "#tc-bar .tc-row{display:flex;align-items:center;gap:8px;}",
  "#tc-bar .tc-row+.tc-row{margin-top:8px;}",
  "#tc-bar .tc-hint{flex:1;color:#9fb0cc;font-size:12px;}",
  "#tc-bar .tc-quote{color:#cdd8ea;font-size:12px;margin-top:6px;",
  "padding:7px 9px;border-radius:9px;background:rgba(255,255,255,.05);",
  "border-left:2px solid rgba(122,162,247,.55);overflow:hidden;}",
  "#tc-bar .tc-btn{flex:1;padding:8px 10px;border-radius:10px;border:none;",
  "font-size:12.5px;font-weight:600;cursor:pointer;}",
  "#tc-bar .tc-ghost{background:rgba(255,255,255,.09);color:#c4d0e4;}",
  "#tc-bar .tc-main{background:linear-gradient(135deg,#5b8def,#7aa2f7);color:#0d1420;}",
  "body.tc-light #tc-bar{background:rgba(255,255,255,.96);",
  "border-color:rgba(60,80,120,.22);color:#1a212b;",
  "box-shadow:0 12px 32px rgba(40,60,90,.18);}",
  "body.tc-light #tc-bar .tc-hint{color:#5c6878;}",
  "body.tc-light #tc-bar .tc-quote{color:#2c3543;background:rgba(70,90,120,.07);}",
  "body.tc-light #tc-bar .tc-ghost{background:rgba(70,90,120,.09);color:#3d4756;}"
].join("");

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

  /* 卡片内的代码块跟随主题，不管作者写没写死颜色。
     浅色主题下强制亮底深字，深色主题下强制暗底浅字，
     这样切换日夜时卡片里的代码块不会永远是黑的。 */
  var isLight = tk && tk.mode && tk.mode.scheme === "light";

  /* 浅色主题下，卡片内外所有颜色都按亮度压一遍。
     这一步放在作用域化之前，内联样式和 <style> 里的规则都能覆盖到。 */
  if (isLight) {
    fixed.html = flipCssColors(fixed.html, true);
    fixed.html = darkenCssColors(fixed.html);
    /* 根容器的颜色是「默认文字色」，不该由原色调出来，
       直接清空，下面用当前主题的文字色补上。 */
    fixed.style = String(fixed.style || "")
      .replace(/(^|;)\s*color\s*:[^;]*/gi, "$1")
      .replace(/;;+/g, ";");
  } else {
    /* 深色主题：白天写死的浅底浅字翻成暗底亮字。 */
    fixed.html = flipCssColors(fixed.html, false);
  }

  var codeCss = scope + " pre," + scope + " code{" +
    "background:" + ((tk && tk.codeBg) || "rgba(0,0,0,.34)") + " !important;" +
    "color:" + ((tk && tk.codeText) || "#c8d3e8") + " !important;" +
    "}";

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

  /* 浅色主题下，卡片自己写死的暗色渐变会被压成浅色，否则整块黑得刺眼。
     只在卡片显式写了 background 的情况下才介入，没写的已经被上面补好了。 */
  var overrideCss = "";
  if (isLight && /background/i.test(fixed.style || "")) {
    overrideCss = scope + "{background:" + defBg + " !important;" +
      "color:" + defColor + " !important;}";
  }

  return '<div class="card-inline ' + scope.slice(1) + '" style="' + style + '">' +
    ((cssOut || codeCss || overrideCss) ? "<style>" + cssOut + codeCss + overrideCss + "</style>" : "") +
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
      var part = renderNarrative(blk.value, tk && tk.theme && tk.theme.sentenceBreak);
      if (part) inner += '<article class="story">' + part + "</article>";
    }
  } else {
    var story = renderNarrative(it.text, tk && tk.theme && tk.theme.sentenceBreak);
    var list = it.cards || [];
    var frames = "";
    for (var i = 0; i < list.length; i++) {
      frames += cardInline(list[i], tk);
    }
    if (story) inner += '<article class="story">' + story + "</article>";
    if (frames) inner += '<div class="cards">' + frames + "</div>";
  }

  var msgKey = String(it.timestamp || 0);

  return '<section class="page" data-role="' + role + '" data-msg="' + escapeAttr(msgKey) + '">' +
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

  var msgMatch = s.match(/data-msg="([^"]*)"/);
  var msgAttr = msgMatch ? ' data-msg="' + msgMatch[1] + '"' : "";
  var roleMatch = s.match(/data-role="([^"]*)"/);
  if (roleMatch) r = roleMatch[1] === "user" ? "user" : "ai";

  function wrap(chunk) {
    return '<section class="page" data-role="' + r + '"' + msgAttr + ">" + head + chunk + "</section>";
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
          var story = renderNarrative(blk.value, tk && tk.theme && tk.theme.sentenceBreak);
          if (story) addText(role, head, story);
        }
        continue;
      }

      var story2 = renderNarrative(item.text, tk && tk.theme && tk.theme.sentenceBreak);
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
  var held = Math.max(0, Number(opts.held || 0));
  var boot = "<script>window.TC_LAST=" + isLast + ";window.TC_DRAFT=" + draft + ";</script>\n";

  var nav = "";
  if (total > 1) {
    nav = '<div class="nav"><span class="navidx">第 ' + (pageNo + 1) + " 页 / 共 " + total + " 页</span></div>";
  }

  var title = opts.title || "卡片渲染";
  var tk = themeLib.tokens(opts.theme || {});
  var lightCls = tk.mode && tk.mode.scheme === "light" ? " tc-light" : "";

  return "<!doctype html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\">\n" +
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover\">\n" +
    "<title>" + escapeAttr(title) + "</title>\n<style>\n" + buildCss(tk) + "\n" + MARK_CSS + "\n</style>\n</head>\n" +
    '<body class="' + lightCls.trim() + '" data-held="' + held + '">\n' +
    nav +
    '<main class="book">\n' + body + "\n</main>\n" +
    boot +
    "<script>\n" + PAGE_JS + "\n</script>\n" +
    "<script>\n" + MARK_JS + "\n</script>\n</body>\n</html>";
}

/** 只要某一页的正文片段，翻页时原地换内容用。 */
function pageBody(items, options) {
  var opts = options || {};
  var pages = paginate(items, opts);
  var pageNo = Math.max(0, Number(opts.page || 0));
  if (pageNo > pages.length - 1) pageNo = pages.length - 1;
  return pages[pageNo] || "";
}

exports.buildPage = buildPage;
exports.pageBody = pageBody;
exports.pageCount = pageCount;
exports.paginate = paginate;
exports.escapeAttr = escapeAttr;
exports.cardDoc = cardDoc;
exports.cardInline = cardInline;
exports.fixHtml = fixHtml;