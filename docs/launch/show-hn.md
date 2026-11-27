# Hacker News (`Show HN`) Draft

> Best timing: Right after 0.4.3 is published on Chrome Web Store (US morning / 9–11 AM ET ≈ 21:00–23:00 Beijing Time, Tuesday–Thursday).

## Title
`Show HN: Shiye – Local-first Chrome extension to find closed tabs and search page text`

## URL
`https://shiye.app/en/` (or `https://github.com/bearcatty/page-memory` if you prefer HN readers to inspect source code immediately — GitHub URLs often perform very well on Show HN!)

## First Comment (Maker Note — post immediately after submitting)

Hi HN! I built Shiye (拾页) because Chrome's built-in history only searches page titles and URLs — never the text you actually read — and I didn't want to hand my browsing history over to a cloud account or AI service just to find a paragraph I read last Tuesday.

What it does:
- **Opt-in Tab Memory**: keeps local metadata (URL, title, open times, pending/done state) for ordinary tabs without sweeping or closing your open workspace. Close tabs on your own terms and find them later by site or date.
- **Optional full-text archiving**: by default, clicking the toolbar icon saves only the active tab (zero broad host permissions on install). If you opt in via `optional_host_permissions`, foreground pages are extracted locally with Mozilla Readability and stored in IndexedDB.
- **Local Web Worker search**: searches titles, URLs, and saved body text with highlighted snippets and basic typo tolerance. Everything stays in your browser; export/import as plain JSON anytime.

Technical choices & constraints I tried to stay honest about:
- Zero frontend frameworks, zero accounts, zero default telemetry (the only runtime dependency is `@mozilla/readability`).
- Strict MV3 CSP (`script-src 'self'`), serialized IndexedDB writes with URL tombstones so deleted pages aren't silently re-captured on revisit.
- No cloud sync, no LLM summaries, no vector search yet — summaries are purely extractive from the stored body.

Chrome Web Store: https://chromewebstore.google.com/detail/bmabganpnohciobojdkcgalmhnejcime
Source: https://github.com/bearcatty/page-memory

I'd love brutally honest feedback from heavy tab users: where does the first-run flow feel clunky, and what's the #1 thing missing before you'd actually keep it installed for a week?
