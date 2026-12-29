'use strict';
/**
 * 划线草稿与摘录投递。
 *
 * 卡片渲染这边只负责「划」和「交出去」，不管书长什么样。
 *
 * 重要：宿主的 Tools.Files 全部方法返回 Promise，同步调用拿到的永远是
 * 一个真值对象，exists 恒为真、read 解析必然失败。所以这里一律 await，
 * 并且对同步实现保持兼容（返回值统一用 Promise.resolve 包一层）。
 *
 * 数据位置：{space 的上一级}/_shared/albums
 * 纪念册读同一个地方，两边这才通得上。
 */

/* 当前草稿的段数。网页问的时候要同步给答案，所以放内存里，
   每次增删改之后更新，插件启动时从文件补读一次。 */
var HELD = 0;
var HELD_CHAT = '';

function files() {
  try {
    return Tools.Files;
  } catch (e) {
    return null;
  }
}

/** 调一个文件接口，同步返回和 Promise 返回都能接住。 */
function call(method, a, b) {
  return new Promise(function (resolve) {
    try {
      var f = files();
      if (!f || typeof f[method] !== 'function') {
        resolve(null);
        return;
      }
      var r = f[method](a, b);
      if (r && typeof r.then === 'function') {
        r.then(function (v) { resolve(v); }, function () { resolve(null); });
      } else {
        resolve(r === undefined ? null : r);
      }
    } catch (e) {
      resolve(null);
    }
  });
}

function spaceDir() {
  try {
    var d = ToolPkg.getSpaceDataDir();
    if (!d) return '';
    d = String(d);
    return d.charAt(d.length - 1) === '/' ? d.slice(0, -1) : d;
  } catch (e) {
    return '';
  }
}

/**
 * 两个插件共用的册子目录。
 * getSpaceDataDir 会按包名分家，往上跳一级到 space/ 再挂 _shared。
 */
function sharedAlbumsDir() {
  var d = spaceDir();
  if (!d) return '';
  var i = d.lastIndexOf('/');
  if (i <= 0) return '';
  return d.slice(0, i) + '/_shared/albums';
}

/** 分家时期的旧目录，只在迁移时用到。 */
function legacyBooksDir() {
  var d = spaceDir();
  return d ? d + '/books' : '';
}

function safeName(raw) {
  return String(raw || '')
    .replace(/[^0-9a-zA-Z_\-]/g, '_')
    .slice(0, 80) || 'unknown';
}

/** 把 read() 的返回值统一成文本，兼容字符串和包装对象两种形状。 */
function toText(r) {
  if (r === null || r === undefined) return '';
  if (typeof r === 'string') return r;
  if (typeof r === 'object') {
    if (typeof r.content === 'string') return r.content;
    if (typeof r.data === 'string') return r.data;
    if (typeof r.text === 'string') return r.text;
    if (typeof r.value === 'string') return r.value;
    if (typeof r.result === 'string') return r.result;
    try { return JSON.stringify(r); } catch (e) { return ''; }
  }
  return String(r);
}

async function readJson(path, fallback) {
  if (!path) return fallback;
  var raw = await call('read', path);
  var t = toText(raw);
  if (!t) return fallback;
  try { return JSON.parse(t); } catch (e) { return fallback; }
}

async function writeJson(path, data) {
  if (!path) return false;
  try {
    await call('write', path, JSON.stringify(data));
    return true;
  } catch (e) {
    return false;
  }
}

function draftPath() {
  var d = sharedAlbumsDir();
  return d ? d + '/.draft.json' : '';
}

function bookPath(chatId) {
  var d = sharedAlbumsDir();
  return d ? d + '/' + safeName(chatId) + '/book.json' : '';
}

function indexPath() {
  var d = sharedAlbumsDir();
  return d ? d + '/index.json' : '';
}

/* ---------------- 草稿 ---------------- */


/**
 * 把网页送上来的一段整理成统一结构。
 * color / weight / font 是划线时从原卡片上读到的计算样式，
 * 存下来才能让纪念册里的字还保持当初的观感。
 */
function packFrag(frag) {
  return {
    msg: String(frag.msg || ''),
    start: Number(frag.start || 0),
    end: Number(frag.end || 0),
    text: String(frag.text || ''),
    color: String(frag.color || ''),
    weight: String(frag.weight || ''),
    font: String(frag.font || '')
  };
}

function emptyDraft(chatId) {
  return {
    version: 1,
    chatId: String(chatId || ''),
    fragments: [],
    updatedAt: Date.now()
  };
}

async function loadDraft() {
  var d = await readJson(draftPath(), null);
  if (!d || !Array.isArray(d.fragments)) return null;
  return d;
}

async function saveDraft(d) {
  if (!d) return false;
  d.updatedAt = Date.now();
  return writeJson(draftPath(), d);
}

/**
 * 往草稿里加一段。
 * 同一段文字重复加会被折叠，免得手抖点两次算两遍。
 */
async function addFragment(chatId, frag) {
  if (!frag || typeof frag.text !== 'string' || !frag.text.trim()) return 0;

  var d = await loadDraft();
  if (!d || String(d.chatId) !== String(chatId || '')) {
    d = emptyDraft(chatId);
  }

  var key = String(frag.msg || '') + '|' + Number(frag.start || 0) + '|' + Number(frag.end || 0);
  for (var i = 0; i < d.fragments.length; i++) {
    var it = d.fragments[i] || {};
    var k = String(it.msg || '') + '|' + Number(it.start || 0) + '|' + Number(it.end || 0);
    if (k === key) {
      HELD = d.fragments.length;
      HELD_CHAT = String(chatId || '');
      return HELD;
    }
  }

  d.fragments.push(packFrag(frag));

  await saveDraft(d);
  HELD = d.fragments.length;
  HELD_CHAT = String(chatId || '');
  return HELD;
}

async function cancelDraft() {
  await writeJson(draftPath(), { version: 1, chatId: '', fragments: [], updatedAt: Date.now() });
  HELD = 0;
  HELD_CHAT = '';
  return true;
}

/** 同步版本，给网页渲染时用。上面几个异步函数会顺手把它更新好。 */
function heldCount(chatId) {
  if (chatId && HELD_CHAT && String(chatId) !== HELD_CHAT) return 0;
  return HELD;
}

/** 启动时从文件补一次内存计数，避免插件重启后显示成 0。 */
async function syncHeld(chatId) {
  var d = await loadDraft();
  if (!d) {
    HELD = 0;
    HELD_CHAT = String(chatId || '');
    return 0;
  }
  if (chatId && String(d.chatId) !== String(chatId)) {
    HELD = 0;
    HELD_CHAT = String(chatId || '');
    return 0;
  }
  HELD = d.fragments.length;
  HELD_CHAT = String(d.chatId || '');
  return HELD;
}

/**
 * 把草稿拼成一段话。
 * 先按消息时间、再按段内偏移排序，拼出来才是读者当时看到的那段话。
 */
function composeFromFragments(d) {
  var arr = (d.fragments || []).slice();
  arr.sort(function (a, b) {
    var ma = Number(a.msg || 0);
    var mb = Number(b.msg || 0);
    if (ma !== mb) return ma - mb;
    return Number(a.start || 0) - Number(b.start || 0);
  });

  var out = [];
  var lastKey = null;
  for (var i = 0; i < arr.length; i++) {
    var t = String(arr[i].text || '').trim();
    if (!t) continue;
    if (lastKey !== null && lastKey === String(arr[i].msg || '')) {
      out[out.length - 1] += t;
    } else {
      out.push(t);
    }
    lastKey = String(arr[i].msg || '');
  }
  return out.join('\n\n').trim();
}

/* ---------------- 书 ---------------- */

function emptyBook(chatId, title) {
  return {
    version: 1,
    id: safeName(chatId),
    chatId: String(chatId || ''),
    title: String(title || '未命名'),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    pages: []
  };
}

async function loadBook(chatId) {
  var b = await readJson(bookPath(chatId), null);
  if (!b || !Array.isArray(b.pages)) return null;
  return b;
}

async function saveBook(book) {
  if (!book) return false;
  book.updatedAt = Date.now();
  return writeJson(bookPath(book.chatId), book);
}

async function upsertIndex(book) {
  var idx = await readJson(indexPath(), null);
  if (!idx || !Array.isArray(idx.books)) idx = { version: 1, books: [] };

  var found = -1;
  for (var i = 0; i < idx.books.length; i++) {
    if (String(idx.books[i].chatId) === String(book.chatId)) {
      found = i;
      break;
    }
  }

  var entry = {
    chatId: String(book.chatId),
    id: book.id,
    title: book.title,
    pageCount: book.pages.length,
    cover: book.pages.length && book.pages[0].image ? book.pages[0].image : '',
    updatedAt: book.updatedAt || Date.now()
  };
  if (found >= 0) idx.books[found] = entry;
  else idx.books.push(entry);

  idx.books.sort(function (a, b) {
    return Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
  });

  await writeJson(indexPath(), idx);
  return idx;
}

/**
 * 提交草稿：追加成一页，写回书里，同时更新索引。
 * 返回新页的下标，失败返回 -1。
 */
async function commitDraft(chatId, title, fragment) {
  /* 每次同步只认这一次交上来的那段。
     草稿里可能还压着上一次暂存却没提交的内容，
     那些不该跟着混进新的一页，否则第二页会把第一页的话再说一遍。
     只有这次什么都没带的时候，才退回草稿去取。 */
  var frags = [];

  if (fragment && String(fragment.text || '').trim()) {
    frags.push(packFrag(fragment));
  } else {
    var d = await loadDraft();
    if (d && String(d.chatId) === String(chatId || '')) {
      frags = d.fragments.slice();
    }
  }

  if (!frags.length) return -1;

  var text = composeFromFragments({ fragments: frags });
  if (!text) return -1;

  var book = (await loadBook(chatId)) || emptyBook(chatId, title);
  if (title) book.title = String(title);

  var page = {
    id: 'p_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    text: text,
    image: '',
    note: '',
    fragments: frags,
    createdAt: Date.now()
  };

  book.pages.push(page);
  await saveBook(book);
  await upsertIndex(book);
  await cancelDraft();

  return book.pages.length - 1;
}

async function listBooks() {
  var idx = await readJson(indexPath(), null);
  if (!idx || !Array.isArray(idx.books)) return [];
  return idx.books;
}

async function getBook(chatId) {
  return loadBook(chatId);
}

/**
 * 把分家时期写在自己目录里的书搬到共享目录。
 * 只在共享目录还没有索引时才动手。
 */
async function migrateLegacy() {
  var shared = sharedAlbumsDir();
  var old = legacyBooksDir();
  if (!shared || !old || shared === old) return false;

  var had = await readJson(shared + '/index.json', null);
  if (had && Array.isArray(had.books) && had.books.length) return false;

  var src = await readJson(old + '/index.json', null);
  if (!src || !Array.isArray(src.books) || !src.books.length) return false;

  await writeJson(shared + '/index.json', src);
  for (var i = 0; i < src.books.length; i++) {
    var key = safeName((src.books[i] || {}).chatId);
    var one = await readJson(old + '/' + key + '/book.json', null);
    if (one) await writeJson(shared + '/' + key + '/book.json', one);
  }
  return true;
}

exports.spaceDir = spaceDir;
exports.sharedAlbumsDir = sharedAlbumsDir;
exports.legacyBooksDir = legacyBooksDir;
exports.safeName = safeName;
exports.toText = toText;
exports.call = call;
exports.readJson = readJson;
exports.writeJson = writeJson;

exports.addFragment = addFragment;
exports.cancelDraft = cancelDraft;
exports.heldCount = heldCount;
exports.syncHeld = syncHeld;
exports.loadDraft = loadDraft;
exports.commitDraft = commitDraft;

exports.listBooks = listBooks;
exports.getBook = getBook;
exports.loadBook = loadBook;
exports.saveBook = saveBook;
exports.upsertIndex = upsertIndex;
exports.migrateLegacy = migrateLegacy;