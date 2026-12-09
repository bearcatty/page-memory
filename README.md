# 拾页 · Shiye (Page Memory)

**Close unread tabs without losing them — search the full text of saved pages 100% locally, with optional free 100-page cross-device cloud sync.**  
**关掉未读标签不怕忘，支持按正文关键词在本机秒找回。默认 100% 本地零账号，可选 Google 登录免费跨端同步 100 页。**

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Install%20Shiye-6d5efc?style=for-the-badge&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/bmabganpnohciobojdkcgalmhnejcime)
[![Website](https://img.shields.io/badge/Website-shiye.app-2c203d?style=for-the-badge)](https://shiye.app/)
[![Local First](https://img.shields.io/badge/Privacy-100%25%20Local%20%C2%B7%20No%20Account-3a8d6b?style=for-the-badge)](./PRIVACY.md)

![Shiye demo: search saved page text and find closed unread tabs locally](docs/assets/shiye-demo.gif)

---

## Why Shiye? / 为什么做拾页？

Chrome's built-in history only searches page titles and URLs — never the text you actually read. Meanwhile, most tab managers either force-sweep all your open tabs into one list or ask you to upload your browsing history to a cloud account.

**Shiye** separates the two jobs cleanly and keeps everything in your local browser IndexedDB:

1. **Opt-in Tab Memory & One-Click Stashing（历史标签与一键收标签）**: Record URLs, titles, and opening times of ordinary tabs, or stash open tabs in the current window in one click (optionally closing unpinned tabs). Import existing OneTab exports or Chrome Bookmarks HTML with zero extra permissions.
2. **Popup Quick Search & Local Full-Text Search（极速搜索与本机正文搜索）**: Search saved titles and body text straight from the toolbar popup (`Alt+Shift+S`) or the full library page. By default, clicking the icon saves only the active page (zero broad host permissions on install); opt in via `optional_host_permissions` to auto-extract foreground articles locally with Mozilla Readability.
3. **100% Local-First by Default + Optional 100-Page Free Cloud Sync（默认本地零账号 + 可选 100 页免费云同步）**: Unlimited local storage in IndexedDB with no account required. If you want cross-device sync, optionally sign in with Google to sync up to **100 pages (full text, tags, and tombstones)** for free. Pause anytime, exclude sensitive domains, and export/import as plain JSON.

---

## Install / 安装使用

- **Chrome Web Store（推荐）**：[Install Shiye](https://chromewebstore.google.com/detail/bmabganpnohciobojdkcgalmhnejcime)
- **Live Website & Demo（在线演示）**：[shiye.app](https://shiye.app/) / [English](https://shiye.app/en/)
- **Load Unpacked（开发者本地加载）**：
  1. Open `chrome://extensions` and enable **Developer mode**.
  2. Click **Load unpacked** and select this repository's `extension/` directory.

---

## Honest Boundaries / 已知边界

- **Local-first + optional 100-page free cloud sync**: Unlimited local use requires no account and never uploads data. Signing in with Google is 100% optional and syncs up to 100 active pages (full text + tags, prioritized by starred & newest) across devices for free. No LLM Q&A or semantic vector search yet; summaries are extractive snippets and search is local keyword/substring matching with Latin typo tolerance.
- **Supported pages**: Ordinary `http(s)` tabs only. Incognito windows, Chrome internal pages, and built-in PDF viewers are not captured. Single-page text is capped at 200,000 characters.
- **Privacy reminder**: Form inputs and editable fields are stripped before saving, and Gmail/Outlook are excluded by default, but already-rendered private content on other sites may still be saved if automatic capture is enabled. Exclude banking, chat, or internal work domains in **Settings & Data**. Uninstalling removes local browser data — export JSON backups whenever needed.

---

## Development & Verification / 开发与验证

Zero frontend framework dependencies (pure ES Modules + `@mozilla/readability` 0.6.0, Apache-2.0).

```bash
npm ci
npm run check          # Manifest V3, permission boundary, JS syntax check
npm test               # Unit tests (core, search, tab-memory, i18n, popup, beta-client)
npm run build:site     # Build shiye.app static site into dist/
npm run check:site     # Verify generated HTML, links, checksums, and boundaries
npm run package        # Build release ZIP into artifacts/page-memory-*.zip
HEADLESS=1 npm run smoke
```

---

## Documentation / 文档

- [Privacy Policy / 隐私政策](PRIVACY.md)
- [Chrome Web Store Listing](docs/chrome-web-store.md)
- [Localization Guide](docs/LOCALIZATION.md)
- [Maintenance Guide](AGENTS.md) · [Website Architecture](docs/website-architecture.md)
- [Launch Drafts (V2EX / Show HN / Weekly / Jike)](docs/launch/)

Mozilla Readability is licensed under Apache-2.0 (see `extension/vendor/LICENSE-Readability.md`).
