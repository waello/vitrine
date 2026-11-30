import { reviewedMenuReference } from "../../../lib/vitrine-menu-references";
import { consistentBusinessName, inspectSource, type SourcePreview } from "../../../lib/vitrine-source";

import { createHash } from "node:crypto";
import { env } from "cloudflare:workers";
import { database } from "../../../lib/vitrine-db";
import { importPublicWebsite } from "../../../lib/vitrine-website-fetch";
import { publicWebsiteUrl } from "../../../lib/vitrine-website-url";
import { findPublicListing } from "../../../lib/vitrine-listing";
import { readTikTokProfile } from "../../../lib/vitrine-tiktok";
import { findPhotoMenu } from "../../../lib/vitrine-photo-menu";
import { readMapsSource } from "../../../lib/vitrine-maps-reader";
import type { WebsiteImport } from "../../../lib/vitrine-website-data";

export const dynamic = "force-dynamic";

const redirectStatus = new Set([301, 302, 303, 307, 308]);

// Only request recognized short-link hosts and token paths. A redirect to a full
// profile or Maps link is parsed as a URL, without downloading the destination.
async function expandShareLink(source: SourcePreview) {
  if (!source.short) return source;
  const signal = AbortSignal.timeout(9000);
  const seen = new Set<string>();
  let current = source;
  try {
    for (let hop = 0; hop < 4; hop++) {
      if (seen.has(current.url)) break;
      seen.add(current.url);
      const response = await fetch(current.url, { redirect: "manual", signal });
      const location = response.headers.get("location");
      if (response.body) void response.body.cancel().catch(() => {});
      if (!redirectStatus.has(response.status) || !location) break;
      const next = inspectSource(new URL(location, current.url).href);
      if (next.platform !== source.platform) break;
      if (!next.short) return next;
      current = next;
    }
  } catch {
    // The submitted share link is still a useful reference if it does not expand.
  }
  return source;
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

async function requestAllowed(limits: { label: string; count: number }[]) {
  const now = Date.now();
  const windowMs = 10 * 60_000;
  const db = database();
  const increments = await db.batch(limits.map(({ label }) => db.prepare(`
    INSERT INTO account_throttle (bucket, count, expires_at) VALUES (?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN expires_at<=? THEN 1 ELSE count+1 END,
      expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END RETURNING count
  `).bind(createHash("sha256").update(label).digest("hex"), now + windowMs, now, now)));
  return increments.every((entry, index) => Number((entry.results[0] as { count: number }).count) <= limits[index].count);
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({ error: "Open the preview from Vitrine and try again." }, 403);
  if (Number(request.headers.get("content-length")) > 4096) return json({ error: "That link is too long." }, 413);

  const raw = await request.text().catch(() => "");
  if (raw.length > 4096) return json({ error: "That link is too long." }, 413);
  try {
    const value = JSON.parse(raw) as { source?: unknown; website?: unknown } | null;
    if (typeof value?.source !== "string" || value.source.length > 2048) return json({ error: "Paste one business profile link." }, 400);
    const input = inspectSource(value.source);
    const suppliedWebsite = typeof value.website === "string" && value.website.trim() ?
      publicWebsiteUrl(value.website.startsWith("https://") ? value.website : "https://" + value.website) :
      input.platform === "Website" ? publicWebsiteUrl(input.url) : null;
    if (value.website && !suppliedWebsite) return json({ error: "Enter the public website of this business." }, 400);
    const known = reviewedMenuReference(input.url);
    if (known?.maps && known.menuPages?.length && !suppliedWebsite) {
      return json({ preview: { ...input, name: known.name, address: known.address }, maps: known.maps,
        website: { name: known.name, source: known.menuUrl, menuUrl: known.menuUrl, menuPages: known.menuPages,
          address: known.address, phone: known.phone, description: known.description, menu: known.menu, currency: "TND",
          photos: [], reviews: [], reviewUrl: "" } });
    }
    const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
    if (input.platform !== "Google Maps" && (input.short || input.platform === "TikTok") && !await requestAllowed([{ label: "profile-client:" + ip, count: 30 }])) {
      return json({ preview: input, websiteError: "Import limit reached. Try again in 10 minutes." });
    }
    const preview = await expandShareLink(input);
    const profileLookup = readTikTokProfile(preview).catch(() => null);
    const listing = findPublicListing(preview);
    const reader = env.CUSTOMER_HTTP_MAPS_IMPORT;
    let mapsResult: Awaited<ReturnType<typeof readMapsSource>> = null;
    let mapsError = "";
    if (preview.platform === "Google Maps") {
      const cache = await caches.open("vitrine-maps").catch(() => null);
      const cacheKey = new URL("/_import-cache/maps-v5", request.url);
      const feature = preview.url.match(/!1s(0x[\da-f]+:0x[\da-f]+)/i)?.[1];
      cacheKey.searchParams.set("source", feature || preview.url);
      const cached = await cache?.match(cacheKey.href).catch(() => undefined);
      if (cached) {
        const value = await cached.json() as { maps: import("../../../lib/vitrine-maps-data").MapsEvidence; menu: string | null; website: string | null; orders: string[] };
        mapsResult = { maps: value.maps, menu: publicWebsiteUrl(value.menu || ""), website: publicWebsiteUrl(value.website || ""),
          orders: value.orders.map(url => publicWebsiteUrl(url)).filter((url): url is URL => Boolean(url)) };
      } else {
        mapsResult = await readMapsSource(reader, preview, request.signal).catch(() => null);
        if (mapsResult) await cache?.put(cacheKey.href, Response.json(mapsResult, { headers: { "Cache-Control": "public, max-age=3600" } })).catch(() => {});
        else mapsError = "Google Maps did not return listing details. Retry the import or paste the restaurant’s website.";
      }
    }
    const base = { preview, listing, maps: mapsResult?.maps, profile: await profileLookup };
    const [preferredOrder, alternativeOrder] = mapsResult?.orders ?? [];
    const candidates = suppliedWebsite ? [suppliedWebsite] : [mapsResult?.menu, preferredOrder, mapsResult?.website, alternativeOrder,
      listing?.website ? publicWebsiteUrl(listing.website) : null].filter((url): url is URL => Boolean(url));
    let website: WebsiteImport | undefined;
    let websiteError: string | undefined;
    const visited = new Set<string>();
    const expectedName = preview.platform === "Google Maps" ? mapsResult?.maps.name || preview.name : suppliedWebsite ? "" : listing?.name ?? "";
    let linkedMerchant = "";
    for (const candidate of candidates) {
      if (request.signal.aborted || visited.size >= 8) break;
      if (visited.has(candidate.href)) continue;
      visited.add(candidate.href);
      if (preview.platform !== "Google Maps" && !await requestAllowed([
        { label: "website-client:" + ip, count: 20 },
        { label: "website-host:" + candidate.hostname.replace(/^www\./, ""), count: 30 },
      ])) { websiteError = "Import limit reached. Try again in 10 minutes."; break; }
      try {
        const result = await importPublicWebsite(candidate, reader);
        const directlyListedMenu = mapsResult?.menu?.href === candidate.href;
        const expected = linkedMerchant && candidate.hostname === "order.online" ? linkedMerchant : expectedName;
        const featureId = preview.url.match(/!1s0x[\da-f]+:(0x[\da-f]+)!/i)?.[1];
        const cid = featureId ? BigInt(featureId).toString() : new URL(preview.url).searchParams.get("cid");
        const samePlace = preview.platform === "Google Maps" && Boolean(cid && cid === result.mapsCid);
        if (!samePlace && expected && (result.name || !suppliedWebsite) && !consistentBusinessName(expected, result.name) &&
            !(directlyListedMenu && !result.name && result.menu.length)) {
          websiteError = "Vitrine couldn’t confirm that the website belongs to this business. Check the link or upload a menu.";
          continue;
        }
        website ??= result;
        if (result.menu.length) { website = result; break; }
        if ((result.menuImage || result.menuPages?.length) && !website.menuImage && !website.menuPages?.length) website = result;
        if (mapsResult && result.menuUrl) {
          const menu = publicWebsiteUrl(result.menuUrl);
          if (menu && !visited.has(menu.href) && !candidates.some(url => url.href === menu.href)) {
            candidates.splice(candidates.indexOf(candidate) + 1, 0, menu);
          }
        }
        if (result.orderingLink && result.name && !linkedMerchant) {
          const ordering = publicWebsiteUrl(result.orderingLink);
          if (ordering && !visited.has(ordering.href)) {
            linkedMerchant = result.name;
            candidates.splice(candidates.indexOf(candidate) + 1, 0, ordering);
          }
        }
      } catch (error) {
        websiteError = error instanceof Error && error.message.startsWith("This website") ? error.message : "Could not read the website. Try a public menu page or upload the menu.";
      }
    }
    if (mapsResult && !website?.menu.length && !website?.menuImage && !website?.menuPages?.length) {
      const album = await findPhotoMenu(mapsResult.maps, request.signal).catch(() => null);
      if (album) {
        website = { source: album.menuUrl, name: mapsResult.maps.name, address: "", phone: "",
          description: "", photos: [], reviews: [], reviewUrl: "", ...website, ...album };
      }
    }
    return json({ ...base, website, websiteError: website ? undefined : websiteError || mapsError || undefined });
  } catch (error) {
    return json({ error: error instanceof SyntaxError ? "Paste one business profile link." : (error as Error).message }, 400);
  }
}
