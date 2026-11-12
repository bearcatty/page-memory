# 维护手册

面向继续开发本扩展的人或 Agent。快速入口见仓库根目录 [`AGENTS.md`](../AGENTS.md)。

## 1. 架构概览

```
┌────────────┐  click / 授权后自动   ┌──────────────────┐
│  Web page  │ ───────────────────► │ capture.js       │
│  (http/s)  │   scripting inject   │ + Readability    │
└────────────┘                      └────────┬─────────┘
                                             │ CAPTURE_PAGE
                                             ▼
┌────────────┐  CAPTURE_ACTIVE_TAB  ┌──────────────────┐
│ popup.js   │ ───────────────────► │ background.js    │
│ app.js     │ ◄── PAGE_SAVED ───── │ (service worker) │
└────────────┘                      └────────┬─────────┘
                                             │ mergeCapture
                                             ▼
                                    ┌──────────────────┐
                                    │ db.js IndexedDB  │
                                    │ DB: page-memory  │
                                    │ store: pages     │
                                    └──────────────────┘
```

- **UI**：`popup`（轻量操作）+ `app`（知识库）
- **逻辑**：`core.js` 无 DOM/Chrome 依赖，可单测
- **注入**：一律 `chrome.scripting.executeScript`；`capture.js` 用 `globalThis.__shiyeCaptureInstalled` 防重复

## 2. 权限模型（为什么这样设计）

历史问题：若默认声明全站 host + content_scripts，或用户把「网站访问权限」设成「点击时」，会出现“必须点插件栏才采集 / 或默认读全站”的混乱，也不利于商店审核。

现行策略：

| Manifest | 含义 |
| --- | --- |
| `activeTab` + `scripting` | 默认点击采集当前页 |
| `optional_host_permissions: http(s)://*/*` | 用户显式开启全站自动 |
| 无 `host_permissions` | 安装时不拿到全站权 |
| 无 `content_scripts` | 安装后不会对所有站默默注入 |

开启全站后：`background` 在 `tabs.onUpdated(status=complete)` 与 `onActivated` 注入。  
撤销全站：`chrome.permissions.remove`，自动注入停止，回到点击模式。

## 3. 数据模型（IndexedDB）

- Database：`page-memory`（version 1）
- Object store：`pages`，`keyPath: id`
- `id` = `canonicalUrl(url)`（去 utm 等）

`mergeCapture(existing, capture)` 要点：

- 同一次导航（`navigationId`）不重复记 visit
- 极短新正文不覆盖已有长正文（防 SPA 中间态）
- `captureStatus`: `article`（正文够长）或 `link`

设置存在 `chrome.storage.local.settings`，默认见 `DEFAULT_SETTINGS`（`core.js`）。

## 4. 关键文件改动指引

| 你想改… | 主要文件 | 注意 |
| --- | --- | --- |
| 点击/自动采集时机 | `background.js`, `capture.js`, `popup.js` | 保持默认非全站；跑 smoke |
| 摘要/搜索/去重 | `core.js`, `tests/core.test.js` | 先补单测 |
| 管理页 UI | `app.html`, `app.css`, `app.js` | `preview` 可无扩展调试演示数据 |
| 弹窗文案/授权 UX | `popup.*` | 授权按钮必须保留可撤销路径 |
| 图标 | `extension/icons/*` | 商店建议正式 128² |
| 隐私/权限披露 | `privacy.html`, `PRIVACY.md`, `docs/chrome-web-store.md` | 与真实行为一致 |
| 依赖 Readability | `package.json` → `npm run check` | 不要手改 vendor 后忘记 check 覆盖 |

## 5. 测试策略

1. **单元**：`npm test` — URL、排除域、merge、搜索、日期。
2. **合规静态**：`npm run check` — 无默认全站权限、JS syntax、同步 vendor。
3. **Smoke（本机 Chrome）**：`npm run smoke`  
   - 无可选权限时：打开网页**不会**自动入库  
   - 无权限时：`scripting.executeScript` 注入应失败  
   - 扩展页可写入 IndexedDB（验证存储通路）  
   - 完整“点击工具栏”手势在无头自动化里不稳定；真机请手动点一次插件确认。

## 6. 发版流程

1. 改代码 + 测试通过  
2. Bump `extension/manifest.json` → `version`（必要时同步 `package.json`）  
3. `npm run package` → `artifacts/page-memory-<ver>.zip`  
4. `git commit` / `git push` 到 `bearcatty/page-memory`  
5. Chrome Web Store 上传新 zip；若权限或数据实践变化，更新商店问卷与隐私政策  
6. 材料参考：`docs/chrome-web-store.md`

## 7. 已知边界

- 隐身窗、`chrome://`、PDF viewer、无 host 授权的页面：不采集或无法注入  
- 服务 worker 可能休眠；靠 `tabs` 事件与用户点击唤醒  
- GitHub Pages 有时 build 失败；对外隐私链接优先用 jsDelivr  
- 本目录是**独立 git 仓库**；与父目录 `work/` 的未初始化大仓库无关  

## 8. 事故速查

| 现象 | 可能原因 | 处理 |
| --- | --- | --- |
| 必须点插件才能采（用户期望自动） | 未开全站可选权限（这是默认设计） | 引导弹窗「开启：所有网站自动记录」 |
| 开了全站仍不采 | 未重新加载扩展；站点仍是「点击时」；paused；排除域 | 检查 `chrome://extensions` 详情与弹窗状态 |
| 审核被拒：权限过宽 | 又加回了默认 host/content_scripts | 撤回；保持 optional + AGENTS 硬约束 |
| `npm run check` 失败抱怨 host_permissions | 有人改了 manifest | 改回 optional-only |
| Readability 行为异常 | vendor 与 npm 版本漂移 | `npm run check` 重同步 |

## 9. 联系与协作

- Issues：https://github.com/bearcatty/page-memory/issues  
- 不要把密钥、本机绝对路径写进扩展运行时代码；文档里的本机路径仅作开发提示。
