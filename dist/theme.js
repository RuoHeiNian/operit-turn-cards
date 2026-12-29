"use strict";
/**
 * 外观主题模块。
 *
 * 职责：定义配色方案、字体方案、字号行高，负责读写配置文件，
 * 并把一套设置翻译成 CSS 变量和背景声明。
 *
 * 设计原则：所有颜色都走 CSS 变量，卡片里的硬编码默认值也由这里给，
 * 这样换主题的时候只需要换变量，卡片正文里的具体文字不会被改写。
 */

/* 预设配色。每个模式给出背景、面板、描边、文字四组值。
   bg 是 body 的完整 background 声明，直接拼进 CSS。 */
var MODES = {
  /* 暮色：比原来的纯黑柔和，带一点蓝灰，长时间看不刺眼 */
  dim: {
    label: "暮色",
    scheme: "dark",
    bg: "radial-gradient(900px 520px at 14% -12%,rgba(120,150,210,.10),transparent 62%)," +
      "radial-gradient(820px 460px at 96% 0%,rgba(170,140,220,.07),transparent 58%)," +
      "linear-gradient(180deg,#151a24,#11151d)",
    panel: "rgba(32,40,56,.72)",
    line: "rgba(150,170,210,.14)",
    line2: "rgba(150,170,210,.24)",
    text: "#e4eaf6",
    muted: "#96a1b8",
    dim: "#6b768c",
    story: "#dde5f4",
    cardBg: "#252d3e",
    cardText: "#ece8f6",
    codeBg: "rgba(0,0,0,.34)",
    codeText: "#c8d3e8",
    codeInlineBg: "rgba(122,162,247,.13)",
    codeInlineText: "#7dcfff"
  },

  /* 深夜：原来的黑，留着给喜欢全黑的人 */
  dark: {
    label: "深夜",
    scheme: "dark",
    bg: "radial-gradient(900px 520px at 14% -12%,rgba(122,162,247,.10),transparent 60%)," +
      "radial-gradient(820px 460px at 96% 0%,rgba(187,154,247,.08),transparent 56%)," +
      "linear-gradient(180deg,#0b0d12,#090b10)",
    panel: "rgba(21,26,37,.74)",
    line: "rgba(140,160,200,.14)",
    line2: "rgba(140,160,200,.24)",
    text: "#e6ecf8",
    muted: "#8b96ad",
    dim: "#5f6a80",
    story: "#dbe2f3",
    cardBg: "#1b1726",
    cardText: "#f0ebf8",
    codeBg: "rgba(0,0,0,.44)",
    codeText: "#c8d3e8",
    codeInlineBg: "rgba(122,162,247,.14)",
    codeInlineText: "#7dcfff"
  },

  /* 晨光：浅色。米白底，字是深墨灰，不像纯白那么刺 */
  light: {
    label: "晨光",
    scheme: "light",
    bg: "radial-gradient(900px 520px at 14% -12%,rgba(200,215,240,.55),transparent 62%)," +
      "radial-gradient(820px 460px at 96% 0%,rgba(230,220,245,.5),transparent 58%)," +
      "linear-gradient(180deg,#fbfaf7,#f4f2ee)",
    panel: "rgba(255,255,255,.9)",
    line: "rgba(70,85,115,.18)",
    line2: "rgba(70,85,115,.28)",
    text: "#151b24",
    muted: "#3d4756",
    dim: "#616b7c",
    story: "#1b222c",
    cardBg: "#ffffff",
    cardText: "#1a212b",
    codeBg: "rgba(70,88,120,.11)",
    codeText: "#1b2430",
    codeInlineBg: "rgba(50,90,165,.12)",
    codeInlineText: "#123a7a"
  },

  /* 宣纸：护眼米黄，接近旧书页 */
  sepia: {
    label: "宣纸",
    scheme: "light",
    bg: "radial-gradient(900px 520px at 14% -12%,rgba(224,206,170,.55),transparent 62%)," +
      "radial-gradient(820px 460px at 96% 0%,rgba(210,196,170,.45),transparent 58%)," +
      "linear-gradient(180deg,#f6efe0,#efe6d4)",
    panel: "rgba(255,251,242,.93)",
    line: "rgba(100,80,52,.2)",
    line2: "rgba(100,80,52,.3)",
    text: "#221c14",
    muted: "#4a4034",
    dim: "#6f6555",
    story: "#251e15",
    cardBg: "#fffaf0",
    cardText: "#241d14",
    codeBg: "rgba(110,90,60,.13)",
    codeText: "#241d12",
    codeInlineBg: "rgba(120,90,40,.16)",
    codeInlineText: "#5a3d12"
  },

  /* 青瓷：冷调浅色，偏青灰 */
  porcelain: {
    label: "青瓷",
    scheme: "light",
    bg: "radial-gradient(900px 520px at 14% -12%,rgba(190,220,222,.5),transparent 62%)," +
      "radial-gradient(820px 460px at 96% 0%,rgba(200,215,230,.45),transparent 58%)," +
      "linear-gradient(180deg,#f2f7f7,#e9f0f1)",
    panel: "rgba(255,255,255,.92)",
    line: "rgba(50,90,95,.19)",
    line2: "rgba(50,90,95,.29)",
    text: "#0f1d20",
    muted: "#33474b",
    dim: "#57696d",
    story: "#12211f",
    cardBg: "#ffffff",
    cardText: "#10201e",
    codeBg: "rgba(50,90,95,.11)",
    codeText: "#12211f",
    codeInlineBg: "rgba(30,100,110,.13)",
    codeInlineText: "#0d4a52"
  }
};

/* 强调色。影响页头标签、分隔渐变、引用块竖线、斜体文字。 */
var ACCENTS = {
  blue:   { label: "湖蓝", accent: "#7aa2f7", accent2: "#bb9af7", gold: "#e0af68", teal: "#7dcfff" },
  purple: { label: "紫罗兰", accent: "#a78bfa", accent2: "#f0a6ca", gold: "#e4b363", teal: "#8fd8ff" },
  gold:   { label: "琥珀", accent: "#d9a441", accent2: "#e8c170", gold: "#c98b3a", teal: "#b8c98a" },
  green:  { label: "青苔", accent: "#6bbf8a", accent2: "#9ad8a8", gold: "#c9a94a", teal: "#7fd8c0" },
  rose:   { label: "玫瑰", accent: "#e8798f", accent2: "#f0a6c0", gold: "#d9a441", teal: "#8fc8e8" },
  mono:   { label: "素白", accent: "#b8c0cc", accent2: "#d0d6de", gold: "#c8b880", teal: "#a8c0d0" }
};

/* 字体族。custom 留空时用前三个预设，填了就整个替换。 */
var FONTS = {
  serif: {
    label: "宋体衬线",
    stack: "'Noto Serif SC','Source Han Serif SC','Songti SC','STSong',Georgia,serif"
  },
  sans: {
    label: "黑体无衬线",
    stack: "-apple-system,BlinkMacSystemFont,'Noto Sans SC','Source Han Sans SC','PingFang SC','Microsoft YaHei',sans-serif"
  },
  kai: {
    label: "楷体",
    stack: "'Kaiti SC','STKaiti','KaiTi','Noto Serif SC',serif"
  },
  youyuan: {
    label: "幼圆",
    stack: "'YouYuan','Yuanti SC','STYuanti','圆体-简','Noto Sans SC','PingFang SC',sans-serif"
  },
  system: {
    label: "跟随系统",
    stack: "-apple-system,BlinkMacSystemFont,system-ui,'PingFang SC','Microsoft YaHei',sans-serif"
  }
};

/* 内嵌圆体。宿主 WebView 读不了本地文件字体，只能把字库整个带进页面。 */
var EMBED_FONT = null;
try { EMBED_FONT = require("./fontdata.js"); } catch (e) { EMBED_FONT = null; }

var DEFAULTS = {
  mode: "dim",
  accent: "blue",
  font: "serif",
  fontCustom: "",
  fontFile: "",
  size: 100,
  lineHeight: 100,
  width: 700,
  sentenceBreak: true,
  zoom: 100
};

function clamp(n, lo, hi) {
  var v = Number(n);
  if (isNaN(v)) v = lo;
  if (v < lo) v = lo;
  if (v > hi) v = hi;
  return Math.round(v);
}

/** 补默认值，并把数值卡进合法区间。 */
function resolve(raw) {
  var src = raw && typeof raw === "object" ? raw : {};
  var mode = String(src.mode || DEFAULTS.mode);
  if (!MODES[mode]) mode = DEFAULTS.mode;
  var accent = String(src.accent || DEFAULTS.accent);
  if (!ACCENTS[accent]) accent = DEFAULTS.accent;
  var font = String(src.font || DEFAULTS.font);
  if (!FONTS[font]) font = DEFAULTS.font;

  return {
    mode: mode,
    accent: accent,
    font: font,
    fontCustom: String(src.fontCustom || "").slice(0, 200),
    fontFile: String(src.fontFile || "").slice(0, 500),
    size: clamp(src.size === undefined ? DEFAULTS.size : src.size, 80, 140),
    lineHeight: clamp(src.lineHeight === undefined ? DEFAULTS.lineHeight : src.lineHeight, 80, 200),
    width: clamp(src.width === undefined ? DEFAULTS.width : src.width, 480, 1100),
    sentenceBreak: src.sentenceBreak === undefined ? DEFAULTS.sentenceBreak : !!src.sentenceBreak,
    zoom: clamp(src.zoom === undefined ? DEFAULTS.zoom : src.zoom, 80, 200)
  };
}

/** 生成 @font-face 声明。没有指定字体文件时返回空串。 */
function fontFace(t) {
  if (t && t.font === "youyuan" && EMBED_FONT) {
    return "@font-face{font-family:'TCYouYuan';src:url('" + EMBED_FONT +
      "') format('truetype');font-display:swap;}";
  }
  var p = String((t && t.fontFile) || "").trim();
  if (!p) return "";
  var url = p.indexOf("file://") === 0 || p.indexOf("http") === 0 ? p : "file://" + p;
  return "@font-face{font-family:'TCCustom';src:url('" + url.replace(/'/g, "\\'") + "');" +
    "font-display:swap;}";
}

/**
 * 实际使用的字体族字符串。
 * 指定了字体文件时用 TCCustom，否则按预设或自定义名称。
 */
function fontStack(t) {
  if (t && t.font === "youyuan" && EMBED_FONT) return "'TCYouYuan','Noto Sans SC',sans-serif";
  var file = String((t && t.fontFile) || "").trim();
  if (file) return "'TCCustom','Noto Serif SC',Georgia,serif";
  var custom = String((t && t.fontCustom) || "").trim();
  if (custom) return custom;
  var f = FONTS[t.font] || FONTS.serif;
  return f.stack;
}

/** 取配色组。 */
function modeOf(t) {
  return MODES[t.mode] || MODES.dim;
}

/** 取强调色组。 */
function accentOf(t) {
  return ACCENTS[t.accent] || ACCENTS.blue;
}

/**
 * 生成 :root 变量块和 body 背景声明。
 * 返回 { root, bg, font, size, storyFont, storySize, lineHeight, bodyText, cardBg, cardText }
 */
function tokens(rawTheme) {
  var t = resolve(rawTheme);
  var m = modeOf(t);
  var a = accentOf(t);
  var fs = Math.round(15 * t.size / 100);
  var storyFs = Math.round(17 * t.size / 100);
  var lh = (1.85 * t.lineHeight / 100).toFixed(2);

  var root = ":root{color-scheme:" + m.scheme + ";" +
    "--panel:" + m.panel + ";" +
    "--line:" + m.line + ";" +
    "--line2:" + m.line2 + ";" +
    "--text:" + m.text + ";" +
    "--muted:" + m.muted + ";" +
    "--dim:" + m.dim + ";" +
    "--accent:" + a.accent + ";" +
    "--accent2:" + a.accent2 + ";" +
    "--gold:" + a.gold + ";" +
    "--teal:" + a.teal + ";}";

  return {
    theme: t,
    mode: m,
    accent: a,
    root: root,
    bg: m.bg,
    font: fontStack(t),
    fontFace: fontFace(t),
    size: fs,
    storyFont: fontStack(t),
    storySize: storyFs,
    lineHeight: lh,
    text: m.text,
    muted: m.muted,
    dim: m.dim,
    bodyText: m.story,
    cardBg: m.cardBg,
    cardText: m.cardText,
    codeBg: m.codeBg,
    codeText: m.codeText,
    codeInlineBg: m.codeInlineBg,
    codeInlineText: m.codeInlineText,
    width: t.width
  };
}

/**
 * 卡片外框的默认样式。
 * 卡片自己带 background 或 color 的时候不覆盖，只补缺的那部分。
 */
function cardDefaults(tokensObj) {
  return {
    background: tokensObj.cardBg,
    color: tokensObj.cardText
  };
}

/* ---------- 持久化 ---------- */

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

/**
 * 探测 Operit 里导入的字体文件。
 *
 * 插件的空间数据目录在 identities/<id>/plugin_data/space/<pkg> 下，
 * 而应用导入的字体放在同一个 identities/<id>/imported/operit1/files 里，
 * 两者共享同一个 identity 前缀，所以从数据目录往上退三层就能碰到。
 *
 * 逐条试候选路径，返回第一个真实存在的，都找不到就返回空串。
 */
function probeFontFile() {
  var dir = "";
  try {
    dir = ToolPkg.getSpaceDataDir();
  } catch (e) {
    return "";
  }
  if (!dir) return "";

  var base = String(dir).replace(/\/plugin_data\/space\/[^/]+$/, "");
  if (!base || base === dir) return "";

  var fontDir = base + "/imported/operit1/files";
  var names = [
    "custom_font_b9fb4b3a-81eb-4d9f-aaae-b630bc110456.ttf",
    "bubble_user_font_a6bbc619-20a0-4906-a024-2baecb060e19.ttf",
    "custom_font_2e13a62d-a97b-4484-a54c-e3985660e184.ttf",
    "custom_font_96622153-ab95-4836-9620-adbcdccac8c0.ttf",
    "custom_font_6ca33174-32d8-4716-b1bf-dcd9eeacb395.ttf"
  ];

  try {
    var f = Tools.Files;
    for (var i = 0; i < names.length; i++) {
      var p = fontDir + "/" + names[i];
      if (typeof f.exists === "function" && f.exists(p)) return p;
    }
  } catch (e) {}

  return "";
}

/** 读设置文件，读不到就返回默认值。 */
function load() {
  try {
    var p = dataFile("theme.json");
    if (!p) return resolve(DEFAULTS);
    var raw = Tools.Files.read(p);
    if (!raw) return resolve(DEFAULTS);
    return resolve(JSON.parse(String(raw)));
  } catch (e) {
    return resolve(DEFAULTS);
  }
}

/** 读设置并顺手补上字体文件探测结果，供界面展示用。 */
function loadWithFont() {
  var t = load();
  if (t.font === "youyuan" && EMBED_FONT) return t;
  if (!t.fontFile) {
    var found = probeFontFile();
    if (found) t.fontFile = found;
  }
  return t;
}

/** 写设置文件。 */
function save(raw) {
  try {
    var p = dataFile("theme.json");
    if (!p) return false;
    var t = resolve(raw);
    Tools.Files.write(p, JSON.stringify(t));
    return true;
  } catch (e) {
    return false;
  }
}

exports.MODES = MODES;
exports.ACCENTS = ACCENTS;
exports.FONTS = FONTS;
exports.DEFAULTS = DEFAULTS;
exports.resolve = resolve;
exports.fontStack = fontStack;
exports.fontFace = fontFace;
exports.modeOf = modeOf;
exports.accentOf = accentOf;
exports.tokens = tokens;
exports.cardDefaults = cardDefaults;
exports.load = load;
exports.loadWithFont = loadWithFont;
exports.probeFontFile = probeFontFile;
exports.save = save;