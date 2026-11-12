"use strict";
/**
 * 卡片存储。
 * 落在插件自己的空间数据目录里，每次 AI 回复产生卡片就追加一条。
 * 结构：{ version: 1, cards: [ { chatId, timestamp, html, text, createdAt } ] }
 */

var MAX_CARDS = 200;

function files() {
  try {
    return Tools.Files;
  } catch (e) {
    return null;
  }
}

function dataDir() {
  try {
    return ToolPkg.getSpaceDataDir();
  } catch (e) {
    return "";
  }
}

function storePath() {
  var dir = dataDir();
  if (!dir) return "";
  var sep = dir.charAt(dir.length - 1) === "/" ? "" : "/";
  return dir + sep + "cards.json";
}

function readRaw() {
  var f = files();
  var p = storePath();
  if (!f || !p) return null;
  try {
    if (typeof f.exists === "function" && !f.exists(p)) return null;
    var text = f.read(p);
    if (!text) return null;
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

function writeRaw(data) {
  var f = files();
  var p = storePath();
  if (!f || !p) return false;
  try {
    var dir = dataDir();
    if (dir && typeof f.mkdir === "function") {
      try {
        f.mkdir(dir);
      } catch (e) {}
    }
    f.write(p, JSON.stringify(data));
    return true;
  } catch (e) {
    return false;
  }
}

function emptyStore() {
  return { version: 1, cards: [] };
}

/**
 * 追加一张卡片。
 * @param {{chatId:string, timestamp:number, html:string, text:string}} card
 */
function appendCard(card) {
  var data = readRaw();
  if (!data || !Array.isArray(data.cards)) data = emptyStore();

  var replaced = false;
  for (var i = 0; i < data.cards.length; i++) {
    var item = data.cards[i];
    if (item && item.chatId === card.chatId && item.timestamp === card.timestamp) {
      data.cards[i] = card;
      replaced = true;
      break;
    }
  }
  if (!replaced) data.cards.push(card);

  if (data.cards.length > MAX_CARDS) {
    data.cards = data.cards.slice(data.cards.length - MAX_CARDS);
  }

  writeRaw(data);
  return true;
}

/**
 * 取某条对话的卡片，按时间正序。
 * @param {string} chatId
 * @param {number} limit 最多取多少条（取最新的）
 */
function listCards(chatId, limit) {
  var data = readRaw();
  if (!data || !Array.isArray(data.cards)) return [];
  var rows = [];
  for (var i = 0; i < data.cards.length; i++) {
    var item = data.cards[i];
    if (!item || typeof item.html !== "string") continue;
    if (chatId && item.chatId !== chatId) continue;
    rows.push(item);
  }
  rows.sort(function (a, b) {
    return (a.timestamp || 0) - (b.timestamp || 0);
  });
  var max = typeof limit === "number" && limit > 0 ? limit : 20;
  if (rows.length > max) rows = rows.slice(rows.length - max);
  return rows;
}

/** 清空全部卡片。 */
function clearAll() {
  writeRaw(emptyStore());
  return true;
}

exports.appendCard = appendCard;
exports.listCards = listCards;
exports.clearAll = clearAll;
exports.storePath = storePath;
