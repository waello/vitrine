import { consistentBusinessName, inspectSource, type SourcePreview } from "./vitrine-source";
import { externalLink, publicWebsiteUrl } from "./vitrine-website-url";
import type { MapsEvidence } from "./vitrine-maps-data";

import { readPublicPlace } from "./vitrine-maps-public";

const text = (value: unknown, max: number) => typeof value === "string" ? value.replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, max) : "";
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

function publicDestination(value: unknown) {
  const source = text(value, 2048).replace(/^http:/i, "https:");
  return publicWebsiteUrl(source);
}

async function readServicePlace(reader: Pick<Fetcher, "fetch">, preview: SourcePreview, requestSignal: AbortSignal) {
  const response = await reader.fetch("https://maps-import.invalid/lookup", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: preview.url }), signal: AbortSignal.any([requestSignal, AbortSignal.timeout(36_000)]),
  });
  if (!response.ok) { await response.body?.cancel(); return null; }
  return (await response.json() as { listing?: Record<string, unknown> }).listing;
}

export async function readMapsSource(reader: Pick<Fetcher, "fetch"> | undefined, preview: SourcePreview, requestSignal: AbortSignal) {
  let listing: Record<string, unknown> | null | undefined = reader
    ? await readServicePlace(reader, preview, requestSignal).catch(() => null) : null;
  if (!listing?.name || (preview.name && !consistentBusinessName(preview.name, text(listing.name, 75)))) {
    listing = await readPublicPlace(preview.url, requestSignal);
  }
  if (!listing) return null;
  const name = text(listing.name, 75);
  const source = new URL(preview.url);
  const feature = source.pathname.match(/!1s(0x[\da-f]+:0x[\da-f]+)/i)?.[1] || source.searchParams.get("ftid");
  const matchedId = Boolean(feature && feature === listing.featureId);
  if (!name || (!matchedId && preview.name && !consistentBusinessName(preview.name, name))) return null;
  const readSource = typeof listing.source === "string" && listing.source ? inspectSource(listing.source) : preview;
  if (readSource.platform !== "Google Maps") return null;

  const sourceUrl = new URL(readSource.url);
  const photos = array(listing.photoUrls).flatMap(value => {
    const href = externalLink(value, sourceUrl);
    return href && /(?:^|\.)(?:googleusercontent\.com|ggpht\.com)$/.test(new URL(href).hostname) ? [href] : [];
  });
  const gallery = [...array(listing.galleryUrls), ...array(listing.photoUrls)].flatMap(value => {
    const href = externalLink(value, sourceUrl);
    if (!/^https:\/\/lh[0-9]+\.googleusercontent\.com\/(?:grass-cs|gps-cs-s|geougc|p)\/[\w-]+(?:=[\w-]+)?$/.test(href)) return [];
    return [href.split("=")[0] + "=w1200"];
  });
  const phone = text(listing.phone, 36);
  const rating = Number(listing.rating);
  const reviewCount = Number(listing.reviewCount);
  const maps: MapsEvidence = {
    name, source: readSource.url, address: text(listing.address, 200), phone: /^[+\d(). -]+$/.test(phone) ? phone : "",
    rating: rating > 0 && rating <= 5 ? rating : null,
    reviewCount: Number.isInteger(reviewCount) && reviewCount > 0 ? reviewCount : null,
    gallery: [...new Set(gallery)],
    galleryTotal: typeof listing.galleryTotal === "number" ? listing.galleryTotal : undefined,
    photos: [...new Set(photos)].slice(0, 5),
    reviews: [...new Set(array(listing.reviews).map(value => text(value, 220)).filter(Boolean))].slice(0, 3),
  };
  return {
    maps,
    menu: publicDestination(listing.menuUrl),
    orders: array(listing.orderUrls).slice(0, 3).flatMap(value => {
      const url = publicDestination(value);
      return url && !/(?:^|\.)(?:opentable|exploretock|resy)\.com$/.test(url.hostname) ? [url] : [];
    }),
    website: publicDestination(listing.website),
  };
}
