# 拾页 · 浏览记忆（Page Memory）

授权一次，浏览即保存。日后按正文、关键词与访问时间找回看过的网页。

Chrome Manifest V3 扩展，当前版本 **0.4.0**。正文、摘要与索引留在本机；无需账号或 API Key。

## 安装与第一条记忆

1. Chrome 打开 `chrome://extensions`，开启「开发者模式」。
2. 选择「加载已解压的扩展程序」→ 本项目 `extension/` 文件夹。
3. 管理页会自动打开。点击 **开启所有网站自动记录**，在 Chrome 提示中授权。
4. 在新标签页打开普通文章，在前台停留约 2 秒；回到管理页即可看到正文存档和访问时间。
5. 点击工具栏「拾页」可查看当前模式和保存状态、立即保存、暂停或撤销自动权限。

不开启全站权限时，点击扩展图标会保存当前页。安装本身不会默认读取所有网站。

本地加载目录：`/Users/bytedance/work/idea/chrome-memory/extension`。更新前导出 JSON 备份，下载并解压新版，用新版全部文件替换原加载目录中的旧文件，保持路径不变；再重新加载扩展、核对版本并刷新已有网页，不要先卸载。

## 已具备的功能

- Readability 正文提取，异步内容与 SPA/hash 路由支持，链接与正文状态区分。
- URL 去重、真实重访时间记录，多标签页内容更新不重复计数。
- 本地正文摘录与主题提炼，摘要可与存档正文核对。
- 卡片/列表管理页，Worker 检索、正文高亮、主题/日期筛选、48 条分页。
- 长期保留、归档、自定义标签、正文阅读与访问记录。
- 昨日主题回顾与最多五条精选摘录，可选本地提醒。
- 暂停、域名排除、可撤销全站授权、JSON 备份/导入。
- 删除记录后阻止自动重新收录；手动保存或导入可恢复。
- 清空知识库并暂停保存，避免删除后立即自动回填。

## 验证与开发

```bash
npm ci
npm run check
npm test
npm run smoke
npm run benchmark
npm run preview
npm run package
```

- `preview`：`http://127.0.0.1:4173`，演示管理页；示例不会写入真实知识库。
- `smoke`：真实 Chrome、隔离临时用户配置，验证正文提取→后台→数据库→管理页及权限边界。不会修改日常 Chrome 用户配置。
- `benchmark`：2,000 条合成记录的冷/暖检索基准，仅测核心计算，不等于真实用户响应时间。
- 发布包：`artifacts/page-memory-0.4.0.zip`。不含测试 fixture 或开发依赖。

## 已知边界

这是本地浏览记忆产品，尚未提供大模型问答、语义向量检索、知识图谱、账号同步或移动客户端。摘要是正文摘录，搜索是关键词/中文片段/英文拼写容错，无法保证仅凭同义表达找到内容。

仅支持普通 HTTP(S) 前台网页。隐身窗口、Chrome 内部页、浏览器 PDF 阅读器、受限页不能采集。单篇正文最多 200,000 字符，超长内容会显示截断；动态错误或登录页可能无法取得完整正文。

已展示的敏感内容可能进入存档。表单与可编辑区域会移除，但无法自动识别所有私人信息。请按需排除邮箱、金融、聊天等站点。删除单条时保留该 URL 的本地停止记录标记；清空知识库会删除标记并暂停。卸载会移除数据，建议先导出。

## 文档与仓库

- [产品评估与验收](docs/product-audit-0.3.0.md)
- [0.3.0 发布说明](docs/release-0.3.0.md)
- [Chrome Web Store 材料](docs/chrome-web-store.md)
- [维护入口](AGENTS.md) / [维护手册](docs/MAINTENANCE.md)
- [隐私政策](https://bearcatty.github.io/page-memory/privacy.html)
- [代码与反馈](https://github.com/bearcatty/page-memory)

Mozilla Readability：Apache-2.0，见 `extension/vendor/LICENSE-Readability.md`。

## shiye.app 官网

官网包含产品首页、下载、知识库入口指引、演示、帮助与隐私。网站不会读取扩展内的私人存档。

```bash
npm run preview:site   # localhost:4174
npm run build:site     # 部署 dist/
npm run check:site
```

[网站架构](docs/website-architecture.md) · [托管配置](docs/shiye-deployment.md)。主域配置集中在 `website/config.json`；商店链接未配置时明确提供开发版ZIP，不伪造上架状态。

研发 smoke 默认只启动隔离的 headless Chrome：`HEADLESS=1 npm run smoke`。`HEADLESS=0` 会直接停止；不回退有头浏览器、不隐藏或操作日常 Chrome。工具栏 activeTab 与原生授权弹窗不在无头验证范围，单列未验。

## 历史标签收件箱（0.4.0）

在弹窗点「历史标签」，主动开启后收下当前/后续普通标签（含未激活标签），只存本机URL、标题、打开时间、可靠父标签来源和待处理状态。后台页不会被加载、激活或提取正文，不需要全站正文权限。关闭标签后仍可按时间/域名/状态找回、单个重开；打开不等于读完。与正文共用URL条目，实际合法采集后补正文。

全局暂停、排除、隐身、删除停止标记均适用。清空保留最小URL停止标记并暂停；明确「重新收下当前标签（含已删除）」才恢复已删除网址。JSON v2备份恢复打开线索与状态，兼容v1，不迁移设置/权限；卸载前先备份。不追溯安装前已关闭历史。

历史标签首次开启时，已有标签只记录收下时间，不推测此前的打开时间；后续记录观察到的打开时间。
