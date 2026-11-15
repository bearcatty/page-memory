# PB1 trusted proxy preparation (local only)

`Caddyfile.preparation` is a review template, not a replacement for the existing website/TLS/CSP/static configuration. Nothing installs or reloads it. Merge only after a separate production decision. Keep the current static `handle` in place of the review-only 404 fallback. Never proxy `/ops`, expose port8787, or enable debug header/body/IP logs for this service. The existing production site has access logging: merge `log_skip /api/v1/*` outside the method-specific handler so all API attempts (including rejected methods, unknown suffixes and queries) bypass access logs while normal website logging can continue. Merely omitting a new log directive is insufficient. See [Caddy log_skip](https://caddyserver.com/docs/caddyfile/directives/log_skip).

Contract: public TLS -> Cloudflare (optional) -> Caddy -> loopback intake. Caddy trusts **only the explicit Cloudflare CIDRs**, reads `CF-Connecting-IP` only from those TCP peers, otherwise uses the actual remote address. XFF/Forwarded never select the client. `trusted_proxies_strict` rejects the leftmost-spoofing model; no private/all-network trust. Before activation, confirm the deployed Caddy version supports these directives (>=2.8), refresh the [official IPv4](https://www.cloudflare.com/ips-v4/)/[IPv6](https://www.cloudflare.com/ips-v6/) ranges, and verify the actual Cloudflare path has no Worker/Snippet header rewriting or Remove visitor IP headers transform; Pseudo IPv4 must be Off or Add Header (never Overwrite). CF CIDRs authenticate an edge network, not this zone: same-zone Workers can rewrite x-real-ip/CF-Connecting-IP; cross-zone Workers use a shared address. See [Cloudflare headers](https://developers.cloudflare.com/fundamentals/reference/http-headers/). These are release gates, not assumed verified settings. The snapshot was checked 2026-11-15. Caddy semantics: [official options](https://caddyserver.com/docs/caddyfile/options#trusted-proxies).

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

The real proxy test changes only listener/upstream ports and toggles the isolated loopback peer from untrusted to trusted in two separate proxy runs (no host network changes). It verifies spoof stripping, two source buckets, Origin, OPTIONS and private-route denial against the actual intake. It enables a disposable site access log and proves API errors/queries/methods are excluded while a harmless non-API control is logged. It does not prove live Cloudflare settings or the installed production Caddy configuration. OP owns backup/delete/recovery modules; this increment does not modify those files.

If the trusted CF path omits or mangles its client header, Caddy may fall back to the edge address: that is a degraded shared-edge rate bucket, not guaranteed visitor attribution. Do not release on that evidence; verify valid single IPv4/IPv6 headers in the approved real path. This minimal contract adds no alternative IPv6/PseudoIPv4 recovery branch. The application still rejects malformed/duplicate internal single-IP headers.
