import { promises as dns } from "node:dns";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ipaddr from "ipaddr.js";

const ALLOWED_PHOTO_RE =
  /^https:\/\/lh\d+\.googleusercontent\.com\/(?:grass-cs(?:-s)?|gps-cs(?:-s)?|gps-proxy|geougc(?:-content|-cs)?|places(?:-api)?|proxy|p|ci|pw|a-?)\//i;

function link(value, base) {
  try {
    const url = new URL(value, base);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.href.length <= 2048
      ? url
      : null;
  } catch {
    return null;
  }
}

export function isGoogleMapsNav(target) {
  const host = target.hostname.toLowerCase();
  if (
    host === "maps.app.goo.gl" ||
    host === "share.google" ||
    host === "g.page"
  ) {
    return true;
  }
  if (host === "goo.gl" && target.pathname.startsWith("/maps/")) return true;
  if (host === "g.co" && target.pathname.startsWith("/kgs/")) return true;
  if (/^consent\.google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/i.test(host)) {
    return true;
  }
  const bare = host.replace(/^(?:www|maps|m|mobile)\./, "");
  if (/^google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/i.test(bare)) {
    return (
      host.startsWith("maps.") ||
      /^\/(?:maps(?:\/|$)|searchviewer\/[\d]+$|search(?:\/|$)|url(?:\/|$))/.test(
        target.pathname,
      )
    );
  }
  return false;
}

export function resolveChromiumExecutable() {
  const envCandidates = [
    process.env.VITRINE_CHROMIUM_BIN,
    process.env.CHROME_EXECUTABLE,
  ].filter(Boolean);
  for (const candidate of envCandidates) {
    if (existsSync(candidate)) return candidate;
  }

  const browsersRoot =
    process.env.PLAYWRIGHT_BROWSERS_PATH || "/opt/ms-playwright";
  if (existsSync(browsersRoot)) {
    try {
      const entries = readdirSync(browsersRoot).sort().reverse();
      for (const entry of entries) {
        if (entry.startsWith("chromium-")) {
          for (const rel of ["chrome-linux64/chrome", "chrome-linux/chrome"]) {
            const full = join(browsersRoot, entry, rel);
            if (existsSync(full)) return full;
          }
        }
        if (entry.startsWith("chromium_headless_shell-")) {
          for (const rel of [
            "chrome-headless-shell-linux64/chrome-headless-shell",
            "chrome-linux/headless_shell",
          ]) {
            const full = join(browsersRoot, entry, rel);
            if (existsSync(full)) return full;
          }
        }
      }
    } catch {
      // ignore directory read error
    }
  }

  for (const systemPath of [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ]) {
    if (existsSync(systemPath)) return systemPath;
  }
  return null;
}

let cachedPlaywrightChecked = false;
let cachedPlaywright = null;

export async function loadPlaywright() {
  const configuredPath = process.env.VITRINE_PLAYWRIGHT_MODULE;
  if (configuredPath) {
    try {
      const mod = await import(pathToFileURL(configuredPath).href);
      if (mod?.chromium) return mod;
    } catch {
      return null;
    }
  }
  if (cachedPlaywrightChecked) return cachedPlaywright;
  cachedPlaywrightChecked = true;
  for (const pkgName of ["playwright-core", "playwright"]) {
    try {
      const mod = await import(pkgName);
      if (mod?.chromium) {
        cachedPlaywright = mod;
        return mod;
      }
    } catch {
      // Package not installed; continue trying next candidate
    }
  }
  return null;
}

export async function getPlaywrightStatus() {
  const chromiumPath = resolveChromiumExecutable();
  const pw = await loadPlaywright();
  return {
    playwrightAvailable: Boolean(pw?.chromium),
    chromiumPath,
    browserAvailable: Boolean(chromiumPath),
  };
}

async function dismissConsentIfPresent(page) {
  const button = page
    .getByRole("button", {
      name: /^(?:accept all|i agree|tout accepter|j'accepte|قبول الكل|أوافق)$/i,
    })
    .first();
  if (await button.isVisible({ timeout: 1200 }).catch(() => false)) {
    await button.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(600);
  }
}

export async function extractMapsMenuTab(page, signal) {
  if (signal?.aborted) return [];
  const menuTab = page
    .getByRole("tab", { name: /^(?:menu|carte|قائمة الطعام|القائمة)$/i })
    .first();
  if (!(await menuTab.isVisible({ timeout: 1500 }).catch(() => false))) {
    return [];
  }
  await menuTab.click({ timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(900);

  return page
    .evaluate(() => {
      const items = [];
      const seen = new Set();
      let currentCategory = "Menu";
      const priceRe =
        /(\d{1,4}(?:[.,]\d{1,3})?\s*(?:TND|DT|EUR|USD|GBP|€|£|\$|د\.?\s*ت\.?)|\d{1,4}\s*d\s*\d{1,3})/i;
      const nodes = [
        ...document.querySelectorAll(
          '[role="main"] h2, [role="main"] h3, [role="main"] [role="listitem"], [role="main"] [data-item-id]',
        ),
      ];
      for (const node of nodes) {
        const rawText = (node.innerText || node.textContent || "").trim();
        if (!rawText) continue;
        if (node.tagName === "H2" || node.tagName === "H3") {
          if (rawText.length <= 60 && !priceRe.test(rawText)) {
            currentCategory = rawText;
          }
          continue;
        }
        const lines = rawText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (!lines.length) continue;
        const priceLine = lines.find((l) => priceRe.test(l));
        if (!priceLine) continue;
        const priceMatch = priceLine.match(priceRe);
        const nameCandidate =
          lines[0] === priceLine
            ? priceLine.replace(priceRe, "").replace(/[-–:|·•]+$/, "").trim()
            : lines[0];
        if (!nameCandidate || nameCandidate.length < 2 || nameCandidate.length > 120) {
          continue;
        }
        const details = lines
          .filter((l) => l !== lines[0] && l !== priceLine)
          .join(" ")
          .slice(0, 220);
        const key = `${nameCandidate.toLowerCase()}:${priceMatch?.[1] ?? ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
          name: nameCandidate,
          category: currentCategory,
          priceText: priceMatch?.[1] ?? "",
          details,
        });
        if (items.length >= 200) break;
      }
      return items;
    })
    .catch(() => []);
}

// The gallery is virtualized. Collect each visible batch before scrolling.
export async function collectMenuAlbum(page, signal) {
  const photos = page
    .getByRole("button", {
      name: /^(?:see |all )?photos(?: and videos)?$|^\d+ photos$|^(?:toutes les )?photos$|^الصور$/i,
    })
    .first();
  if (!(await photos.isVisible().catch(() => false))) return [];
  await photos.click({ timeout: 2000 });
  const menu = page
    .getByRole("button", {
      name: /^(?:menu|menus|menu & prices|carte|tarifs|قائمة الطعام|القائمة)$/i,
    })
    .or(
      page.getByRole("tab", {
        name: /^(?:menu|menus|menu & prices|carte|tarifs|قائمة الطعام|القائمة)$/i,
      }),
    )
    .first();
  if (
    await menu.waitFor({ state: "visible", timeout: 2200 }).then(
      () => true,
      () => false,
    )
  ) {
    await menu.click({ timeout: 2000 });
  }
  const images = new Set();
  let stalled = 0;
  const deadline = Date.now() + 6500;
  while (
    !signal?.aborted &&
    Date.now() < deadline &&
    stalled < 3 &&
    images.size < 400
  ) {
    const previous = images.size;
    const batch = await page.evaluate(() => {
      const allowedPhotoRe =
        /^https:\/\/lh\d+\.googleusercontent\.com\/(?:grass-cs(?:-s)?|gps-cs(?:-s)?|gps-proxy|geougc(?:-content|-cs)?|places(?:-api)?|proxy|p|ci|pw|a-?)\//i;
      const candidates = [
        ...document.querySelectorAll(
          'img[src],button[style*="background-image"],[role="img"][style*="background-image"]',
        ),
      ];
      const entries = candidates
        .map((node) => {
          const url =
            node.currentSrc ||
            node.src ||
            node.style.backgroundImage.match(/url\(["']?([^"')]+)["']?\)/)?.[1];
          return { node, url };
        })
        .filter((item) => item.url && allowedPhotoRe.test(item.url));
      const containers = new Set();
      for (const { node } of entries) {
        for (
          let parent = node.parentElement;
          parent;
          parent = parent.parentElement
        ) {
          if (
            parent.scrollHeight > parent.clientHeight + 10 &&
            /auto|scroll/.test(getComputedStyle(parent).overflowY)
          ) {
            containers.add(parent);
            break;
          }
        }
      }
      for (const container of containers) {
        container.scrollBy(0, Math.max(100, container.clientHeight * 0.85));
      }
      return entries.map((item) => item.url.split("=")[0]);
    });
    for (const url of batch) images.add(url);
    stalled = previous === images.size ? stalled + 1 : 0;
    await page.waitForTimeout(300);
  }
  return [...images];
}

function classifySocialLinksFromHrefs(hrefs) {
  const socialLinks = {};
  for (const raw of hrefs) {
    const parsed = link(raw);
    if (!parsed) continue;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "instagram.com" ||
      host.endsWith(".instagram.com") ||
      host === "instagr.am"
    ) {
      socialLinks.instagram ||= parsed.href;
    } else if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
      socialLinks.tiktok ||= parsed.href;
    } else if (
      host === "facebook.com" ||
      host.endsWith(".facebook.com") ||
      host === "fb.com"
    ) {
      socialLinks.facebook ||= parsed.href;
    } else if (host === "wa.me" || host === "api.whatsapp.com") {
      socialLinks.whatsapp ||= parsed.href;
    } else if (
      /(?:^|\.)(?:linktr\.ee|taplink\.ws|beacons\.ai|lnksy\.me|linkmeasy\.com|me-qr\.com|bio\.site|heylink\.me|canva\.site)$/i.test(
        host,
      )
    ) {
      socialLinks.linkinbio ||= parsed.href;
    }
  }
  return socialLinks;
}

export async function readMapsMenuLinks(url, signal) {
  const pw = await loadPlaywright();
  if (!pw?.chromium) return { orders: [] };
  signal?.throwIfAborted();
  const executablePath = resolveChromiumExecutable() || undefined;
  const browser = await pw.chromium.launch({
    executablePath,
    headless: true,
    timeout: 10_000,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });
  const stop = () => {
    void browser.close().catch(() => {});
  };
  signal?.addEventListener("abort", stop, { once: true });

  try {
    signal?.throwIfAborted();
    const page = await browser.newPage({
      locale: "fr-TN",
      extraHTTPHeaders: {
        "Accept-Language": "fr-TN,fr;q=0.9,en-US;q=0.8,ar;q=0.7",
      },
    });
    await page.route("**/*", (route) => {
      const request = route.request();
      if (request.isNavigationRequest()) {
        const target = link(request.url());
        if (!target || !isGoogleMapsNav(target)) return route.abort();
      }
      return route.continue();
    });

    const targetUrl = url instanceof URL ? url : link(String(url));
    if (!targetUrl || !isGoogleMapsNav(targetUrl)) return { orders: [] };

    await page.goto(targetUrl.href, {
      waitUntil: "domcontentloaded",
      timeout: 18_000,
    });
    await dismissConsentIfPresent(page);
    await page
      .locator("h1")
      .first()
      .waitFor({ timeout: 9_000 })
      .catch(() => {});

    // Core place metadata directly from Maps DOM (Playwright-primary!)
    const metadata = await page
      .evaluate(() => {
        const textOf = (sel) =>
          (document.querySelector(sel)?.textContent || "").trim();
        const name = textOf("h1");
        const address = (
          document
            .querySelector('[data-item-id="address"]')
            ?.getAttribute("aria-label") ||
          textOf('[data-item-id="address"]')
        )
          .replace(/^(?:Address|Adresse|العنوان)\s*:\s*/i, "")
          .trim();
        const phoneNode = document.querySelector('[data-item-id^="phone:"]');
        const phone = (
          phoneNode?.getAttribute("aria-label") ||
          phoneNode?.textContent ||
          ""
        )
          .replace(/^(?:Phone|Téléphone|الهاتف)\s*:\s*/i, "")
          .trim();
        const website =
          document
            .querySelector('a[data-item-id="authority"]')
            ?.getAttribute("href") || "";
        const menuHref =
          document.querySelector('a[data-item-id="menu"]')?.getAttribute("href") ||
          "";
        const ratingRaw =
          document
            .querySelector('[role="img"][aria-label*="star"],[role="img"][aria-label*="étoile"]')
            ?.getAttribute("aria-label") || "";
        const ratingMatch = ratingRaw.match(/([1-5](?:[.,]\d)?)/);
        const rating = ratingMatch
          ? Number(ratingMatch[1].replace(",", "."))
          : null;
        const reviewMatch = (
          document.body?.innerText || ""
        ).match(/\((\d[\d\s,.]{0,8})\)/);
        const reviewCount = reviewMatch
          ? Number(reviewMatch[1].replace(/[^\d]/g, ""))
          : null;
        const category = textOf('button[jsaction*="category"]');
        const anchors = [...document.querySelectorAll("a[href]")]
          .map((a) => a.getAttribute("href"))
          .filter(Boolean)
          .slice(0, 120);
        const heroPhotos = [...document.querySelectorAll("img[src]")]
          .map((img) => img.currentSrc || img.src)
          .filter(Boolean)
          .slice(0, 20);
        return {
          name,
          address,
          phone,
          website,
          menuHref,
          rating,
          reviewCount,
          categories: category ? [category] : [],
          anchors,
          heroPhotos,
        };
      })
      .catch(() => ({
        name: "",
        address: "",
        phone: "",
        website: "",
        menuHref: "",
        rating: null,
        reviewCount: null,
        categories: [],
        anchors: [],
        heroPhotos: [],
      }));

    const finalPageUrl = page.url();
    const coordMatch = finalPageUrl.match(
      /\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    );
    const latitude = coordMatch ? Number(coordMatch[1]) : undefined;
    const longitude = coordMatch ? Number(coordMatch[2]) : undefined;

    const menuLinkAttr =
      metadata.menuHref ||
      (await page
        .getByRole("link", { name: /^(?:view menu|menu|carte|voir le menu|قائمة الطعام)$/i })
        .first()
        .getAttribute("href", { timeout: 600 })
        .catch(() => ""));
    const orderingAttr = await page
      .getByRole("link", { name: /^(?:order online|order now|commander)$/i })
      .first()
      .getAttribute("href", { timeout: 600 })
      .catch(() => "");

    const menuUrl = menuLinkAttr ? link(menuLinkAttr, finalPageUrl) : null;
    const orderUrl = orderingAttr ? link(orderingAttr, finalPageUrl) : null;
    const orders = [];
    if (orderUrl && !isGoogleMapsNav(orderUrl)) orders.push(orderUrl.href);

    // Structured Menu tab items
    const menuItems = await extractMapsMenuTab(page, signal).catch(() => []);

    // Virtualized Menu photo album
    const gallery = await collectMenuAlbum(page, signal).catch(() => []);

    if (
      orderUrl &&
      isGoogleMapsNav(orderUrl) &&
      orderUrl.pathname.startsWith("/searchviewer/")
    ) {
      await page.goto(orderUrl.href, {
        waitUntil: "domcontentloaded",
        timeout: 7_000,
      });
      await page
        .locator('a[href^="https://"]:visible')
        .first()
        .waitFor({ timeout: 4_000 })
        .catch(() => {});
      const providers = await page
        .locator('a[href^="https://"]:visible')
        .evaluateAll((anchors) =>
          anchors.slice(0, 30).map((anchor) => ({
            url: anchor.getAttribute("href"),
            preferred: /preferred by business/i.test(anchor.textContent || ""),
          })),
        );
      const firstParty = providers.find((provider) => provider.preferred);
      const store = providers.find((provider) =>
        /^https:\/\/order\.online\/store\//.test(provider.url || ""),
      );
      for (const item of [firstParty, store]) {
        const target = item && link(item.url);
        if (
          target &&
          !isGoogleMapsNav(target) &&
          !orders.includes(target.href)
        ) {
          orders.push(target.href);
        }
      }
    }

    const socialLinks = classifySocialLinksFromHrefs([
      metadata.website,
      metadata.menuHref,
      ...metadata.anchors,
    ]);
    const photoUrls = metadata.heroPhotos
      .filter((u) => ALLOWED_PHOTO_RE.test(u))
      .map((u) => u.split("=")[0]);

    return {
      name: metadata.name || undefined,
      address: metadata.address || undefined,
      phone: metadata.phone || undefined,
      website: metadata.website || undefined,
      source: finalPageUrl,
      rating: metadata.rating,
      reviewCount: metadata.reviewCount,
      categories: metadata.categories,
      latitude,
      longitude,
      menu: menuUrl && !isGoogleMapsNav(menuUrl) ? menuUrl.href : undefined,
      orders,
      gallery,
      photoUrls,
      menuItems,
      socialLinks,
    };
  } finally {
    signal?.removeEventListener("abort", stop);
    await browser.close().catch(() => {});
  }
}

export function isSafeBrowserHostname(hostname) {
  const host = String(hostname ?? "")
    .replace(/^\[|\]$/g, "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  if (!host) return false;
  if (
    /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion|arpa|home\.arpa|localdomain|metadata\.google\.internal)$/i.test(
      host,
    )
  ) {
    return false;
  }
  if (/^(?:0x[\da-f]+|\d+)$/i.test(host)) {
    return false;
  }
  if (ipaddr.isValid(host)) {
    try {
      return ipaddr.process(host).range() === "unicast";
    } catch {
      return false;
    }
  }
  return true;
}

function isPublicUnicastIp(ip) {
  const clean = String(ip ?? "").replace(/^\[|\]$/g, "").trim();
  if (!clean || !ipaddr.isValid(clean)) return false;
  try {
    return ipaddr.process(clean).range() === "unicast";
  } catch {
    return false;
  }
}

export function createBrowserHostSafetyChecker(resolveDnsFn) {
  const cache = new Map();
  return async (hostname) => {
    const host = String(hostname ?? "")
      .replace(/^\[|\]$/g, "")
      .trim()
      .toLowerCase()
      .replace(/\.+$/, "");
    if (!isSafeBrowserHostname(host)) return false;
    if (ipaddr.isValid(host)) return true;
    if (cache.has(host)) return cache.get(host);
    const pending = (async () => {
      try {
        let records;
        if (typeof resolveDnsFn === "function") {
          records = await resolveDnsFn(host);
        } else {
          const settled = await Promise.allSettled([
            dns.resolve4(host),
            dns.resolve6(host),
          ]);
          records = settled.flatMap((r) =>
            r.status === "fulfilled" ? r.value : [],
          );
        }
        if (!Array.isArray(records) || records.length === 0) return false;
        return records.every((ip) => isPublicUnicastIp(ip));
      } catch {
        return false;
      }
    })();
    cache.set(host, pending);
    return pending;
  };
}

export async function renderPageDom(url, opts = {}, signal) {
  const pw = await loadPlaywright();
  if (!pw?.chromium) return null;
  signal?.throwIfAborted();

  const isSafeHost = createBrowserHostSafetyChecker(opts.resolveDns);
  const targetUrl = url instanceof URL ? url : link(String(url));
  if (!targetUrl || !(await isSafeHost(targetUrl.hostname))) {
    throw new Error("Blocked non-public URL for browser rendering.");
  }

  const executablePath = resolveChromiumExecutable() || undefined;
  const browser = await pw.chromium.launch({
    executablePath,
    headless: true,
    timeout: 10_000,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });
  const stop = () => {
    void browser.close().catch(() => {});
  };
  signal?.addEventListener("abort", stop, { once: true });

  try {
    const page = await browser.newPage({ locale: "fr-TN" });
    await page.route("**/*", async (route) => {
      try {
        const reqUrl = link(route.request().url());
        if (!reqUrl || !(await isSafeHost(reqUrl.hostname))) {
          return await route.abort();
        }
        return await route.continue();
      } catch {
        return route.abort().catch(() => {});
      }
    });

    const timeoutMs = Math.min(Number(opts.timeoutMs) || 15_000, 20_000);
    await page.goto(targetUrl.href, {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs,
    });
    if (typeof opts.waitForSelector === "string" && opts.waitForSelector.trim()) {
      await page
        .locator(opts.waitForSelector.trim())
        .first()
        .waitFor({ timeout: Math.min(timeoutMs, 8_000) })
        .catch(() => {});
    } else {
      await page.waitForTimeout(800);
    }

    const rendered = await page.evaluate(() => ({
      title: document.title || "",
      html: (document.documentElement?.outerHTML || "").slice(0, 1_500_000),
      text: (document.body?.innerText || "").slice(0, 200_000),
      links: [...document.querySelectorAll("a[href]")]
        .map((a) => ({
          href: a.href,
          text: (a.textContent || "").trim().slice(0, 120),
        }))
        .slice(0, 200),
    }));

    return {
      url: page.url(),
      ...rendered,
    };
  } finally {
    signal?.removeEventListener("abort", stop);
    await browser.close().catch(() => {});
  }
}
