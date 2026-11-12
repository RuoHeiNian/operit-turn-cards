# Operit 卡片渲染插件

把 AI 回复里的 HTML 卡片抓下来，用完整的 CSS 在独立页面里渲染出来。

Operit 的聊天气泡是原生 Flutter 组件，只认 Markdown。AI 想给你看一张漂亮的情感面板、座位表、状态栏，贴出来只会是堆裸露的代码。这个插件把卡片从对话里捞出来，存进插件数据目录，然后用一整块 WebView 配合真实 CSS 重新渲染：渐变边框、圆角阴影、暗色主题、表格斑马纹，全都能用。

## 快速开始

```bash
# 1. 打包
cd plugin
./build.sh

# 2. 在 Operit 里导入
#    工具箱 → 插件 → 导入 → 选择 ../turn_cards.toolpkg

# 3. 启用后，侧边栏出现「卡片渲染」入口
```

## 使用

正常聊天。当 AI 用 `html` 围栏写卡片时：

- 卡片被自动抽取存入插件数据目录
- 气泡里那段代码折叠成一行提示
- 点侧边栏「卡片渲染」看精美版

让 AI 这样输出：

````
```html
<h2>好感度面板</h2>
<table>
  <tr><th>角色</th><th>数值</th><th>阶段</th></tr>
  <tr><td>纪寻声</td><td>167.80</td><td>喜欢</td></tr>
</table>
```
````

也支持 `<html>…</html>` 整段和 `<card>…</card>` 自定义标签。

## 技术栈

- **平台**：Operit ToolPkg API 2.0.0
- **语言**：纯 JavaScript（CommonJS），无构建依赖
- **UI**：Compose DSL + WebView
- **存储**：JSON 环形缓冲，最多 200 条

## 项目结构

```
.
├── plugin/
│   ├── manifest.json          包元信息
│   ├── dist/
│   │   ├── main.js            入口：注册钩子、折叠卡片、存库
│   │   ├── extract.js         从回复文本里提取 HTML 卡片
│   │   ├── store.js           卡片持久化
│   │   ├── page.js            暗色主题页面构造器
│   │   └── ui/render.ui.js    Compose DSL 页面 + WebView
│   ├── build.sh               打包脚本
│   └── README.md              详细文档
├── turn_cards.toolpkg         构建产物
└── push_github.py             一键推送到 GitHub 私有仓库
```

## 已知限制

**气泡内无法直接渲染 HTML。** 气泡渲染器是编译进 APK 的原生组件，插件只能改写喂给它的内容，改不了渲染引擎。

**长按气泡菜单无法扩展。** Operit 未开放 `registerBubbleContextMenu` 接口。插件能注册的只有输入菜单、侧边栏、工具箱、UI 路由这几处。所以入口做在侧边栏。

**需要手动刷新。** 插件页面打开时读一次数据，聊天继续产生新卡片后需点一次「刷新」。

## 详细文档

见 [plugin/README.md](plugin/README.md)。

## License

Private. All rights reserved.
