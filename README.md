# 拾页 · 浏览记忆（Page Memory）

Chrome Manifest V3 扩展：把网页正文保存在本机，便于稍后找回。

**默认最小权限：点击插件后采集当前页。**  
全站自动记录是可选能力，需用户主动开启。

- 仓库：https://github.com/bearcatty/page-memory
- 隐私政策：https://cdn.jsdelivr.net/gh/bearcatty/page-memory@main/privacy.html
- 上架文案：[`docs/chrome-web-store.md`](docs/chrome-web-store.md)
- **给 Agent / 维护者**：先读 [`AGENTS.md`](AGENTS.md)，细节见 [`docs/MAINTENANCE.md`](docs/MAINTENANCE.md)

## 安装（开发者模式）

1. Chrome 打开 `chrome://extensions`
2. 开启「开发者模式」
3. 「加载已解压的扩展程序」→ 选择本仓库的 `extension/` 目录
4. 打开任意网页，点击工具栏「拾页」→ 默认会保存当前页
5. 若需要打开即自动记录：在弹窗中开启「所有网站自动记录」

## 功能

- 默认点击采集当前标签页；可选全站自动
- Readability 提取正文；失败时保留短文本或链接
- 本地 IndexedDB 存储，支持搜索、筛选、长期保留、归档、昨日回顾
- 暂停保存、域名排除、JSON 导出/导入
- 无需账号，正文不上云

## 开发

```bash
npm install
npm run check
npm test
npm run preview
npm run smoke
npm run package
```

- `npm run preview`：`http://127.0.0.1:4173` 管理页演示（无扩展权限）
- `npm run smoke`：启动本机 Chrome，验证点击采集与可选全站自动
- 打包产物：`artifacts/page-memory-<version>.zip`

## 合规说明

- `manifest.json` **不**声明默认 `host_permissions`
- **不**默认注册全站 `content_scripts`
- 全站访问仅通过 `optional_host_permissions`，由用户在弹窗中授权/撤销

## 当前边界

- 摘要为本地规则提炼，不是云端大模型
- 隐身窗口、Chrome 内部页、PDF 阅读器、受限页不采集
- 卸载扩展会删除本地扩展数据；请先导出备份

Readability 使用 Apache-2.0，见 `extension/vendor/LICENSE-Readability.md`。
