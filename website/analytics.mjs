export function analyticsSettings(config, tokenOverride) {
  const token = String(tokenOverride ?? config.cloudflareWebAnalyticsToken ?? "").trim();
  if (token && !/^[a-f0-9]{32}$/i.test(token)) throw new Error("Cloudflare Web Analytics token 必须是控制台提供的32位站点标识，不是账户 API Token");
  const hostname = new URL(config.domain).hostname;
  return {enabled: Boolean(token), token, hostname};
}
export function analyticsAllowedRoute(route) {
  return ["", "download", "help", "privacy"].includes(route);
}
