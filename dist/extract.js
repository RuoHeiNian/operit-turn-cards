"use strict";
/**
 * 从 AI 回复文本里提取 HTML 卡片块。
 * 支持三种写法：```html 围栏、<html>…</html>、<card>…</card>
 */

function stripFenced(raw) {
  return String(raw || "").replace(/```html[ \t]*\r?\n[\s\S]*?```/gi, function (m) {
    return "\u0000".repeat(m.length);
  });
}

/**
 * 提取全部 HTML 卡片。
 * @param {string} raw AI 回复原文
 * @returns {string[]} HTML 片段数组，按出现顺序
 */
function extractCards(raw) {
  var text = String(raw || "");
  var found = [];

  // 一、```html 围栏
  var fenceRe = /```html[ \t]*\r?\n([\s\S]*?)```/gi;
  var m;
  while ((m = fenceRe.exec(text)) !== null) {
    var body = String(m[1] || "").trim();
    if (body) found.push(body);
  }

  // 二、裸 <html> 整段，跳过围栏区间避免重复
  var masked = stripFenced(text);
  var htmlRe = /<html[\s>][\s\S]*?<\/html>/gi;
  while ((m = htmlRe.exec(masked)) !== null) {
    var block = String(m[0] || "").trim();
    if (block) found.push(block);
  }

  // 三、<card> 自定义标签
  var cardRe = /<card[\s>][\s\S]*?<\/card>/gi;
  while ((m = cardRe.exec(masked)) !== null) {
    var card = String(m[0] || "").trim();
    if (card) found.push(card);
  }

  // 去重且保持顺序
  var seen = Object.create(null);
  var result = [];
  for (var i = 0; i < found.length; i++) {
    var key = found[i];
    if (seen[key]) continue;
    seen[key] = true;
    result.push(key);
  }

  return result;
}

/**
 * 判断一条回复是否含 HTML 卡片。
 */
function hasCards(raw) {
  return extractCards(raw).length > 0;
}

exports.extractCards = extractCards;
exports.hasCards = hasCards;
