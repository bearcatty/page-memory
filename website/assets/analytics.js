(() => {
  const source = document.currentScript;
  const token = source?.dataset.token;
  const hostname = source?.dataset.hostname;
  // Never measure localhost, staging, demo workspaces or extension pages.
  if (!token || location.protocol !== "https:" || location.hostname !== hostname) return;
  if (location.pathname.startsWith("/demo/") || location.pathname.startsWith("/app/")) return;
  const beacon = document.createElement("script");
  beacon.src = "https://static.cloudflareinsights.com/beacon.min.js";
  beacon.type = "module";
  beacon.defer = true;
  beacon.dataset.cfBeacon = JSON.stringify({token});
  document.head.append(beacon);
})();
