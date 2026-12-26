# 选中即搜 · 快捷键搜索

一个 Chrome Manifest V3 扩展：选中网页文字后按快捷键，直接发送到指定搜索引擎搜索，无需再点右键菜单。

## 功能

- **页面内快捷键**：默认 `Alt+S`（绑在百度引擎上），选中文字后直接按下即可搜索；每个引擎自带一个快捷键，直接在搜索引擎行里录制，无需单独维护映射列表。
- **浏览器全局快捷键**：默认 `Ctrl+Shift+Y`（macOS 为 `Command+Shift+Y`），固定使用默认引擎；可在 Chrome 快捷键管理页重新绑定。
- **多搜索引擎**：内置百度、Google、Bing 三个预设，支持自定义 URL 模板；URL 中不含 `{q}` / `%s` 时视为直接打开该链接（无需选中文字，不拼接搜索词）。
- **弹窗搜索**：点击工具栏图标，可直接查看当前选中文字并选择任一引擎搜索。
- **配置持久化**：支持导入/导出 JSON 配置。
- **Referer 注入（每个引擎一个开关）**：在设置页搜索引擎行打开「Referer」开关，即可为该引擎自动注入站内 Referer，解决部分网站搜索页跳回首页的问题。保存后立即生效，无需重装插件。
- **网站图标自动抓取**：点击引擎展开区的「刷新图标」，自动从该引擎站点抓取 favicon 并显示为图标；抓不到时保留文字图标。
- **紧凑展开式设置页**：所有配置（搜索引擎 + 常规）集中在一张列表里，点击任意一行向下展开编辑，收起后只显示摘要。

## 安装

1. 打开 Chrome，地址栏输入 `chrome://extensions`。
2. 打开右上角「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择本文件夹（即包含 `manifest.json` 的 `右键搜` 目录）。
4. 安装后建议将扩展固定到工具栏，便于使用弹窗。

> 本扩展不需要联网安装依赖，也不需要任何账号。

## 使用

| 方式 | 操作 | 说明 |
| --- | --- | --- |
| 页面内快捷键 | 选中文字 → 按 `Alt+S` | 使用绑定了该组合键的引擎（默认百度） |
| 全局快捷键 | 选中文字 → 按 `Ctrl+Shift+Y` | 固定使用默认引擎，可重绑定 |
| 工具栏弹窗 | 选中文字 → 点击图标 → 点击引擎 | 适合临时切换引擎 |
| 直接打开链接 | 按绑定了「无 `{q}` 引擎」的快捷键 | 不改写链接、不拼接搜索词，无需选中文字 |

搜索结果默认在新标签页打开，可在设置页改为当前标签页或新窗口。

## 配置

点击工具栏图标 →「设置」，或直接访问扩展详情页的「扩展程序选项」。

- **展开式列表**：设置页只有一张列表，每个引擎一行；点击任意行向下展开编辑区，再点一次收起。常规设置是列表最后一行（齿轮图标），点开可配置默认引擎、打开方式、操作提示与全局快捷键入口。
- **搜索引擎**：URL 中 `{q}`（或 `%s`）会被替换为 URL 编码后的搜索词；不含占位符时**直接打开该 URL 本身**（不追加 `?q=`，也不要求先选中文字）。展开区的「快捷键」按钮点击后按键即可录制，按 `Esc` 清除已设置的快捷键；组合键必须包含 `Ctrl` / `Alt` / `Shift` / `Meta` 中至少一个修饰键，且不能与其他引擎重复。展开区可改名称、URL、图标文字，「完成」收起。
- **刷新图标**：展开区点「刷新图标」，后台按引擎 URL 抓取站点 favicon（优先解析首页 `<link rel=icon>`，回退 `/favicon.ico`），成功后转为内嵌图片显示。部分站点在国内网络无法访问，会保留原文字图标，不影响功能。
- **Referer 开关**：在需要站内 Referer 的引擎展开区勾选「Referer」。Referer 值自动取该引擎站点首页，匹配路径自动取引擎 URL 的路径（如 `/search`），无需填写任何额外字段。保存后通过动态规则即时生效。
- **旧配置兼容**：此前版本的独立快捷键列表与 Referer 规则列表会在加载时自动迁移到对应引擎，无需手动重建。
- **全局快捷键**：设置页提供入口按钮，打开 `chrome://extensions/shortcuts` 修改。Chrome 规定扩展命令快捷键必须包含 `Ctrl` 或 `Alt`，且系统保留组合（如 `Ctrl+Shift+T`）不可覆盖。
- **修改后必须点击「保存设置」**，否则不会生效。

## 限制与说明

- 内容脚本无法注入 `chrome://` 页面、Chrome 应用商店及部分 PDF 阅读器页面；在这类页面上快捷键不可用。
- 全局快捷键由 Chrome 统一管理，若与系统或其他扩展冲突，请在 `chrome://extensions/shortcuts` 中调整。
- 页面脚本若自行捕获并阻止了键盘事件，可能干扰页面内快捷键；此时可改用全局快捷键。

### 关于 Referer 注入

部分网站的搜索页要求站内 Referer，否则静默 302 回首页。扩展用 `declarativeNetRequest` 动态规则为目标请求注入 Referer，即时生效。

- 开关位置：设置页 →「搜索引擎」→ 对应引擎行右侧的「Referer」复选框。
- 开启后自动注入 `Referer: <该站首页>`，匹配路径取引擎 URL 的路径（如 `/search`），无需填写域名、路径或 Referer 值。
- 遇到需要该机制的网站时，在设置页添加对应引擎并打开此开关即可；此前使用旧版规则列表的配置会在加载时自动迁移为引擎开关。
- 关闭开关后对应动态规则立即移除。
- 部分站点的自动 JS 挑战约需 8 秒，属正常现象，无需手动操作。

## 文件结构

```
manifest.json      扩展清单
background.js      后台服务：取选中文字、执行搜索、全局快捷键、favicon 抓取
content.js         页面内快捷键监听
shared.js          预设引擎与公共函数
popup.html/js/css  工具栏弹窗
options.html/js/css 设置页
icons/             图标
tools/make_icons.py 图标生成脚本（可选）
tools/smoke_test.mjs 端到端冒烟测试（可选，需 Node 18+）
tools/test_recording.mjs 快捷键录制回归测试（可选）
tools/test_referer_config.mjs 引擎级 Referer 开关验证（可选）
tools/test_settings_flow.mjs 设置页保存后快捷键生效验证（可选）
tools/test_favicon.mjs favicon 抓取与刷新验证（可选）
design/             设置页 UI 设计原型（方案 A 展开式 / 方案 B 按钮弹出式）
```

## 验证

已通过端到端冒烟测试：无头 Chrome 加载扩展 → 页面选中文字 → 模拟 `Alt+S` → 校验搜索标签页 URL 正确生成。

```bash
node tools/smoke_test.mjs
```

快捷键录制回归测试验证「按 Ctrl、Shift 不会提前结算，按到主键 1 才生成 Ctrl+Shift+1」：

```bash
node tools/test_recording.mjs
```

Referer 注入端到端验证：模拟该站自动挑战流程，确认最终停在搜索结果页：

```bash
node tools/test_referer.mjs
```

引擎级 Referer 开关与配置迁移验证（开启/关闭/改 URL/多引擎/旧 refererRules 与旧 hotkeys 迁移）：

```bash
node tools/test_referer_config.mjs
```

设置页保存流程验证（录制 → 保存 → 按快捷键，含旧版内容脚本兼容检查）：

```bash
node tools/test_settings_flow.mjs
```

favicon 抓取验证（link 图标 / 回退 favicon.ico / 无效 URL / 设置页刷新，均用本地服务，不依赖外网）：

```bash
node tools/test_favicon.mjs
```

修复回归验证（Esc 清除快捷键、弹窗图标渲染 data:image）：

```bash
node tools/test_bugfix.mjs
```

无 `{q}` 引擎直接打开链接验证（单元断言 + 无选区快捷键 + 有选区搜索 + 后台消息）：

```bash
node tools/test_direct_url.mjs
```

> Chrome 137 及以上品牌版已移除 `--load-extension` 启动参数，测试脚本改用 CDP `Extensions.loadUnpacked` 加载扩展；手工安装请使用 `chrome://extensions` 的「加载已解压的扩展程序」。
