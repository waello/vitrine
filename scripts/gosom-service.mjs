import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { readMapsMenuLinks } from "./gosom-menu-links.mjs";

const binary = process.env.VITRINE_GOSOM_BIN;
const port = Number(process.env.VITRINE_GOSOM_PORT || 8788);
if (!binary || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Configure VITRINE_GOSOM_BIN and a valid port.");

function mapsLink(value) {
  if (typeof value !== "string" || value.length > 2048 || /\s/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash) return null;
    if (url.hostname === "www.google.com" && (url.pathname === "/maps" || /^\/maps\/(place|search)(?:\/|$)/.test(url.pathname))) return url;
    if (["maps.app.goo.gl", "share.google"].includes(url.hostname) && /^\/[\w-]{3,80}\/?$/.test(url.pathname)) return url;
    if (url.hostname === "goo.gl" && /^\/maps\/[\w-]{3,80}\/?$/.test(url.pathname)) return url;
  } catch { /* Reject invalid links. */ }
  return null;
}

function cidFromLink(link) {
  const hex = (link.searchParams.get("ftid") || link.pathname).match(/0x[\da-f]+(?::|%3a)(0x[\da-f]+)/i)?.[1];
  return link.searchParams.get("cid") || (hex ? BigInt(hex).toString() : "");
}

function runGosom(input, cid, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const child = spawn(binary, ["-input", input, "-results", "stdout", "-json", "-depth", "1", "-c", "1", "-exit-on-inactivity", "75s"], {
      detached: true, stdio: ["ignore", "pipe", "ignore"],
    });
    let match = null;
    let size = 0;
    let tooLarge = false;
    const stop = () => {
      if (!child.pid) return;
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* The process already exited. */ }
    };
    signal.addEventListener("abort", stop, { once: true });
    child.stdout.on("data", chunk => {
      size += chunk.length;
      if (size > 2_000_000) { tooLarge = true; stop(); }
    });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on("line", line => {
      if (tooLarge || match || !line.startsWith("{")) return;
      try {
        const entry = JSON.parse(line);
        if (!entry?.title || !entry.cid || (cid && entry.cid !== cid)) return;
        match = entry;
        stop();
      } catch { /* Skip non-result output. */ }
    });
    child.once("error", reject);
    child.once("close", code => {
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
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      /(?:^|\.)(?:googleusercontent\.com|ggpht\.com)$/.test(url.hostname);
  } catch { return false; }
}

async function readPlace(link, signal) {
  const folder = await mkdtemp(join(tmpdir(), "vitrine-maps-"));
  try {
    const input = join(folder, "input.txt");
    await writeFile(input, link.href + "\n", { mode: 0o600 });
    const [match, links] = await Promise.all([
      runGosom(input, cidFromLink(link), signal),
      readMapsMenuLinks(link, signal).catch(() => ({ orders: [] })),
    ]);
    if (!match?.title) return null;
    const reviews = match.user_reviews ?? [];
    const photos = [...(links.gallery ?? []), match.thumbnail, ...(match.images ?? []).map(entry => entry.image), ...reviews.flatMap(review => review.Images ?? [])];
    return {
      name: match.title, address: match.address, phone: match.phone, website: match.web_site,
      source: match.link, rating: match.review_rating, reviewCount: match.review_count,
      menuUrl: match.menu?.link || links.menu, orderUrls: [...links.orders, ...(match.order_online ?? []).map(entry => entry.link)].slice(0, 3),
      galleryUrls: [...new Set(photos.filter(mapsPhoto))],
      photoUrls: [...new Set(photos.filter(mapsPhoto))].slice(0, 5),
      reviews: reviews.flatMap(review => {
        const value = review.text_original || review.Description || review.text_translated;
        if (typeof value !== "string" || !value.trim()) return [];
        const words = value.trim().split(/\s+/);
        return [words.slice(0, 8).join(" ") + (words.length > 8 ? "…" : "")];
      }).slice(0, 3),
    };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

function send(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

async function readStorefront(request, response) {
  const endpoint = new URL(request.url, "http://localhost");
  const path = endpoint.searchParams.get("path");
  if (!path || !/^\/(?:robots\.txt|store\/[a-z0-9-]{1,180}\/?|)$/.test(path)) return send(response, 400, {});
  try {
    const upstream = await fetch(new URL(path, "https://order.online"), {
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
      headers: { "User-Agent": "VitrineImport/1.0", Accept: "text/html,text/plain" },
    });
    const type = upstream.headers.get("content-type") || "";
    const location = upstream.headers.get("location");
    if (location && upstream.status >= 300 && upstream.status < 400) {
      await upstream.body?.cancel();
      response.writeHead(upstream.status, { Location: new URL(location, "https://order.online").href });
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
    response.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    return response.end(Buffer.concat(chunks, size));
  } catch {
    if (!response.destroyed) return send(response, 502, {});
  }
}

const running = new Map();
const capacity = Math.min(8, Math.max(1, Number(process.env.VITRINE_MAPS_CONCURRENCY) || 2));
createServer(async (request, response) => {
  if (request.method === "GET" && request.url?.startsWith("/storefront?")) return readStorefront(request, response);
  if (request.method !== "POST" || request.url !== "/lookup") return send(response, 404, {});
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 4096) return send(response, 413, { error: "Link is too long." });
      chunks.push(chunk);
    }
    const url = mapsLink(JSON.parse(Buffer.concat(chunks).toString("utf8"))?.url);
    if (!url) return send(response, 400, { error: "A Google Maps listing link is required." });
    const key = cidFromLink(url) || url.href;
    let task = running.get(key);
    if (!task) {
      if (running.size >= capacity) {
        response.setHeader("Retry-After", "3");
        return send(response, 429, { error: "Maps reader is busy." });
      }
      task = readPlace(url, AbortSignal.timeout(42_000)).finally(() => running.delete(key));
      running.set(key, task);
    }
    const listing = await task;
    return send(response, 200, { listing });
  } catch (error) {
    if (!response.destroyed) send(response, error instanceof SyntaxError ? 400 : 502, { error: "The Maps reader could not complete this lookup." });
  }
}).listen(port, "127.0.0.1", () => process.stdout.write(`Vitrine Maps reader listening on port ${port}\n`));
