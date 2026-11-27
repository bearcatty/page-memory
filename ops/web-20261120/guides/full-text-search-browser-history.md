# Full-text search for browser history without uploading your data to the cloud

*By the maker of Shiye · 27 November 2026*

Many read-later and knowledge tools offer full-text search, but they require an account and upload every page you save to remote servers. If you want full-text search across your reading history while keeping your browsing records strictly on your own computer, a local-first extension is a cleaner fit.

### 1. Keep your reading archive on your device

Shiye stores saved page text, metadata, and tab-opening clues in your current Chrome browser's IndexedDB. There is no account sign-up, no API key, and no cloud database holding your reading history. You can pause saving at any time, exclude sensitive domains, and export your full library as plain JSON whenever you want a backup.

### 2. Combine unread tab memory with optional body search

You do not have to choose between an uncluttered tab bar and searchable reading notes:

1. Turn on **Tab Memory** (no extra host permission required) to keep links, titles, and opening times of ordinary tabs so you can close unread tabs without losing them.
2. Save page text for important articles by clicking the toolbar icon — or opt into automatic foreground saving when you want full-text search across everything you read.
3. Search by date range, website, or a remembered phrase from the article body.

| Capability | Cloud read-later apps | Shiye |
| --- | --- | --- |
| Full-text search | Yes (on vendor servers) | Yes (local Web Worker + IndexedDB) |
| Account required | Usually yes | No |
| Default broad site access | Varies | No (opt-in only) |
| Cross-device cloud sync | Yes | Not included (local-only) |

### When you should choose a cloud tool instead

If cross-device sync across phone and multiple computers, team sharing, or AI chat over your bookmarks is essential to your workflow, a cloud service is the right tool. Shiye is built specifically for people who prefer a fast, private, local-only reading memory in Chrome.

[Install Shiye from the Chrome Web Store](https://chromewebstore.google.com/detail/bmabganpnohciobojdkcgalmhnejcime).

### Related guides

[Search Chrome history by page content](/en/guides/search-chrome-history-by-page-content/) · [Local tab history vs session restore](/en/guides/local-tab-history-vs-session-restore/) · [Find closed unread tabs](/en/guides/find-closed-unread-tabs/) · [OneTab alternative](/en/guides/onetab-alternative/)
