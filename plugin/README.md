# 卡片渲染（Card Render）

Operit ToolPkg 插件，包 ID `com.operit.turn_cards`，API 版本 2.0.0。

## 它解决什么问题

Operit 的聊天气泡是原生 Flutter 组件，只认 Markdown，不认 HTML。所以 AI 想给你看一张漂亮的情感面板、座位表、状态栏，贴出来只会是一堆裸露的代码。

这个插件把 HTML 卡片从对话里"捞"出来，存到插件自己的数据目录，然后用一整块 WebView 页面配合完整的 CSS 重新渲染。渐变边框、圆角阴影、暗色主题、表格斑马纹，全都能用。

气泡里干净，侧边栏里好看。

## 怎么用

**第一次使用：**

1. 工具箱里导入 `turn_cards.toolpkg`
2. 启用插件
3. 侧边栏会出现「卡片渲染」入口

**日常使用：**

正常聊天。当 AI 在回复里用 `html` 围栏写卡片时，插件会自动接管：

- 回复发出的一瞬间，卡片被抽取存入插件数据目录
- 气泡里那段代码折叠成一行提示：`> 已收起 N 张卡片，点侧边栏「卡片渲染」查看`
- 点侧边栏「卡片渲染」，进入全屏页面，看到用真实 CSS 渲染出来的效果

**让 AI 输出卡片：**

````
```html
<h2>好感度面板</h2>
<table>
  <tr><th>角色</th><th>数值</th><th>阶段</th></tr>
  <tr><td>纪寻声</td><td>167.80</td><td>喜欢</td></tr>
  <tr><td>林栖梧</td><td>154.00</td><td>在意</td></tr>
</table>
```
````

也支持 `<html>…</html>` 整段和 `<card>…</card>` 自定义标签两种写法。

## 页面里有什么

**卡片外壳**：20px 圆角，暗色半透明背景，顶部一道三色渐变条（蓝紫金），四周柔和的外阴影和内高光。

**排版细节**：

- 标题走渐变分隔线，一级比一级轻
- 表格首行是大写小字距的表头，单双行交替底色，圆角裁切
- 引用块左侧一道蓝色竖线，淡蓝底色
- 列表符号染成主题蓝
- 代码块深色底、等宽字体
- 加粗纯白，斜体紫色
- 链接青色带下划线

**移动端适配**：屏幕宽度小于 480px 时自动收窄内边距、缩小字号，表格不横向溢出。

## 数据存哪儿

```
<插件空间数据目录>/cards.json
<插件空间数据目录>/last-chat.txt
```

`cards.json` 是环形缓冲，最多 200 条，超出自动淘汰最旧的。同一对话同一条回复重复触发只覆盖不重复。

`last-chat.txt` 记录最近活跃的对话 ID，渲染页据此筛选。

## 支持的 HTML 标签

| 类别 | 标签 |
|---|---|
| 标题 | `h1` – `h6` |
| 段落 | `p`、`div`、`section`、`article` |
| 强调 | `b`、`strong`、`i`、`em`、`u`、`mark` |
| 列表 | `ul`、`ol`、`li` |
| 表格 | `table`、`thead`、`tbody`、`tr`、`th`、`td` |
| 引用 | `blockquote` |
| 代码 | `pre`、`code` |
| 其他 | `hr`、`br`、`a`、`span`、`img` |

`style`、`script`、`svg`、`head`、注释会被丢弃，正文不受影响。

## 安全设计

- 所有钩子函数全程 `try/catch`，任何异常都返回 `undefined`，宿主自动回退原生渲染
- 最多同时接管 64 个会话，超限主动放弃
- 只读本地文件，不发任何网络请求
- WebView 只响应 `turn-cards.local/render` 一个路径，其余一律 block

## 目录

```
plugin/
  manifest.json          包元信息
  dist/main.js           入口：注册钩子、折叠卡片、存库
  dist/extract.js        从回复文本里提取 HTML 卡片
  dist/store.js          卡片持久化（JSON 环形缓冲）
  dist/page.js           暗色主题页面构造器
  dist/ui/render.ui.js   Compose DSL 页面 + WebView
  build.sh               打包脚本
  README.md
```

## 构建

```bash
cd plugin
python3 -c "
import os, zipfile
with zipfile.ZipFile('../turn_cards.toolpkg', 'w', zipfile.ZIP_DEFLATED) as z:
    z.write('manifest.json', 'manifest.json')
    for root, _, files in os.walk('dist'):
        for f in files:
            p = os.path.join(root, f)
            z.write(p, p)
    z.write('README.md', 'README.md')
"
```

或者直接跑 `./build.sh`。

## 已知限制

**气泡内无法直接渲染 HTML。** 这是 Operit 的架构决定的：气泡渲染器是编译进 APK 的原生组件，插件只能改写喂给它的内容，改不了渲染引擎。想要精美效果，必须走 WebView 页面这条路。

**长按气泡菜单无法扩展。** Operit 没有开放 `registerBubbleContextMenu` 这类接口，插件能注册的只有输入菜单、侧边栏、工具箱、UI 路由这几处。所以入口做在侧边栏。

**需要手动点刷新。** 插件页面打开时读一次当前数据，聊天继续产生新卡片后需要点一次「刷新」才会更新。这是为了性能和可预测性做的妥协。
