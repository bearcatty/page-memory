# PB1 trusted proxy preparation (local only)

`Caddyfile.preparation` is a review template, not a replacement for the existing website/TLS/CSP/static configuration. Nothing installs or reloads it. Merge only after a separate production decision. Keep the current static `handle` in place of the review-only 404 fallback. Never proxy `/ops`, expose port8787, or enable access/debug header/body/IP logs for this service.

Contract: public TLS -> Cloudflare (optional) -> Caddy -> loopback intake. Caddy trusts **only the explicit Cloudflare CIDRs**, reads `CF-Connecting-IP` only from those TCP peers, otherwise uses the actual remote address. XFF/Forwarded never select the client. `trusted_proxies_strict` rejects the leftmost-spoofing model; no private/all-network trust. Before activation, confirm the deployed Caddy version supports these directives (>=2.8), refresh the [official IPv4](https://www.cloudflare.com/ips-v4/)/[IPv6](https://www.cloudflare.com/ips-v6/) ranges, and verify the actual Cloudflare path has no client-header-rewriting Worker and Pseudo IPv4 overwrite is off. The snapshot was checked 2026-11-15. Caddy semantics: [official options](https://caddyserver.com/docs/caddyfile/options#trusted-proxies).

Caddy removes inbound internal headers **before** adding its own, removes public forwarding headers upstream, sets the upstream Host, and supplies exactly one `X-Shiye-Client-IP` plus `X-Shiye-Proxy-Token`. The private token is at least32 ASCII alphanumeric characters, separately generated for deployment; supply the same value through the protected Caddy environment and an application file with mode0600 outside the webroot. Do not put real tokens in this repository, CLI arguments, public dist or evidence. Protect Caddy's private autosaved configuration if used; do not print adapted production JSON containing the token.

Application invocation to review (no production values generated here):

```
python3 -m beta_service.server --data-dir /PRIVATE/PB1 \
  --proxy-token-file /PRIVATE/proxy-token \
  --origin https://shiye.app \
  --origin chrome-extension://igbdegcjkdibhkplmeejdjjelibcinal
```

With the flag set, missing/wrong/duplicated credentials, nonloopback transport or malformed/chain IP fails403; there is no shared-loopback fallback. Without it, direct-local mode remains usable and ignores XFF/CF; internal proxy headers are rejected. Ops stays SSH/loopback only and continues its own authentication/CSRF rules. Rate buckets use a fresh process-private random HMAC key and canonical binary IP in RAM, never raw IP in the rate map or SQLite. Feedback5/min per attributed source, others30/min, global120/min and16 concurrent requests remain unchanged. NAT/sharedIP visitors still share a bucket; this is abuse control, not a user count/authentication mechanism. CORS is also not authentication.

Local evidence commands:

```
python3 -m unittest discover -s beta_service/tests -p 'test_*.py' -v
python3 scripts/test-proxy-chain.py --caddy /PATH/TO/ISOLATED/CADDY
```

The real proxy test changes only listener/upstream ports and toggles the isolated loopback peer from untrusted to trusted in two separate proxy runs (no host network changes). It verifies spoof stripping, two source buckets, Origin, OPTIONS and private-route denial against the actual intake. It does not prove live Cloudflare settings or the installed production Caddy configuration. OP owns backup/delete/recovery modules; this increment does not modify those files.
