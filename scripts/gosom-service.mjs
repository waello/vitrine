import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { promises as dns } from "node:dns";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import ipaddr from "ipaddr.js";
import {
  getPlaywrightStatus,
  readMapsMenuLinks,
  renderPageDom,
} from "./gosom-menu-links.mjs";
import { fastLookupMapsPlace, ProxyPool } from "./vitrine-fast-pb.mjs";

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

function isAuthorized(request, authToken) {
  if (!authToken) return true;
  const header = request.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return false;
  const provided = Buffer.from(header.slice("Bearer ".length).trim(), "utf8");
  const expected = Buffer.from(authToken, "utf8");
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

const MAX_OCR_IMAGE_BYTES = 10_000_000;

async function defaultSidecarOcr(input, signal) {
  let imageBuffer = null;
  if (typeof input.base64 === "string" && input.base64.trim()) {
    const cleanB64 = input.base64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "").replace(/\s+/g, "");
    imageBuffer = Buffer.from(cleanB64, "base64");
    if (imageBuffer.byteLength === 0 || imageBuffer.byteLength > MAX_OCR_IMAGE_BYTES) {
      throw Object.assign(new Error("OCR image exceeds 10 MB cap or is empty."), { status: 400 });
    }
  } else if (typeof input.url === "string" && input.url.trim()) {
    const res = await fetch(input.url, {
      redirect: "error",
      signal,
      headers: {
        "User-Agent": "VitrineImport/1.0",
        Accept: "image/*",
      },
    });
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => {});
      throw Object.assign(new Error(`Could not download image (HTTP ${res.status}).`), { status: 502 });
    }
    const contentType = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!contentType.startsWith("image/")) {
      await res.body?.cancel().catch(() => {});
      throw Object.assign(new Error("Target URL did not return an image."), { status: 400 });
    }
    const chunks = [];
    let total = 0;
    for await (const chunk of res.body) {
      total += chunk.length;
      if (total > MAX_OCR_IMAGE_BYTES) {
        throw Object.assign(new Error("OCR image exceeds 10 MB limit."), { status: 413 });
      }
      chunks.push(chunk);
    }
    imageBuffer = Buffer.concat(chunks, total);
  } else {
    throw Object.assign(new Error("Provide url or base64 image for OCR."), { status: 400 });
  }

  const { createWorker } = await import("tesseract.js");
  const ocrDir = resolve(process.cwd(), "public/ocr");
  const langPath = existsSync(ocrDir) ? ocrDir : undefined;
  const requested = Array.isArray(input.langs) && input.langs.length > 0
    ? input.langs.filter((l) => typeof l === "string" && /^[a-z]{3}$/i.test(l)).slice(0, 3)
    : ["eng", "fra", "ara"];
  const langs = langPath
    ? requested.filter(
        (l) =>
          existsSync(resolve(langPath, `${l}.traineddata.gz`)) ||
          existsSync(resolve(langPath, `${l}.traineddata`)),
      )
    : requested;
  const effectiveLangs = langs.length > 0 ? langs : ["eng", "fra"];

  const worker = await createWorker(
    effectiveLangs,
    1,
    langPath ? { langPath, logger: () => {} } : { logger: () => {} },
  );
  try {
    const out = await worker.recognize(imageBuffer);
    const text = typeof out?.data?.text === "string" ? out.data.text : "";
    const confidence =
      typeof out?.data?.confidence === "number" && Number.isFinite(out.data.confidence)
        ? Math.max(0, Math.min(1, Math.round(out.data.confidence) / 100))
        : 0;
    return { ok: true, text, confidence, langs: effectiveLangs };
  } finally {
    await worker.terminate().catch(() => {});
  }
}

export function createSidecarServer(options = {}) {
  const gosomBinary = options.gosomBinary ?? process.env.VITRINE_GOSOM_BIN ?? "";
  const authToken = (options.authToken ?? process.env.VITRINE_SIDECAR_TOKEN ?? "").trim();
  const capacity = Math.min(
    16,
    Math.max(
      1,
      Number(options.capacity ?? process.env.VITRINE_MAPS_CONCURRENCY) || 4,
    ),
  );
  const readMapsFn = options.readMapsMenuLinks ?? readMapsMenuLinks;
  const renderPageFn = options.renderPageDom ?? renderPageDom;
  const runOcrFn = options.runOcr ?? defaultSidecarOcr;
  const resolveDnsFn = options.resolveDns;
  const statusFn = options.getPlaywrightStatus ?? getPlaywrightStatus;
  const enableFastPb = options.enableFastPb ?? !options.readMapsMenuLinks;
  const fastPbFn = options.fastLookupMapsPlace ?? fastLookupMapsPlace;
  const proxyPool = new ProxyPool(options.proxyUrls ?? process.env.VITRINE_PROXY_URLS ?? "");
  const cacheTtlMs = Number(options.cacheTtlMs ?? 30 * 60_000);
  const maxCacheSize = Number(options.maxCacheSize ?? 500);
  const lookupCache = new Map();
  const running = new Map();

  function readCachedListing(key) {
    const hit = lookupCache.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= Date.now()) {
      lookupCache.delete(key);
      return null;
    }
    lookupCache.delete(key);
    lookupCache.set(key, hit);
    return hit.listing;
  }

  function writeCachedListing(key, listing) {
    if (!listing || maxCacheSize <= 0) return;
    if (lookupCache.has(key)) lookupCache.delete(key);
    lookupCache.set(key, { listing, expiresAt: Date.now() + cacheTtlMs });
    while (lookupCache.size > maxCacheSize) {
      const oldest = lookupCache.keys().next().value;
      if (oldest !== undefined) lookupCache.delete(oldest);
      else break;
    }
  }

  async function readPlace(link, signal) {
    // 1. Fast Direct HTTP PB Engine (~350ms, zero browser overhead, supports proxy pool)
    const fastPromise = enableFastPb
      ? fastPbFn(link, signal, { proxyPool }).catch(() => null)
      : Promise.resolve(null);

    // 2. Determine whether Playwright browser is available or explicitly injected
    let shouldRunPlaywright = Boolean(options.readMapsMenuLinks);
    if (!shouldRunPlaywright) {
      const st = await statusFn().catch(() => ({ browserAvailable: false, playwrightAvailable: false }));
      shouldRunPlaywright = Boolean(st.playwrightAvailable && st.browserAvailable);
    }

    const fastResult = await fastPromise;

    // Fast path: if Fast HTTP PB succeeded and Playwright/Gosom aren't available, return immediately in ~350ms!
    if (fastResult && !shouldRunPlaywright && !gosomBinary) {
      return fastResult;
    }

    const playwrightPromise = shouldRunPlaywright
      ? readMapsFn(link, signal).catch(() => ({ orders: [] }))
      : Promise.resolve({ orders: [] });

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
    const name = fastResult?.name || pwResult?.name || gosomMatch?.title || "";
    const hasUsefulData = Boolean(
      name ||
        fastResult ||
        pwResult?.menu ||
        (pwResult?.orders && pwResult.orders.length) ||
        (pwResult?.gallery && pwResult.gallery.length) ||
        (pwResult?.menuItems && pwResult.menuItems.length),
    );
    if (!hasUsefulData) return null;

    const reviewsRaw = gosomMatch?.user_reviews ?? [];
    const allPhotos = [
      ...(fastResult?.galleryUrls ?? []),
      ...(fastResult?.photoUrls ?? []),
      ...(pwResult?.gallery ?? []),
      ...(pwResult?.photoUrls ?? []),
      gosomMatch?.thumbnail,
      ...(gosomMatch?.images ?? []).map((entry) => entry.image),
      ...reviewsRaw.flatMap((review) => review.Images ?? []),
    ].filter(mapsPhoto);

    const uniquePhotos = [...new Set(allPhotos)];
    const orderUrls = [
      ...new Set(
        [
          ...(fastResult?.orderUrls ?? []),
          ...(pwResult?.orders ?? []),
          ...(gosomMatch?.order_online ?? []).map((entry) => entry.link),
        ].filter(Boolean),
      ),
    ].slice(0, 5);

    const gosomReviews = reviewsRaw
      .flatMap((review) => {
        const value =
          review.text_original || review.Description || review.text_translated;
        if (typeof value !== "string" || !value.trim()) return [];
        const words = value.trim().split(/\s+/);
        return [words.slice(0, 8).join(" ") + (words.length > 8 ? "…" : "")];
      })
      .slice(0, 3);
    const reviews = [
      ...new Set([...(fastResult?.reviews ?? []), ...gosomReviews]),
    ].slice(0, 3);

    const mergedSocialLinks = {
      ...(pwResult?.socialLinks ?? {}),
      ...(fastResult?.socialLinks ?? {}),
    };
    const mergedCategories = [
      ...new Set([
        ...(fastResult?.categories ?? []),
        ...(pwResult?.categories ?? []),
      ]),
    ];

    return {
      name,
      address: fastResult?.address || pwResult?.address || gosomMatch?.address || "",
      phone: fastResult?.phone || pwResult?.phone || gosomMatch?.phone || "",
      website: fastResult?.website || pwResult?.website || gosomMatch?.web_site || "",
      source: fastResult?.source || pwResult?.source || gosomMatch?.link || link.href,
      rating: fastResult?.rating ?? pwResult?.rating ?? gosomMatch?.review_rating ?? null,
      reviewCount:
        fastResult?.reviewCount ?? pwResult?.reviewCount ?? gosomMatch?.review_count ?? null,
      menuUrl: pwResult?.menu || fastResult?.menuUrl || gosomMatch?.menu?.link || undefined,
      orderUrls,
      galleryUrls: uniquePhotos,
      photoUrls: uniquePhotos.slice(0, 5),
      reviews,
      ...(fastResult?.placeId ? { placeId: fastResult.placeId } : {}),
      ...(fastResult?.cid ? { cid: fastResult.cid } : {}),
      ...(fastResult?.featureId ? { featureId: fastResult.featureId } : {}),
      ...(fastResult?.description ? { description: fastResult.description } : {}),
      ...(fastResult?.priceLevel ? { priceLevel: fastResult.priceLevel } : {}),
      ...(fastResult?.hours?.length ? { hours: fastResult.hours } : {}),
      ...(pwResult?.menuItems?.length ? { menuItems: pwResult.menuItems } : {}),
      ...(Object.keys(mergedSocialLinks).length ? { socialLinks: mergedSocialLinks } : {}),
      ...(mergedCategories.length ? { categories: mergedCategories } : {}),
      ...(typeof (fastResult?.latitude ?? pwResult?.latitude) === "number"
        ? { latitude: fastResult?.latitude ?? pwResult?.latitude }
        : {}),
      ...(typeof (fastResult?.longitude ?? pwResult?.longitude) === "number"
        ? { longitude: fastResult?.longitude ?? pwResult?.longitude }
        : {}),
    };
  }

  return createServer(async (request, response) => {
    const pathname = (request.url || "").split("?")[0];

    // GET /health (intentionally public for container/orchestrator health probes)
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
        fastHttpPbAvailable: enableFastPb,
        ocrAvailable: true,
        browserAvailable: status.browserAvailable,
        playwrightAvailable: status.playwrightAvailable,
        chromiumPath: status.chromiumPath,
        gosomAvailable: Boolean(gosomBinary),
        proxyCount: proxyPool.size,
        cacheSize: lookupCache.size,
        authEnabled: Boolean(authToken),
        activeRequests: running.size,
        capacity,
      });
    }

    // Require Bearer auth on all operational endpoints when VITRINE_SIDECAR_TOKEN is set
    if (!isAuthorized(request, authToken)) {
      return send(response, 401, { error: "Unauthorized." });
    }

    // GET /storefront?path=...
    if (request.method === "GET" && request.url?.startsWith("/storefront?")) {
      return readStorefront(request, response);
    }

    // POST /ocr — internal Tesseract OCR on public image URLs or base64 uploads
    if (request.method === "POST" && pathname === "/ocr") {
      try {
        const body = await readJsonBody(request, 14_000_000);
        let validatedUrl = undefined;
        if (typeof body?.url === "string" && body.url.trim()) {
          const check = await validatePublicRenderUrl(body.url, resolveDnsFn);
          if (!check.ok) {
            return send(response, check.status, { error: check.reason });
          }
          validatedUrl = check.url;
        } else if (typeof body?.base64 !== "string" || !body.base64.trim()) {
          return send(response, 400, {
            error: "Provide url or base64 image for OCR.",
          });
        }
        if (running.size >= capacity) {
          response.setHeader("Retry-After", "3");
          return send(response, 429, { error: "OCR worker is busy." });
        }
        const ocrKey = `ocr:${Date.now()}:${Math.random().toString(36).slice(2)}`;
        const ocrTask = Promise.resolve()
          .then(() =>
            runOcrFn(
              {
                url: validatedUrl,
                base64: body?.base64,
                mimeType: body?.mimeType,
                langs: body?.langs,
              },
              AbortSignal.timeout(25_000),
            ),
          )
          .finally(() => running.delete(ocrKey));
        running.set(ocrKey, ocrTask);
        const result = await ocrTask;
        return send(response, 200, result);
      } catch (error) {
        if (!response.destroyed) {
          const status =
            typeof error?.status === "number"
              ? error.status
              : error instanceof SyntaxError
                ? 400
                : 502;
          return send(response, status, {
            error:
              error instanceof Error
                ? error.message
                : "Could not run OCR on target image.",
          });
        }
      }
      return;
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
        if (body?.forceRefresh !== true) {
          const cached = readCachedListing(key);
          if (cached) {
            return send(response, 200, { listing: cached, cached: true });
          }
        }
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
        if (listing) {
          writeCachedListing(key, listing);
        }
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
  const port = Number(process.env.PORT ?? process.env.VITRINE_GOSOM_PORT ?? 8788);
  const host = process.env.VITRINE_SIDECAR_HOST || "127.0.0.1";
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("Configure a valid PORT / VITRINE_GOSOM_PORT (0-65535).");
  }
  const server = createSidecarServer();
  server.listen(port, host, () => {
    const addr = server.address();
    const listeningPort =
      typeof addr === "object" && addr ? addr.port : port;
    process.stdout.write(
      `Vitrine Fetcher Node listening on ${host}:${listeningPort}\n`,
    );
  });
}
