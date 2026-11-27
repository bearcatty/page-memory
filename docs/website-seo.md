# Bilingual website search contract

Chinese uses `/`, English `/en/`; both are rendered HTML with readable primary content without JavaScript. Each fixed language route stays fixed, including when the browser or saved language differs. Language links persist choice; a recommendation never navigates automatically and never uses IP.

Indexable route pairs: product `/`, installation `/download/`, product help `/help/`, and public privacy disclosure `/privacy/`. The sitemap contains exactly these eight URLs. Each has one self canonical and reciprocal `zh-CN`, `en`, and English `x-default` alternates. Titles/descriptions describe actual tab-memory choices and local records. Current installation is ZIP/unpacked; no public store link is invented.

Library gateway `/app/`, sample `/demo/` (including workspace), empty feedback form `/feedback/`, and errors remain noindex. Their HTML is crawlable so robots can read noindex; robots.txt is not an access-control mechanism. Operations and API paths are excluded from crawling and no private source files are built. Existing deployment authentication remains separate. Old privacy.html aliases canonicalize to their language's `/privacy/` page and are excluded from the sitemap.

Homepage structured data is factual SoftwareApplication metadata, with correct language URL and a matching exact CSP hash. No reviews, rating, user count, AI claim, price, store availability, or rich-result eligibility is fabricated. Website metadata does not imply all-site text access or automatic translation of private records.

Verification: `npm run build:site`, `npm run check:site`, `node scripts/check-site-seo.mjs`; repeat build/static checks with `SHIYE_BUILD_PROFILE=public-unpacked-pb1`. `HEADLESS=1 node scripts/smoke-site-seo.mjs` checks local HTTP 200/301/404, no-JS reading, language recommendation/preference, CSP and 390px widths. This is not a live-host/Cloudflare/Search Console indexing or Core Web Vitals certification. Production redirects/status must be collected by the actual release owner after an authorized release. No DNS/account setup is needed for local preparation.

Official guidance consulted:
- https://developers.google.com/search/docs/specialty/international/localized-versions
- https://developers.google.com/search/docs/fundamentals/seo-starter-guide
