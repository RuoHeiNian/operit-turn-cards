"use strict";
/**
 * 卡片渲染 · ToolPkg 主入口
 *
 * 设计原则：完全不干预气泡渲染。
 *
 * 不注册 registerChatResponseHook，气泡的流式输出不会被任何代码影响。
 * 卡片数据由渲染页打开时实时读取聊天记录提取，不需要后台抓取。
 *
 * 职责：
 *   1. 输入菜单钩子只记录当前对话 ID（不修改任何内容）
 *   2. 侧边栏入口打开全屏渲染页，实时读聊天记录并渲染卡片
 */

var renderScreen = require("./ui/render.ui.js");

var ROUTE = "toolpkg:com.operit.turn_cards:ui:render";

function dataPath(name) {
  try {
    var dir = ToolPkg.getSpaceDataDir();
    if (!dir) return "";
    return dir + (dir.charAt(dir.length - 1) === "/" ? "" : "/") + name;
  } catch (e) {
    return "";
  }
}

function rememberChat(chatId) {
  try {
    var f = Tools.Files;
    var p = dataPath("last-chat.txt");
    if (!f || !p) return;
    f.write(p, String(chatId || ""));
  } catch (e) {}
}

function recallChat() {
  try {
    var f = Tools.Files;
    var p = dataPath("last-chat.txt");
    if (!f || !p) return "";
    return String(f.read(p) || "").trim();
  } catch (e) {
    return "";
  }
}

/**
 * 输入菜单钩子：只记录当前对话 ID。
 *
 * 这个钩子只在输入框菜单展开时触发，完全不接触气泡渲染路径。
 */
async function inputMenu(event) {
  try {
    var p = event && event.eventPayload;
    if (p && p.chatId) rememberChat(p.chatId);
  } catch (e) {}
}

function registerToolPkg() {
  try {
    if (typeof ToolPkg === "undefined" || !ToolPkg) {
      return true;
    }

    if (typeof ToolPkg.registerInputMenuTogglePlugin === "function") {
      ToolPkg.registerInputMenuTogglePlugin({
        id: "turn_cards_menu",
        function: inputMenu
      });
    }

    if (typeof ToolPkg.registerUiRoute === "function") {
      ToolPkg.registerUiRoute({
        id: "turn_cards_render",
        route: ROUTE,
        runtime: "compose_dsl",
        screen: renderScreen.default || renderScreen,
        params: {},
        keepAlive: true,
        title: { zh: "卡片渲染", en: "Card Render" }
      });
    }

    if (typeof ToolPkg.registerNavigationEntry === "function") {
      ToolPkg.registerNavigationEntry({
        id: "turn_cards_sidebar",
        route: ROUTE,
        surface: "main_sidebar_plugins",
        title: { zh: "卡片渲染", en: "Card Render" },
        icon: "AutoAwesome",
        order: 120
      });
    }
  } catch (e) {
    // 注册失败不应阻断宿主启动
  }
  return true;
}

exports.registerToolPkg = registerToolPkg;
exports.inputMenu = inputMenu;
exports.recallChat = recallChat;
