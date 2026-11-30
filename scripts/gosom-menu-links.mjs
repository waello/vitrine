import { pathToFileURL } from "node:url";

function link(value, base) {
  try {
    const url = new URL(value, base);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && url.href.length <= 2048 ? url : null;
  } catch { return null; }
}

// The gallery is virtualized. Collect each visible batch before scrolling.
export async function collectMenuAlbum(page, signal) {
  const photos = page.getByRole("button", { name: /^(?:see |all )?photos(?: and videos)?$|^\d+ photos$/i }).first();
  if (!await photos.isVisible()) return [];
  await photos.click({ timeout: 2000 });
  const menu = page.getByRole("button", { name: /^(?:menu|menus|menu & prices|carte|قائمة الطعام)$/i })
    .or(page.getByRole("tab", { name: /^(?:menu|menus|menu & prices|carte|قائمة الطعام)$/i })).first();
  if (await menu.waitFor({ state: "visible", timeout: 2200 }).then(() => true, () => false)) await menu.click({ timeout: 2000 });
  const images = new Set();
  let stalled = 0;
  const deadline = Date.now() + 6500;
  while (!signal.aborted && Date.now() < deadline && stalled < 3 && images.size < 400) {
    const previous = images.size;
    const batch = await page.evaluate(() => {
      const candidates = [...document.querySelectorAll('img[src],button[style*="background-image"],[role="img"][style*="background-image"]')];
      const entries = candidates.map(node => {
        const url = node.currentSrc || node.src || node.style.backgroundImage.match(/url\(["']?([^"')]+)["']?\)/)?.[1];
        return { node, url };
      }).filter(item => item.url && /^https:\/\/lh\d+\.googleusercontent\.com\/(?:grass-cs|gps-cs-s|geougc|p)\//.test(item.url));
      const containers = new Set();
      for (const {node} of entries) {
        for (let parent = node.parentElement; parent; parent = parent.parentElement) {
          if (parent.scrollHeight > parent.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(parent).overflowY)) {
            containers.add(parent);
            break;
          }
        }
      }
      for (const container of containers) container.scrollBy(0, Math.max(100, container.clientHeight * .85));
      return entries.map(item => item.url.split("=")[0]);
    });
    for (const url of batch) images.add(url);
    stalled = previous === images.size ? stalled + 1 : 0;
    await page.waitForTimeout(300);
  }
  return [...images];
}

export async function readMapsMenuLinks(url, signal) {
  const module = process.env.VITRINE_PLAYWRIGHT_MODULE;
  if (!module) return { orders: [] };
  signal.throwIfAborted();
  const { chromium } = await import(pathToFileURL(module).href);
  const browser = await chromium.launch({
    executablePath: process.env.VITRINE_CHROMIUM_BIN || undefined,
    headless: true,
    timeout: 8_000,
  });
  const stop = () => { void browser.close().catch(() => {}); };
  signal.addEventListener("abort", stop, { once: true });
  try {
    signal.throwIfAborted();
    const page = await browser.newPage({ locale: "en-US" });
    const google = (target) => target.hostname === "www.google.com" &&
      /^\/(?:maps(?:\/|$)|searchviewer\/[\d]+$)/.test(target.pathname);
    await page.route("**/*", route => {
      const request = route.request();
      if (request.isNavigationRequest() && (!link(request.url()) || !google(new URL(request.url())))) return route.abort();
      return route.continue();
    });
    if (!google(url)) return { orders: [] };
    await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 15_000 });
    const controls = page.getByRole("link", { name: /^(view menu|menu|order online|order now)$/i });
    await controls.first().waitFor({ timeout: 9_000 }).catch(() => {});
    const menu = await page.getByRole("link", { name: /^(view menu|menu)$/i }).first().getAttribute("href", { timeout: 500 }).catch(() => "");
    const ordering = await page.getByRole("link", { name: /^(order online|order now)$/i }).first().getAttribute("href", { timeout: 500 }).catch(() => "");
    const menuUrl = menu ? link(menu, page.url()) : null;
    const orderUrl = ordering ? link(ordering, page.url()) : null;
    const orders = [];
    if (orderUrl && !google(orderUrl)) orders.push(orderUrl.href);
    const gallery = await collectMenuAlbum(page, signal).catch(() => []);
    if (orderUrl && google(orderUrl) && orderUrl.pathname.startsWith("/searchviewer/")) {
      await page.goto(orderUrl.href, { waitUntil: "domcontentloaded", timeout: 7_000 });
      await page.locator('a[href^="https://"]:visible').first().waitFor({ timeout: 4_000 }).catch(() => {});
      const providers = await page.locator('a[href^="https://"]:visible').evaluateAll(anchors =>
        anchors.slice(0, 30).map(anchor => ({ url: anchor.getAttribute("href"), preferred: /preferred by business/i.test(anchor.textContent) })));
      const firstParty = providers.find(provider => provider.preferred);
      const store = providers.find(provider => /^https:\/\/order\.online\/store\//.test(provider.url));
      for (const item of [firstParty, store]) {
        const target = item && link(item.url);
        if (target && !google(target) && !orders.includes(target.href)) orders.push(target.href);
      }
    }
    return { menu: menuUrl && !google(menuUrl) ? menuUrl.href : undefined, orders, gallery };
  } finally {
    signal.removeEventListener("abort", stop);
    await browser.close();
  }
}
