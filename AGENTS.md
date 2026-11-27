# AGENTS.md — 维护指南（给后续 Agent）

本文件是 Page Memory /「拾页」的维护入口。改代码前先读完「硬约束」，再动权限与采集相关逻辑。

## 项目是什么

- Chrome MV3 扩展：把网页正文保存在**本机** IndexedDB，供搜索与回顾。
- 仓库：https://github.com/bearcatty/page-memory
- 本地路径常见为：`idea/chrome-memory/`（独立 git 仓库，不要提交到上层 `work/` 大仓库）
- 当前版本以 `extension/manifest.json` 的 `version` 为准（现为 `0.4.0`）

## 硬约束（合规 / 审核）

1. **默认不得全站采集。**  
   - 禁止在 `manifest.json` 添加默认 `host_permissions`。  
   - 禁止默认注册全站 `content_scripts`。  
   - 全站能力只能走 `optional_host_permissions`，由用户在弹窗里主动开启/关闭。
2. **默认模式 = 点击采集。**  
   依赖 `activeTab` + `scripting`：用户点击插件或「保存当前页」时，才注入并保存**当前标签页**。
3. **数据不上云。**  
   无账号、无自建同步后端；摘要/主题为本地规则。改动若引入联网上传，必须先改 `privacy.html` / `PRIVACY.md` 并更新商店披露。
4. `scripts/check.mjs` 会断言「无默认 host_permissions / 无 content_scripts」。不要删这些检查来“图方便”。

## 目录地图

```
extension/           # 真正打包上传的扩展根目录
  manifest.json      # MV3；版本号只在这里升（package 脚本读它）
  background.js      # service worker：权限、注入、保存入口
  capture.js         # 页面内采集（编程注入，非默认 content_script）
  core.js            # URL/摘要/搜索/mergeCapture 纯逻辑
  db.js              # IndexedDB
  popup.*            # 弹窗：点击保存 + 开关全站自动
  app.*              # 管理页（知识库 UI）
  vendor/Readability.js  # 由 npm run check/package 从 node_modules 同步
scripts/
  check.mjs          # 语法 + 合规断言 + 同步 Readability
  package.mjs        # → artifacts/page-memory-<version>.zip
  preview.mjs        # 无扩展权限的管理页预览
  smoke-extension.mjs# 本机 Chrome：验证真实采集、暂停、排除、撤销与数据控制
docs/
  chrome-web-store.md # 商店文案与权限说明
  MAINTENANCE.md      # 更细的架构与变更清单
privacy.html         # 对外隐私政策（商店 URL）
PRIVACY.md           # 隐私政策摘要
AGENTS.md            # 本文件
```

## 常用命令

```bash
npm install
npm test              # core 纯逻辑
npm run check         # 合规 + JS 语法 + 同步 Readability
npm run preview       # http://127.0.0.1:4173 演示管理页
npm run smoke         # 需本机 Google Chrome；验证权限模型
npm run package       # 产出 artifacts/page-memory-*.zip（勿把 zip 提交进 git）
```

## 采集模式怎么工作

| 模式 | 何时采集 | 实现要点 |
| --- | --- | --- |
| 默认·点击 | 打开 popup / 点「保存当前页」 | `CAPTURE_ACTIVE_TAB` → 有效 tab/document 的短期单次 token → `__shiyeCaptureNow(token)` → 等待真实提交回执 |
| 可选·全站自动 | 用户授权后，HTTP(S) 页 `complete`/切换前台 | `permissions.contains(http/https)` 为真时，`tabs.onUpdated` / `onActivated` 才注入 |
| 暂停 | 设置 `paused: true` | background 与 capture 均跳过写入 |

消息类型（background）：

- `CAPTURE_PAGE` — 内容脚本上报一页
- `CAPTURE_ACTIVE_TAB` — 点击采集当前标签
- `HOST_ACCESS_STATUS` / `REQUEST_HOST_ACCESS` / `REVOKE_HOST_ACCESS` — 可选全站权限
- `OPEN_LIBRARY` — 打开 `app.html`
- `PAGE_SAVED` — 写入成功后广播，管理页刷新

## 改代码时的检查清单

发布前或交回用户前，至少：

1. `npm test && npm run check`
2. 若动到权限/注入/background/capture：再跑 `npm run smoke`
3. 若行为或数据流有隐私相关变化：同步改 `privacy.html`、`PRIVACY.md`、`docs/chrome-web-store.md`
4. 升版本：只改 `extension/manifest.json` 的 `version`（以及需要时 `package.json`），再 `npm run package`
5. 提交仅限本仓库（不要推进上层 monorepo）。**GitHub 推送会自动触发 Actions 部署，必须将 push 视为生产发布，而非普通保存。**
   - 用户已明确要求每次推送前谨慎检查；不得沿用此前“修改后自动 push”的约定。
   - 推送前检查完整待推送差异、目标分支、工作流触发条件与相关验证结果，确认部署范围符合本次授权。
   - 普通修改默认先完成本地实现与验证；用户明确要求推送或发布时再执行。

## 商店与隐私 URL

- 开发者后台：https://chrome.google.com/webstore/devconsole
- 上架文案：`docs/chrome-web-store.md`
- 隐私政策（当前可用）：https://cdn.jsdelivr.net/gh/bearcatty/page-memory@main/privacy.html
- 备用 Pages：https://bearcatty.github.io/page-memory/privacy.html（若 build 失败，仍以 jsDelivr 为准）
- 上传包：仅 `extension/` 打成的 zip（`npm run package` 已处理）

## 不要做的事

- 不要为了“更好用”把全站权限改回默认开启。
- 不要把 `node_modules/`、`artifacts/`、`*.zip` 提交进 git。
- 不要在 content script / 扩展页加载远程脚本（违反 MV3 与商店政策）。
- 不要假设上层 `/Users/.../work` 的 git 状态属于本项目。

## 相关文档

- 架构与数据模型细节：`docs/MAINTENANCE.md`
- 用户向说明：`README.md`
- 商店材料：`docs/chrome-web-store.md`

## 0.3.0 新增维护约束

- 自动写入每次检查可选全站授权；手动写入必须使用后台绑定 tab/document 的单次 token。不要用延时或旧库存在冒充保存成功。
- IndexedDB 版本 2，新增 `deleted` store。删除后自动写入受墓碑限制，手动保存可解除；清空走 `CLEAR_LIBRARY` 写入队列并暂停。
- 页面文本搜索在 `search-worker.js` 执行，数据 revision 与查询序号必须防止旧结果覆盖；记录采用不可变替换以保持搜索缓存正确。
- 正文摘录不能被营销 meta 覆盖。保留 hash 路由（#/、#!/），多标签 navigation 去重。
- 发布包必须排除 `fixtures/*`；端到端测试不得用直接写数据库代替采集验收。

## 官网架构

- 根目录 index.html 是官网首页内容模板，网站完整HTML由 scripts/build-site.mjs生成；不是扩展管理页。
- 官网源在 website/，输出 dist/；禁止部署整个源码仓库。
- /app/ 当前是本机扩展入口指引，/demo/ 仅示例。官网不能宣称已同步或读取扩展私有IndexedDB。
- 域名与真实商店链接集中在 website/config.json。网站修改后运行 build:site、check:site 与既有 npm test/check；不改扩展行为无需重复smoke。

- 官网不公开 GitHub/Issues/仓库地址或更新记录；现提供用户明确指定的反馈邮箱 bearcatty@gmail.com（mailto 入口）；站内表单收集留到后续。check:site 对公开产物执行仓库地址回归检查。

## 0.4.0 历史标签模式

- 默认关闭 `settings.tabMemoryEnabled`，由扩展页明确开启。仅消费已有 tabs 元数据（包括 pendingUrl、可靠 opener），不得加载/激活后台标签或借机注入正文；无新 host/history 权限。
- 与 pages 按 canonicalUrl 共用记录，tabMemory 保存firstOpened/lastOpened/pending/openCount及最多32条opens线索，visits仍仅为正文采集访问，mergeCapture必须保留tabMemory，metadata不得降级正文与个人整理。
- 标签生命周期状态存chrome.storage.session（跨worker暂停），不只靠内存；元数据写入与采集/CLEAR_LIBRARY共用后台队列，DB事务检查deleted。
- 全局暂停/排除/隐身同样适用。删除和清空保留最小URL停止标记防回填，清空暂停两种保存；只有明确手动保存/导入/重新收下可恢复。关闭metadata不撤销正文授权。
- JSON v2保留新元数据和处理状态，兼容v1且跳过已有记录；设置/权限不备份迁移。仍使用IDB v2，无破坏性schema变更。
- 新风险验证：`HEADLESS=1 npm run smoke:tabs`；所有测试仅隔离headless，不回退有头。生产基线6658f332，当前只本地候选，任何push/merge均须另有明确发布授权。

## PB1 可选网络客户端

- beta-config.js API默认空，不得拿生产域名试写；core写入不await统计网络。beta-client.js仅白名单事件/自愿反馈，独立consentOrigin+generation、最多8项队列、3秒预算、撤回清队列/ID及abort。新增服务origin重选，禁止透传record/任意metadata。
- 用户反馈匿名可用，单独linkInstance才关联；反馈草稿仅失败时本机保留，真实编号才报成功。服务/网站/受保护运营后台归OP独立候选，本地联调不包含生产安装授权。
- 默认无host权限仍是硬约束；反馈请求只在实际用户动作申请精确API站点，不改全站正文权限模型。HEADLESS=1 npm run smoke:beta为本地协议fixture；真实后端持久化/鉴权由独立测试提供，不混称产品通过。

清空还会为当时仍开的普通标签建立本机URL指纹停止标记（不保存未入库URL原文），防止暂停期间未入库的旧标签在继续后回填；明确重新收下或手动保存才解除。

## zh-CN / en localization

- Prefer local authored `uiText`/`uiHtml` catalogs; interpolated user titles/body/URLs/tags are data and must remain original. Initial-document localization must run before private data is rendered; never observe/translate private DOM.
- `shiye-ui-language` is an independent local UI preference, never a capture/consent switch. All record times remain numeric; display, Yesterday, filters and filenames use the user's local calendar consistently.
- Build both website languages and verify their links/CSP/feedback root. Native manifest `_locales` use approved privacy facts, max132 description characters. No network translation SDK/service or new permission.
- Use isolated headless localization smoke and targeted tests; do not rerun unrelated core/service suites for copy changes. Existing store/public-unpacked identities and frozen candidate lines stay separate.
