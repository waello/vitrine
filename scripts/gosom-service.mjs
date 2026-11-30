import { spawn } from "node:child_process";
import { promises as dns } from "node:dns";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import ipaddr from "ipaddr.js";
import {
  getPlaywrightStatus,
  readMapsMenuLinks,
  renderPageDom,
} from "./gosom-menu-links.mjs";

const LOCAL_OR_BLOCKED_HOST_RE =
  /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion|arpa|home\.arpa|localdomain|metadata\.google\.internal)$/i;

export function mapsLink(value) {
  if (typeof value !== "string" || value.length > 2048 || /\s/.test(value)) {
    return null;
  }
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.hash
    ) {
      return null;
    }
    const host = url.hostname.toLowerCase();
    const bare = host.replace(/^(?:www|maps|m|mobile)\./, "");
    if (/^google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/i.test(bare)) {
      if (
        host.startsWith("maps.") ||
        url.pathname === "/maps" ||
        /^\/maps\/(?:place|search|dir|embed)(?:\/|$)/.test(url.pathname) ||
        url.pathname === "/search"
      ) {
        return url;
      }
    }
    if (
      (host === "maps.app.goo.gl" || host === "share.google") &&
      /^\/[\w-]{3,120}\/?$/.test(url.pathname)
    ) {
      return url;
    }
    if (host === "goo.gl" && /^\/maps\/[\w-]{3,120}\/?$/.test(url.pathname)) {
      return url;
    }
    if (
      host === "g.page" &&
      /^\/(?:r\/)?[\w-]{3,120}(?:\/review)?\/?$/.test(url.pathname)
    ) {
      return url;
    }
    if (host === "g.co" && /^\/kgs\/[\w-]{3,120}\/?$/.test(url.pathname)) {
      return url;
    }
  } catch {
    // Reject invalid links.
  }
  return null;
}

function cidFromLink(link) {
  const hex = (link.searchParams.get("ftid") || link.pathname).match(
    /0x[\da-f]+(?::|%3a)(0x[\da-f]+)/i,
  )?.[1];
  return link.searchParams.get("cid") || (hex ? BigInt(hex).toString() : "");
}

function isPublicIp(ip) {
  const clean = ip.replace(/^\[|\]$/g, "").trim();
  if (!clean || !ipaddr.isValid(clean)) return false;
  try {
    return ipaddr.process(clean).range() === "unicast";
  } catch {
    return false;
  }
}

async function validatePublicRenderUrl(rawUrl, resolveDnsFn) {
  if (typeof rawUrl !== "string" || rawUrl.length > 2048 || !rawUrl.trim()) {
    return { ok: false, status: 400, reason: "A valid HTTPS URL is required." };
  }
  let url;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return { ok: false, status: 400, reason: "Malformed URL." };
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port
  ) {
    return {
      ok: false,
      status: 400,
      reason: "Only standard public HTTPS URLs are allowed.",
    };
  }
  const host = url.hostname
    .replace(/^\[|\]$/g, "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  if (!host || LOCAL_OR_BLOCKED_HOST_RE.test(host) || /^(?:0x[\da-f]+|\d+)$/i.test(host)) {
    return { ok: false, status: 403, reason: "Blocked private or internal host." };
  }
  if (ipaddr.isValid(host)) {
    return { ok: false, status: 403, reason: "Raw IP addresses are not allowed." };
  }

  let records;
  try {
    if (resolveDnsFn) {
      records = await resolveDnsFn(host);
    } else {
      const settled = await Promise.allSettled([
        dns.resolve4(host),
        dns.resolve6(host),
      ]);
      records = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    }
  } catch {
    return { ok: false, status: 403, reason: "DNS resolution failed." };
  }

  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, status: 403, reason: "Host did not resolve to any IP." };
  }
  if (!records.every((ip) => isPublicIp(ip))) {
    return { ok: false, status: 403, reason: "Host resolved to a non-public IP." };
  }

  return { ok: true, url };
}

function runGosom(binary, input, cid, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const child = spawn(
      binary,
      [
        "-input",
        input,
        "-results",
        "stdout",
        "-json",
        "-depth",
        "1",
        "-c",
        "1",
        "-exit-on-inactivity",
        "75s",
      ],
      {
        detached: true,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    let match = null;
    let size = 0;
    let tooLarge = false;
    const stop = () => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // Process already exited
      }
    };
    signal.addEventListener("abort", stop, { once: true });
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size > 2_000_000) {
        tooLarge = true;
        stop();
      }
    });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on("line", (line) => {
      if (tooLarge || match || !line.startsWith("{")) return;
      try {
        const entry = JSON.parse(line);
        if (!entry?.title || !entry.cid || (cid && entry.cid !== cid)) return;
        match = entry;
        stop();
      } catch {
        // Skip non-result output
      }
    });
    child.once("error", reject);
    child.once("close", (code) => {
      signal.removeEventListener("abort", stop);
      lines.close();
      if (signal.aborted) reject(signal.reason);
      else if (match && !tooLarge) resolve(match);
      else if (code === 0) resolve(null);
      else reject(new Error("Gosom did not finish the lookup."));
    });
  });
}

function mapsPhoto(value) {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      /(?:^|\.)(?:googleusercontent\.com|ggpht\.com)$/.test(url.hostname)
    );
  } catch {
    return false;
  }
}

function send(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(value));
}

async function readJsonBody(request, maxBytes = 4096) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      const err = new Error("Payload is too large.");
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function readStorefront(request, response) {
  const endpoint = new URL(request.url, "http://localhost");
  const path = endpoint.searchParams.get("path");
  if (!path || !/^\/(?:robots\.txt|store\/[a-z0-9-]{1,180}\/?|)$/.test(path)) {
    return send(response, 400, {});
  }
  try {
    const upstream = await fetch(new URL(path, "https://order.online"), {
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
      headers: {
        "User-Agent": "VitrineImport/1.0",
        Accept: "text/html,text/plain",
      },
    });
    const type = upstream.headers.get("content-type") || "";
    const location = upstream.headers.get("location");
    if (location && upstream.status >= 300 && upstream.status < 400) {
      await upstream.body?.cancel();
      response.writeHead(upstream.status, {
        Location: new URL(location, "https://order.online").href,
      });
      return response.end();
    }
    if (!upstream.ok || !upstream.body || !/^text\/(plain|html)\b/i.test(type)) {
      await upstream.body?.cancel();
      return send(response, upstream.ok ? 502 : upstream.status, {});
    }
    const limit = path === "/robots.txt" ? 128_000 : 1_600_000;
    const chunks = [];
    let size = 0;
    for await (const chunk of upstream.body) {
      size += chunk.length;
      if (size > limit) return send(response, 413, {});
      chunks.push(chunk);
    }
    response.writeHead(200, {
      "Content-Type": type,
      "Cache-Control": "no-store",
    });
    return response.end(Buffer.concat(chunks, size));
  } catch {
    if (!response.destroyed) return send(response, 502, {});
  }
}

export function createSidecarServer(options = {}) {
  const gosomBinary = options.gosomBinary ?? process.env.VITRINE_GOSOM_BIN ?? "";
  const capacity = Math.min(
    8,
    Math.max(
      1,
      Number(options.capacity ?? process.env.VITRINE_MAPS_CONCURRENCY) || 2,
    ),
  );
  const readMapsFn = options.readMapsMenuLinks ?? readMapsMenuLinks;
  const renderPageFn = options.renderPageDom ?? renderPageDom;
  const resolveDnsFn = options.resolveDns;
  const statusFn = options.getPlaywrightStatus ?? getPlaywrightStatus;
  const running = new Map();

  async function readPlace(link, signal) {
    const playwrightPromise = readMapsFn(link, signal).catch(() => ({
      orders: [],
    }));

    let gosomMatch = null;
    if (gosomBinary) {
      const folder = await mkdtemp(join(tmpdir(), "vitrine-maps-"));
      try {
        const input = join(folder, "input.txt");
        await writeFile(input, link.href + "\n", { mode: 0o600 });
        gosomMatch = await runGosom(
          gosomBinary,
          input,
          cidFromLink(link),
          signal,
        ).catch(() => null);
      } finally {
        await rm(folder, { recursive: true, force: true }).catch(() => {});
      }
    }

    const pwResult = await playwrightPromise;
    const name = pwResult?.name || gosomMatch?.title || "";
    const hasUsefulData = Boolean(
      name ||
        pwResult?.menu ||
        (pwResult?.orders && pwResult.orders.length) ||
        (pwResult?.gallery && pwResult.gallery.length) ||
        (pwResult?.menuItems && pwResult.menuItems.length),
    );
    if (!hasUsefulData) return null;

    const reviewsRaw = gosomMatch?.user_reviews ?? [];
    const allPhotos = [
      ...(pwResult?.gallery ?? []),
      ...(pwResult?.photoUrls ?? []),
      gosomMatch?.thumbnail,
      ...(gosomMatch?.images ?? []).map((entry) => entry.image),
      ...reviewsRaw.flatMap((review) => review.Images ?? []),
    ].filter(mapsPhoto);

    const uniquePhotos = [...new Set(allPhotos)];
    const orderUrls = [
      ...new Set([
        ...(pwResult?.orders ?? []),
        ...(gosomMatch?.order_online ?? []).map((entry) => entry.link),
      ].filter(Boolean)),
    ].slice(0, 5);

    const reviews = reviewsRaw
      .flatMap((review) => {
        const value =
          review.text_original || review.Description || review.text_translated;
        if (typeof value !== "string" || !value.trim()) return [];
        const words = value.trim().split(/\s+/);
        return [words.slice(0, 8).join(" ") + (words.length > 8 ? "…" : "")];
      })
      .slice(0, 3);

    return {
      name,
      address: pwResult?.address || gosomMatch?.address || "",
      phone: pwResult?.phone || gosomMatch?.phone || "",
      website: pwResult?.website || gosomMatch?.web_site || "",
      source: pwResult?.source || gosomMatch?.link || link.href,
      rating: pwResult?.rating ?? gosomMatch?.review_rating ?? null,
      reviewCount: pwResult?.reviewCount ?? gosomMatch?.review_count ?? null,
      menuUrl: pwResult?.menu || gosomMatch?.menu?.link || undefined,
      orderUrls,
      galleryUrls: uniquePhotos,
      photoUrls: uniquePhotos.slice(0, 5),
      reviews,
      ...(pwResult?.menuItems?.length ? { menuItems: pwResult.menuItems } : {}),
      ...(pwResult?.socialLinks && Object.keys(pwResult.socialLinks).length
        ? { socialLinks: pwResult.socialLinks }
        : {}),
      ...(pwResult?.categories?.length ? { categories: pwResult.categories } : {}),
      ...(typeof pwResult?.latitude === "number"
        ? { latitude: pwResult.latitude }
        : {}),
      ...(typeof pwResult?.longitude === "number"
        ? { longitude: pwResult.longitude }
        : {}),
    };
  }

  return createServer(async (request, response) => {
    const pathname = (request.url || "").split("?")[0];

    // GET /health
    if (request.method === "GET" && pathname === "/health") {
      const status = await statusFn().catch(() => ({
        playwrightAvailable: false,
        chromiumPath: null,
        browserAvailable: false,
      }));
      return send(response, 200, {
        ok: true,
        status: "ok",
        mode: gosomBinary ? "playwright+gosom" : "playwright-primary",
        browserAvailable: status.browserAvailable,
        playwrightAvailable: status.playwrightAvailable,
        chromiumPath: status.chromiumPath,
        gosomAvailable: Boolean(gosomBinary),
        activeRequests: running.size,
        capacity,
      });
    }

    // GET /storefront?path=...
    if (request.method === "GET" && request.url?.startsWith("/storefront?")) {
      return readStorefront(request, response);
    }

    // POST /render-page
    if (request.method === "POST" && pathname === "/render-page") {
      try {
        const body = await readJsonBody(request, 4096);
        const check = await validatePublicRenderUrl(body?.url, resolveDnsFn);
        if (!check.ok) {
          return send(response, check.status, { error: check.reason });
        }
        if (running.size >= capacity) {
          response.setHeader("Retry-After", "3");
          return send(response, 429, { error: "Maps reader is busy." });
        }
        const renderKey = `render:${Date.now()}:${Math.random().toString(36).slice(2)}`;
        const renderTask = Promise.resolve()
          .then(() =>
            renderPageFn(
              check.url,
              {
                waitForSelector: body?.waitForSelector,
                timeoutMs: body?.timeoutMs,
                resolveDns: resolveDnsFn,
              },
              AbortSignal.timeout(25_000),
            ),
          )
          .finally(() => running.delete(renderKey));
        running.set(renderKey, renderTask);
        const rendered = await renderTask;
        if (!rendered) {
          return send(response, 503, {
            error: "Playwright runtime unavailable.",
          });
        }
        return send(response, 200, rendered);
      } catch (error) {
        if (!response.destroyed) {
          const status =
            error?.status === 413
              ? 413
              : error instanceof SyntaxError
                ? 400
                : 502;
          return send(response, status, {
            error:
              error instanceof Error
                ? error.message
                : "Could not render target page.",
          });
        }
      }
      return;
    }

    // POST /lookup
    if (request.method === "POST" && pathname === "/lookup") {
      try {
        const body = await readJsonBody(request, 4096);
        const url = mapsLink(body?.url);
        if (!url) {
          return send(response, 400, {
            error: "A Google Maps listing link is required.",
          });
        }
        const key = cidFromLink(url) || url.href;
        let task = running.get(key);
        if (!task) {
          if (running.size >= capacity) {
            response.setHeader("Retry-After", "3");
            return send(response, 429, { error: "Maps reader is busy." });
          }
          task = readPlace(url, AbortSignal.timeout(42_000)).finally(() =>
            running.delete(key),
          );
          running.set(key, task);
        }
        const listing = await task;
        return send(response, 200, { listing });
      } catch (error) {
        if (!response.destroyed) {
          const status =
            error?.status === 413
              ? 413
              : error instanceof SyntaxError
                ? 400
                : 502;
          send(response, status, {
            error: "The Maps reader could not complete this lookup.",
          });
        }
      }
      return;
    }

    return send(response, 404, {});
  });
}

const isCliEntry =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isCliEntry) {
  const port = Number(process.env.VITRINE_GOSOM_PORT ?? 8788);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("Configure a valid VITRINE_GOSOM_PORT (0-65535).");
  }
  const server = createSidecarServer();
  server.listen(port, "127.0.0.1", () => {
    const addr = server.address();
    const listeningPort =
      typeof addr === "object" && addr ? addr.port : port;
    process.stdout.write(
      `Vitrine Maps sidecar listening on 127.0.0.1:${listeningPort}\n`,
    );
  });
}
