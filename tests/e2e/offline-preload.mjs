/**
 * Offline preload script for opaque-box CLI subprocess tests:
 *   VITRINE_FIXTURE_SERVER=http://127.0.0.1:<port> \
 *     node --import ./tests/e2e/offline-preload.mjs scripts/tunisia-ingest.mjs ...
 *
 * Patches `globalThis.fetch` and `node:dns` strictly when `process.env.VITRINE_FIXTURE_SERVER`
 * is set so production CLI binaries run 100% offline against realistic `https://` URLs.
 * ZERO imports from `lib/`, `app/`, or `db/`.
 */

import dns from "node:dns";

const fixtureServerBase = process.env.VITRINE_FIXTURE_SERVER;

if (fixtureServerBase) {
  const fixtureOrigin = new URL(fixtureServerBase);
  const nativeFetch = globalThis.fetch.bind(globalThis);

  globalThis.fetch = async function offlineFixtureFetch(input, init = {}) {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let currentUrl = new URL(rawUrl);
    if (currentUrl.protocol !== "http:" && currentUrl.protocol !== "https:") {
      throw new TypeError(`Unsupported fetch protocol: ${currentUrl.protocol}`);
    }

    const redirectMode = init.redirect || (input instanceof Request ? input.redirect : "follow") || "follow";
    const method = (init.method || (input instanceof Request ? input.method : "GET") || "GET").toUpperCase();
    const baseHeaders = new Headers(input instanceof Request ? input.headers : undefined);
    if (init.headers) {
      new Headers(init.headers).forEach((v, k) => baseHeaders.set(k, v));
    }

    let requestBody = init.body;
    if (requestBody === undefined && method !== "GET" && method !== "HEAD" && input instanceof Request && input.body !== null) {
      requestBody = await input.clone().arrayBuffer();
    }
    const requestSignal = init.signal ?? (input instanceof Request ? input.signal : undefined);

    let hops = 0;
    const maxHops = 10;

    while (true) {
      const isDirectLocal =
        currentUrl.hostname === "127.0.0.1" &&
        currentUrl.port === fixtureOrigin.port &&
        (currentUrl.pathname.startsWith("/__") || currentUrl.pathname.startsWith("/__host/"));

      const targetLocalUrl = isDirectLocal
        ? currentUrl.href
        : `${fixtureOrigin.origin}${currentUrl.pathname}${currentUrl.search}`;

      const reqHeaders = new Headers(baseHeaders);
      if (!isDirectLocal) {
        reqHeaders.set("x-original-host", currentUrl.host);
        reqHeaders.set("x-original-proto", currentUrl.protocol.replace(":", ""));
        reqHeaders.set("x-original-url", currentUrl.href);
      }

      const res = await nativeFetch(targetLocalUrl, {
        method,
        headers: reqHeaders,
        body: method !== "GET" && method !== "HEAD" ? requestBody : undefined,
        signal: requestSignal,
        redirect: "manual",
      });

      const isRedirect = res.status >= 300 && res.status < 400 && res.headers.has("location");
      if (!isRedirect || redirectMode === "manual") {
        Object.defineProperty(res, "url", {
          value: currentUrl.href,
          configurable: true,
        });
        return res;
      }
      if (redirectMode === "error") {
        throw new TypeError("redirect mode is error");
      }
      if (hops >= maxHops) {
        throw new TypeError(`Maximum redirect hops (${maxHops}) exceeded`);
      }
      const nextUrl = new URL(res.headers.get("location"), currentUrl);
      if (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:") {
        throw new TypeError(`Blocked redirect to non-HTTP(S) protocol: ${nextUrl.protocol}`);
      }
      currentUrl = nextUrl;
      hops += 1;
    }
  };

  function resolveMockIps(hostname) {
    const h = String(hostname || "").toLowerCase();
    if (h === "127.0.0.1" || h === "localhost") return ["127.0.0.1"];
    if (h === "ssrf-loopback.tn" || h === "rebind.tn") return ["127.0.0.1"];
    if (h === "ssrf-private.tn") return ["10.0.0.1"];
    if (h === "ssrf-metadata.tn") return ["169.254.169.254"];
    if (h === "ssrf-mixed.tn") return ["197.14.10.20", "10.0.0.5"];
    return ["197.14.10.20"];
  }

  dns.promises.resolve4 = async (hostname) => resolveMockIps(hostname);
  dns.promises.resolve6 = async (hostname) => {
    const h = String(hostname || "").toLowerCase();
    if (h === "ssrf-ipv6-loopback.tn") return ["::1"];
    return [];
  };
  dns.promises.lookup = async (hostname, options) => {
    const ips = resolveMockIps(hostname);
    if (options && typeof options === "object" && options.all) {
      return ips.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
    }
    return { address: ips[0], family: ips[0].includes(":") ? 6 : 4 };
  };
}
