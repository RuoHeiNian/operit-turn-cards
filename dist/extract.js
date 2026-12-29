"use strict";
/**
 * 把一条消息按原文顺序切块：叙事正文、HTML 卡片。
 * 支持三种卡片写法：```html 围栏、<html>…</html>、<card>…</card>
 *
 * 这一版不再用正则去匹配整段卡片。
 * 旧写法遇到长消息被截断、末尾少了 </html> 的情况会整段认不出来，
 * 后面几张卡就被当成正文一起吞掉，页面上看不到。
 *
 * 现在按位置顺序扫描：找到 <html 的起点，再往后找最近的 </html>，
 * 找不到就一路取到文末。前一张卡闭合了才继续找下一张，
 * 所以七张卡就是七个块，不会串成一个。
 */

var BLANK = " ";

/** 把一段纯文本压成可直接上屏的段落集合，空段丢弃。 */
function trimText(raw) {
  var s = String(raw === null || raw === undefined ? "" : raw);
  s = s.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n");
  return s.trim();
}

/** 消息若被宿主转义过，先把实体还原，否则一个标签都认不出来。 */
function unescapeHtml(s) {
  var A = String.fromCharCode(38);
  if (s.indexOf(A + "lt;") < 0) return s;
  return s
    .replace(new RegExp(A + "lt;", "g"), String.fromCharCode(60))
    .replace(new RegExp(A + "gt;", "g"), String.fromCharCode(62))
    .replace(new RegExp(A + "quot;", "g"), String.fromCharCode(34))
    .replace(new RegExp(A + "#39;", "g"), String.fromCharCode(39))
    .replace(new RegExp(A + "#x27;", "g"), String.fromCharCode(39))
    .replace(new RegExp(A + "amp;", "g"), A);
}

/** 判断这个位置是不是一个真正的标签开头，避开 <htmlbutnotreally 这种。 */
function isTagAt(text, at, name) {
  var rest = text.slice(at + name.length);
  if (!rest) return false;
  var c = rest.charAt(0);
  return c === ">" || c === " " || c === "\n" || c === "\r" || c === "\t";
}

function collect(raw) {
  var text = unescapeHtml(String(raw === null || raw === undefined ? "" : raw));
  var ranges = [];
  var chars = text.split("");
  var m;

  /* 一、```html 围栏，先把围栏吃掉，后面的裸标签扫描就不会重复命中。 */
  var fence = /```html[ \t]*\r?\n([\s\S]*?)```/gi;
  fence.lastIndex = 0;
  while ((m = fence.exec(text)) !== null) {
    ranges.push({
      start: m.index,
      end: m.index + m[0].length,
      html: String(m[1] || "").trim()
    });
    for (var i = m.index; i < m.index + m[0].length; i++) chars[i] = BLANK;
  }

  var masked = chars.join("");
  var lower = masked.toLowerCase();

  /* 二、<html> … </html>，顺序配对。
     前一张卡有没有闭合，决定下一张从哪里开始找，绝不跨界。 */
  var pos = 0;
  while (true) {
    var start = lower.indexOf("<html", pos);
    if (start < 0) break;
    if (!isTagAt(lower, start, "<html")) {
      pos = start + 5;
      continue;
    }
    var close = lower.indexOf("</html>", start + 5);
    if (close < 0) {
      /* 消息被截断，末尾这张卡没收口，整段取到文末，宁可多认也不丢。 */
      var tailHtml = text.slice(start).trim();
      if (tailHtml) {
        ranges.push({ start: start, end: text.length, html: tailHtml });
      }
      break;
    }
    var piece = text.slice(start, close + 7).trim();
    if (piece) {
      ranges.push({ start: start, end: close + 7, html: piece });
    }
    pos = close + 7;
  }

  /* 三、<card> … </card>，同样顺序配对。 */
  pos = 0;
  while (true) {
    var cstart = lower.indexOf("<card", pos);
    if (cstart < 0) break;
    if (!isTagAt(lower, cstart, "<card")) {
      pos = cstart + 5;
      continue;
    }
    var cclose = lower.indexOf("</card>", cstart + 5);
    if (cclose < 0) {
      var tailCard = text.slice(cstart).trim();
      if (tailCard) {
        ranges.push({ start: cstart, end: text.length, html: tailCard });
      }
      break;
    }
    var cpiece = text.slice(cstart, cclose + 7).trim();
    if (cpiece) {
      ranges.push({ start: cstart, end: cclose + 7, html: cpiece });
    }
    pos = cclose + 7;
  }

  /* 四、裸 <div> … </div> 块。有些对话直接把卡片源码写在回复里，
     外面不包 <html> 也不包 <card>，以前一律当正文，用户只看到一屏代码。
     按嵌套深度配对，数到深度归零才算这张卡收口。 */
  pos = 0;
  while (true) {
    var dstart = lower.indexOf("<div", pos);
    if (dstart < 0) break;
    if (!isTagAt(lower, dstart, "<div")) {
      pos = dstart + 4;
      continue;
    }
    var depth = 0;
    var dp = dstart;
    var dend = -1;
    while (dp < lower.length) {
      var no = lower.indexOf("<div", dp);
      var nc = lower.indexOf("</div", dp);
      if (nc < 0) break;
      if (no >= 0 && no < nc) {
        depth++;
        dp = no + 4;
      } else {
        depth--;
        dp = nc + 6;
        if (depth <= 0) {
          dend = dp;
          break;
        }
      }
    }
    if (dend < 0) {
      var tailDiv = text.slice(dstart).trim();
      if (tailDiv) {
        ranges.push({ start: dstart, end: text.length, html: tailDiv });
      }
      break;
    }
    var dpiece = text.slice(dstart, dend).trim();
    if (dpiece) {
      ranges.push({ start: dstart, end: dend, html: dpiece });
    }
    pos = dend;
  }

  ranges.sort(function (a, b) { return a.start - b.start; });

  /* 起点相同的只留一份，围栏和裸标签会各命中一次。 */
  var deduped = [];
  for (var k = 0; k < ranges.length; k++) {
    var r = ranges[k];
    if (!r.html) continue;
    var prev = deduped[deduped.length - 1];
    if (prev && prev.start === r.start) continue;
    deduped.push(r);
  }

  /* 真正重叠的区间才合并，保证切片游标单调前进。 */
  var merged = [];
  for (var j = 0; j < deduped.length; j++) {
    var cur = deduped[j];
    var last = merged[merged.length - 1];
    if (last && cur.start < last.end) {
      if (cur.end > last.end) last.end = cur.end;
    } else {
      merged.push({ start: cur.start, end: cur.end, html: cur.html });
    }
  }

  var blocks = [];
  var cards = [];
  var seen = Object.create(null);
  var cursor = 0;

  for (var n = 0; n < merged.length; n++) {
    var span = merged[n];
    if (span.start > cursor) {
      var lead = trimText(text.slice(cursor, span.start));
      if (lead) blocks.push({ type: "text", value: lead });
    }
    if (span.html) {
      blocks.push({ type: "card", value: span.html });
      if (!seen[span.html]) {
        seen[span.html] = true;
        cards.push(span.html);
      }
    }
    cursor = span.end;
  }

  var tail = trimText(text.slice(cursor));
  if (tail) blocks.push({ type: "text", value: tail });

  /* 旧接口：抽走卡片后剩下的连续正文。 */
  var out = "";
  var p = 0;
  for (var q = 0; q < merged.length; q++) {
    out += text.slice(p, merged[q].start);
    out += "\n\n";
    p = merged[q].end;
  }
  out += text.slice(p);
  out = trimText(out);

  return { text: out, cards: cards, blocks: blocks };
}

/** 只要卡片，保留旧接口。 */
function extractCards(raw) {
  return collect(raw).cards;
}

function hasCards(raw) {
  return collect(raw).cards.length > 0;
}

exports.splitMessage = collect;
exports.extractCards = extractCards;
exports.hasCards = hasCards;
