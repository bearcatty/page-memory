# How to search Chrome history by page content (not just titles)

*By the maker of Shiye · 27 November 2026*

Chrome's built-in history (`chrome://history`) only searches page titles and URLs. If you remember a specific paragraph, error message, or phrase from an article you read last week — but not the headline or domain — standard browser history cannot find it.

Shiye is a local-first Chrome extension that lets you save readable page text on your own device and search inside the saved body later, without creating an account.

### 1. Why Chrome history misses what you remember

Most of the time you remember an idea or a concrete phrase from inside an article, not the SEO headline the author chose. Because Chrome does not index page body text, searching for a remembered phrase returns zero results even when the page is sitting in your history.

### 2. How Shiye searches saved page text locally

Shiye keeps permissions minimal by default: clicking the toolbar icon saves only the active tab. When you want ongoing recall, you can optionally grant site access so foreground articles are extracted locally with Mozilla Readability and stored in your browser's IndexedDB.

Later, typing a remembered word or short phrase searches titles, URLs, and saved page text in a local Web Worker, highlighting matching snippets so you can verify the exact passage before reopening the page.

| Need | Chrome built-in history | Shiye (local library) |
| --- | --- | --- |
| Search page titles and URLs | Yes | Yes |
| Search words inside saved article text | No | Yes (for pages you saved) |
| Keep records on your device without an account | Local profile (or Chrome sync) | Local IndexedDB, no account required |
| Export readable archive as JSON | No | Yes |

### 3. Honest limits before you install

Shiye can only search text for pages saved after installation and after you save them (manually or with automatic capture enabled). It cannot retroactively extract text from tabs you closed before installing. Summaries are local excerpts and search uses keyword matching with basic typo tolerance, not cloud AI or semantic vectors. Exclude banking, email, or internal work sites in Settings.

Ready to find pages by the words you actually remember?

[Install Shiye from the Chrome Web Store](https://chromewebstore.google.com/detail/bmabganpnohciobojdkcgalmhnejcime).

### Related guides

[Full-text search for browser history](/en/guides/full-text-search-browser-history/) · [Find closed unread tabs](/en/guides/find-closed-unread-tabs/) · [OneTab alternative](/en/guides/onetab-alternative/) · [Session Buddy alternative](/en/guides/session-buddy-alternative/)
