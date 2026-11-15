# Public ZIP PB1 build identity

Source defaults remain API-disabled. Only the explicit build profile enables the production configuration for later review:

```
SHIYE_BUILD_PROFILE=public-unpacked-pb1 npm run build:site
SHIYE_BUILD_PROFILE=public-unpacked-pb1 npm run check:site
SHIYE_BUILD_PROFILE=public-unpacked-pb1 node scripts/bundle-site.mjs
HEADLESS=1 node scripts/smoke-public-origin.mjs
```

This emits `dist-pb1/`, `page-memory-0.4.0-public-unpacked-pb1.zip` plus JSON descriptor, and `shiye-deploy-public-unpacked-pb1.tar`. Website API is exactly `/api/v1`; extension API is the pure origin `https://shiye.app`. No default host grant, no content_scripts, and no statistics consent is added. Existing explicit actions still request only `https://shiye.app/*`; full-body grants remain separate. The descriptor names profile/source commit/dirty status/version/API settings/ZIP checksum. `check:site` inspects actual ZIP manifest/config and the downloaded file's checksum. The default job/deploy still uses only default artifacts; CI prepares enabled artifacts under a separate nondeploy job.

`config/public-unpacked.json` contains a dedicated **public** SPKI key for this unpacked distribution. The private counterpart was never saved and is not used for signing/authentication. Chrome derives stable ID `igbdegcjkdibhkplmeejdjjelibcinal`; allow exactly `chrome-extension://igbdegcjkdibhkplmeejdjjelibcinal` at the service, alongside the website origin. No wildcard. The key is not a credential and anyone can copy it: rate/payload validation remains necessary. [Chrome's official manifest key documentation](https://developer.chrome.com/docs/extensions/reference/manifest/key) explains the development-ID/Origin use case.

The **source/store manifest remains unchanged**. Existing store identity is not verified (account/payment pending); never upload this dedicated-unpacked package as an existing store update. The builder fails if a different key later appears in the source manifest. A future store package must use the existing store project's public key/ID and undergo its own exact-Origin review; it must not overwrite this public ZIP identity.

Moving this new ZIP to another path/profile preserves the ID. Data remains profile-local; stable ID is not sync. Moving from the old path-derived unpacked ID is an identity change: export JSON from the existing extension first, retain it and the old installation until importing/confirming in the new one; settings/permissions require fresh choices. Do not promise automatic migration or remove the old extension before verifying data.

The headless test unzips the real enabled ZIP twice under different paths/profiles, verifies actual CORS OPTIONS/POST headers and default zero requests, seeds only the precise optional-host grant in a temporary manifest, restores the original and tests grant/revoke and actual granted POST Origin. TLS/hostname resolve to an isolated loopback fixture; no request reaches shiye.app. Native permission/toolbar gestures, existing-store identity and production service/Cloudflare remain unverified.

Download/help guidance is profile-specific: public ZIP migration first exports from the old installation, loads the new ZIP from a separate directory while retaining the old extension, imports/verifies, and only then disables the old installation. In-place replacement/reload is presented only when the existing extension ID matches this fixed public identity. The default profile retains its original path-preserving update flow.
