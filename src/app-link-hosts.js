// The addresses whose https links open straight in the app (flowplan#972):
// Universal Links on iOS (the associated domain applinks:<host>) and
// verified App Links on Android (an intent filter with autoVerify). Each
// host must confirm the app itself – Flowplan serves
// /.well-known/apple-app-site-association and /.well-known/assetlinks.json
// when its APP_LINKS_* variables are set. The official build claims the
// hosted app.flowplan.org; FLOWPLAN_APP_LINK_HOSTS names others
// (comma-separated), "off" none. Personal test builds claim none unless
// named: their signing has no Associated Domains. Plain JavaScript:
// app.config.ts loads it while generating the native projects.
const DEFAULT_HOSTS = ["app.flowplan.org"];
const HOST = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * @param {string | undefined} value FLOWPLAN_APP_LINK_HOSTS
 * @param {boolean} [personal] a personal test build
 * @returns {string[]}
 */
function appLinkHosts(value, personal = false) {
  if (value === undefined || value.trim() === "") return personal ? [] : [...DEFAULT_HOSTS];
  if (value.trim().toLowerCase() === "off") return [];
  const hosts = value.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  for (const host of hosts) if (!HOST.test(host)) throw new Error(`FLOWPLAN_APP_LINK_HOSTS: ${host} is not a host name`);
  return [...new Set(hosts)];
}

// The workspace only ("/" with #page=…, ?query): every page, record and
// thread lives there, also in the links of calendar feeds and
// notifications. Sign-in, forms, shares, meeting guest links and the API
// stay in the browser (the instance's apple-app-site-association names the
// same, lib/app-site-links.ts in Flowplan).
const APP_LINK_PATHS = ["/"];

module.exports = { appLinkHosts, APP_LINK_PATHS, DEFAULT_HOSTS };
