import { consistentBusinessName, mapsPin, type SourcePreview } from "./vitrine-source";
import { publicWebsiteUrl, sameWebsite } from "./vitrine-website-url";
import type { PublicListing } from "./vitrine-listing-data";
import index from "./vitrine-place-index.json";

type PlaceRow = [number, number, string, string, string, string, string, string];
const rows = index.rows.filter((row): row is PlaceRow => row.length === 8 &&
  typeof row[0] === "number" && typeof row[1] === "number" && row.slice(2).every(value => typeof value === "string"));
const socialKey = (url: string) => url.toLowerCase().replace(/\/$/, "");
const canonical = (url: string) => publicWebsiteUrl(url.startsWith("http://") ? "https://" + url.slice(7) : url);
const addressKey = (address: string) => address.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function findPublicListing(source: SourcePreview): PublicListing | null {
  const key = socialKey(source.url);
  const nearby = mapsPin(source);
  const address = addressKey(source.address ?? "");
  const hasAddress = source.platform === "Google Maps" && address.length >= 14 && /\d/.test(address);
  if (!nearby && !source.handle && !hasAddress) return null;

  const ranked = rows.flatMap((row) => {
    const [lat, lon, name, , , , instagram, tiktok] = row;
    if (!nearby) {
      if (source.handle) return (socialKey(instagram) === key || socialKey(tiktok) === key) ? [{ row, distance: 0 }] : [];
      return addressKey(row[5]) === address && consistentBusinessName(source.name, name) ? [{ row, distance: 0 }] : [];
    }
    if (Math.abs(lat - nearby.latitude) > 0.004 || !consistentBusinessName(source.name, name)) return [];
    const dx = (lon - nearby.longitude) * Math.cos(nearby.latitude * Math.PI / 180);
    const distance = 111_200 * Math.hypot(lat - nearby.latitude, dx);
    return distance <= 350 ? [{ row, distance }] : [];
  }).sort((left, right) => left.distance - right.distance);
  const best = ranked[0];
  if (!best) return null;
  const [, , name, website, phone, addressText, instagram, tiktok] = best.row;
  const url = canonical(website);
  const ambiguous = ranked.slice(1).some(({ row, distance }) => {
    if (distance >= best.distance + 130) return false;
    const alternate = canonical(row[3]);
    if (alternate?.href === url?.href) return false;
    return !nearby || !url || !alternate || !sameWebsite(url, alternate);
  });
  if (ambiguous) return null;
  return {
    name, address: source.handle && ranked.length > 1 ? "" : addressText, phone: source.handle && ranked.length > 1 ? "" : phone,
    website: url?.href ?? "", instagram, tiktok,
    source: "https://docs.overturemaps.org/attribution/#places",
  };
}
