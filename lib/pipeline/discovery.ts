import {
  BatchInputItemSchema,
  type BatchInputItem,
  type VenueKind,
} from "../schema/venue-ingestion";
import {
  TUNISIA_GOVERNORATES,
  detectTunisiaLocation,
  isInTunisiaBbox,
  type GovernorateEntry,
} from "../tunisia/geography";
import { normalizeMultilingualText } from "../tunisia/normalize";

export type DiscoveryKind = VenueKind | "all";

export interface DiscoverySeed extends BatchInputItem {
  id: string;
  url: string;
  name: string;
  governorate: string;
  city?: string;
  kind: VenueKind;
  website?: string;
  source: "tunisia_geography" | "place_index" | "external_source";
  query?: string;
  latitude?: number;
  longitude?: number;
  phone?: string;
  address?: string;
}

export interface DiscoveryOptions {
  governorate?: string;
  kind?: DiscoveryKind;
  includeArabicQueries?: boolean;
  maxPerGovernorate?: number;
  limit?: number;
}

export interface DiscoverySourceOptions extends DiscoveryOptions {
  sourcePath?: string;
}

async function loadNodeFsPromises(): Promise<typeof import("node:fs/promises")> {
  const spec = ["node", "fs/promises"].join(":");
  return (await import(/* @vite-ignore */ spec)) as typeof import("node:fs/promises");
}

async function loadNodePath(): Promise<typeof import("node:path")> {
  const spec = ["node", "path"].join(":");
  return (await import(/* @vite-ignore */ spec)) as typeof import("node:path");
}

const CAFE_KEYWORDS_RE =
  /(?:^|[\s\-_/.,|])(?:cafe|coffee|coffeeshop|espresso|barista|salon\s*de\s*the|tea\s*house|tea\s*room|patisserie|boulangerie|bakery|glacier|ice\s*cream|creperie|chicha|hookah|roastery|cafeteria|lounge|juice|smoothie|مقهي|قهوه|مقهى|قهوة|شاي)(?:$|[\s\-_/.,|])/i;

const RESTAURANT_KEYWORDS_RE =
  /(?:^|[\s\-_/.,|])(?:restaurant|resto|bistro|pizzeria|pizza|grill|barbecue|bbq|seafood|poisson|sushi|tacos|burger|kebab|shawarma|sandwich|brasserie|steakhouse|trattoria|osteria|eatery|diner|fast\s*food|snack|traiteur|dar\s+|مطعم|مشويات|سمك|بيتزا)(?:$|[\s\-_/.,|])/i;

function normalizeKey(value: string): string {
  return normalizeMultilingualText(value)
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, " ")
    .trim();
}

/**
 * Resolve a governorate name/code/alias (FR/AR/EN) or `"all"` into canonical
 * `GovernorateEntry[]`. Throws a descriptive Error for unknown governorates.
 */
export function resolveGovernorateFilter(
  governorate?: string,
): GovernorateEntry[] {
  const raw = (governorate ?? "all").trim();
  if (!raw) {
    return Array.from(TUNISIA_GOVERNORATES);
  }

  const normalized = normalizeKey(raw);
  if (
    normalized === "all" ||
    normalized === "tunisia" ||
    normalized === "tunisie"
  ) {
    return Array.from(TUNISIA_GOVERNORATES);
  }

  // Support comma-separated list of governorates as well as single name
  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  const matched: GovernorateEntry[] = [];
  const seenCodes = new Set<string>();

  for (const part of parts) {
    const partNorm = normalizeKey(part);
    if (partNorm === "all") {
      return Array.from(TUNISIA_GOVERNORATES);
    }

    let found: GovernorateEntry | undefined;
    for (const gov of TUNISIA_GOVERNORATES) {
      const candidates = [
        gov.code,
        gov.name,
        gov.nameFr,
        gov.nameAr,
        ...gov.aliases,
      ];
      if (candidates.some((c) => normalizeKey(c) === partNorm)) {
        found = gov;
        break;
      }
    }

    if (!found) {
      const validNames = TUNISIA_GOVERNORATES.map((g) => g.name).join(", ");
      throw new Error(
        `Unknown Tunisia governorate "${part}". Expected "all" or one of the 24 governorates: ${validNames}`,
      );
    }

    if (!seenCodes.has(found.code)) {
      seenCodes.add(found.code);
      matched.push(found);
    }
  }

  return matched;
}

export function validateDiscoveryKind(kind?: string): DiscoveryKind {
  const raw = (kind ?? "all").trim().toLowerCase();
  if (raw === "all" || raw === "cafe" || raw === "restaurant") {
    return raw;
  }
  throw new Error(
    `Invalid discovery kind "${kind}". Expected "cafe", "restaurant", or "all".`,
  );
}

export function inferVenueKind(
  name?: string,
  category?: string,
  explicitKind?: string,
): VenueKind {
  const lowerExplicit = (explicitKind ?? "").trim().toLowerCase();
  if (lowerExplicit === "cafe" || lowerExplicit === "coffee") return "cafe";
  if (lowerExplicit === "restaurant") return "restaurant";

  const combined = normalizeMultilingualText(
    `${category ?? ""} ${name ?? ""}`,
  );
  if (CAFE_KEYWORDS_RE.test(combined) && !RESTAURANT_KEYWORDS_RE.test(combined)) {
    return "cafe";
  }
  if (RESTAURANT_KEYWORDS_RE.test(combined)) {
    return "restaurant";
  }
  if (CAFE_KEYWORDS_RE.test(combined)) {
    return "cafe";
  }
  return "restaurant";
}

function buildMapsSearchUrl(
  query: string,
  lat?: number,
  lng?: number,
): string {
  const encodedQuery = encodeURIComponent(query.trim());
  if (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng)
  ) {
    return `https://www.google.com/maps/search/${encodedQuery}/@${lat.toFixed(5)},${lng.toFixed(5)},14z`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodedQuery}`;
}

function slugId(parts: readonly string[]): string {
  return parts
    .join("-")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 110);
}

/**
 * Pure Worker-safe nationwide Tunisia discovery seed generator covering all 24
 * Tunisian governorates and their delegations/cities.
 */
export function discoverTunisiaSeeds(
  options: DiscoveryOptions = {},
): DiscoverySeed[] {
  const governorates = resolveGovernorateFilter(options.governorate);
  const kindFilter = validateDiscoveryKind(options.kind);
  const kinds: VenueKind[] =
    kindFilter === "all" ? ["cafe", "restaurant"] : [kindFilter];
  const includeArabic = options.includeArabicQueries === true;
  const maxPerGov =
    typeof options.maxPerGovernorate === "number" && options.maxPerGovernorate > 0
      ? Math.floor(options.maxPerGovernorate)
      : undefined;
  const totalLimit =
    typeof options.limit === "number" && options.limit > 0
      ? Math.floor(options.limit)
      : undefined;

  const seeds: DiscoverySeed[] = [];
  const seenUrls = new Set<string>();

  for (const gov of governorates) {
    let govCount = 0;
    const cityTargets: Array<{
      name: string;
      nameFr: string;
      nameAr: string;
      lat: number;
      lng: number;
    }> = [];
    const seenCities = new Set<string>();

    for (const city of gov.cities) {
      if (city.indexOnlyAliases) continue;
      const key = normalizeKey(city.name);
      if (seenCities.has(key)) continue;
      seenCities.add(key);
      cityTargets.push({
        name: city.name,
        nameFr: city.nameFr,
        nameAr: city.nameAr,
        lat: city.lat ?? gov.center[1],
        lng: city.lng ?? gov.center[0],
      });
    }

    if (cityTargets.length === 0) {
      cityTargets.push({
        name: gov.name,
        nameFr: gov.nameFr,
        nameAr: gov.nameAr,
        lat: gov.center[1],
        lng: gov.center[0],
      });
    }

    for (const city of cityTargets) {
      for (const kind of kinds) {
        if (maxPerGov !== undefined && govCount >= maxPerGov) break;
        if (totalLimit !== undefined && seeds.length >= totalLimit) break;

        const labelFr = kind === "cafe" ? "cafe" : "restaurant";
        const queryFr =
          normalizeKey(city.nameFr) === normalizeKey(gov.nameFr)
            ? `${labelFr} ${gov.nameFr} Tunisie`
            : `${labelFr} ${city.nameFr} ${gov.nameFr} Tunisie`;
        const urlFr = buildMapsSearchUrl(queryFr, city.lat, city.lng);

        if (!seenUrls.has(urlFr)) {
          seenUrls.add(urlFr);
          const seed: DiscoverySeed = {
            id: slugId(["seed", gov.code, city.name, kind, "fr"]),
            url: urlFr,
            name: `${kind === "cafe" ? "Cafés" : "Restaurants"} — ${city.name}, ${gov.name}`,
            governorate: gov.name,
            city: city.name,
            kind,
            source: "tunisia_geography",
            query: queryFr,
            latitude: city.lat,
            longitude: city.lng,
          };
          BatchInputItemSchema.parse(seed);
          seeds.push(seed);
          govCount += 1;
        }

        if (includeArabic) {
          if (maxPerGov !== undefined && govCount >= maxPerGov) break;
          if (totalLimit !== undefined && seeds.length >= totalLimit) break;
          const labelAr = kind === "cafe" ? "مقهى" : "مطعم";
          const queryAr =
            normalizeKey(city.nameAr) === normalizeKey(gov.nameAr)
              ? `${labelAr} ${gov.nameAr} تونس`
              : `${labelAr} ${city.nameAr} ${gov.nameAr} تونس`;
          const urlAr = buildMapsSearchUrl(queryAr, city.lat, city.lng);

          if (!seenUrls.has(urlAr)) {
            seenUrls.add(urlAr);
            const seedAr: DiscoverySeed = {
              id: slugId(["seed", gov.code, city.name, kind, "ar"]),
              url: urlAr,
              name: `${labelAr} — ${city.nameAr} (${gov.name})`,
              governorate: gov.name,
              city: city.name,
              kind,
              source: "tunisia_geography",
              query: queryAr,
              latitude: city.lat,
              longitude: city.lng,
            };
            BatchInputItemSchema.parse(seedAr);
            seeds.push(seedAr);
            govCount += 1;
          }
        }
      }
      if (maxPerGov !== undefined && govCount >= maxPerGov) break;
      if (totalLimit !== undefined && seeds.length >= totalLimit) break;
    }

    if (totalLimit !== undefined && seeds.length >= totalLimit) break;
  }

  return seeds;
}

function normalizeUrlCandidate(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?:\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return undefined;
}

function parseFiniteNumber(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim()) {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

/**
 * Transform external records (Vitrine 8-tuple `PlaceRow[]` or objects from
 * JSON/JSONL/CSV) into filtered, deduplicated Tunisia `DiscoverySeed[]`.
 */
export function discoverTunisiaSeedsFromRecords(
  records: readonly unknown[],
  options: DiscoveryOptions = {},
): DiscoverySeed[] {
  const governorates = resolveGovernorateFilter(options.governorate);
  const allowedGovNames = new Set(governorates.map((g) => g.name));
  const kindFilter = validateDiscoveryKind(options.kind);
  const totalLimit =
    typeof options.limit === "number" && options.limit > 0
      ? Math.floor(options.limit)
      : undefined;

  const seeds: DiscoverySeed[] = [];
  const seenUrls = new Set<string>();

  for (let i = 0; i < records.length; i++) {
    if (totalLimit !== undefined && seeds.length >= totalLimit) break;
    const raw = records[i];
    if (!raw) continue;

    let lat: number | undefined;
    let lon: number | undefined;
    let name = "";
    let website: string | undefined;
    let phone = "";
    let address = "";
    let instagram: string | undefined;
    let tiktok: string | undefined;
    let explicitUrl: string | undefined;
    let explicitGov: string | undefined;
    let explicitCity: string | undefined;
    let explicitKind: string | undefined;
    let category: string | undefined;
    let explicitId: string | undefined;
    let sourceTag: DiscoverySeed["source"] = "external_source";

    if (
      Array.isArray(raw) &&
      raw.length >= 8 &&
      typeof raw[0] === "number" &&
      typeof raw[1] === "number"
    ) {
      // Vitrine place-index 8-tuple: [lat, lon, name, website, phone, address, instagram, tiktok]
      lat = raw[0];
      lon = raw[1];
      name = typeof raw[2] === "string" ? raw[2].trim() : "";
      website = normalizeUrlCandidate(raw[3]);
      phone = typeof raw[4] === "string" ? raw[4].trim() : "";
      address = typeof raw[5] === "string" ? raw[5].trim() : "";
      instagram = normalizeUrlCandidate(raw[6]);
      tiktok = normalizeUrlCandidate(raw[7]);
      sourceTag = "place_index";
    } else if (typeof raw === "string") {
      explicitUrl = normalizeUrlCandidate(raw);
      if (!explicitUrl) continue;
      name = explicitUrl;
    } else if (typeof raw === "object") {
      const obj = raw as Record<string, unknown>;
      lat = parseFiniteNumber(obj.latitude ?? obj.lat);
      lon = parseFiniteNumber(obj.longitude ?? obj.lon ?? obj.lng);
      name = typeof obj.name === "string" ? obj.name.trim() : "";
      website = normalizeUrlCandidate(obj.website ?? obj.website_url);
      phone = typeof obj.phone === "string" ? obj.phone.trim() : "";
      address = typeof obj.address === "string" ? obj.address.trim() : "";
      instagram = normalizeUrlCandidate(obj.instagram ?? obj.instagram_url);
      tiktok = normalizeUrlCandidate(obj.tiktok ?? obj.tiktok_url);
      explicitUrl = normalizeUrlCandidate(obj.url ?? obj.sourceUrl ?? obj.canonicalUrl);
      explicitGov = typeof obj.governorate === "string" ? obj.governorate.trim() : undefined;
      explicitCity = typeof obj.city === "string" ? obj.city.trim() : undefined;
      explicitKind = typeof obj.kind === "string" ? obj.kind.trim() : undefined;
      category = typeof obj.category === "string" ? obj.category.trim() : undefined;
      explicitId = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : undefined;
    } else {
      continue;
    }

    // Filter out non-Tunisia coordinates immediately
    if (lat !== undefined && lon !== undefined && !isInTunisiaBbox(lat, lon)) {
      continue;
    }

    // Resolve governorate & city
    const detected = detectTunisiaLocation({
      address,
      text: `${explicitGov ?? ""} ${explicitCity ?? ""} ${name}`.trim(),
      latitude: lat,
      longitude: lon,
    });

    let canonicalGov: string | null = detected.governorate;
    if (!canonicalGov && explicitGov) {
      try {
        const resolved = resolveGovernorateFilter(explicitGov);
        if (resolved.length === 1) canonicalGov = resolved[0].name;
      } catch {
        // Ignore unmapped governorate string on individual external row
      }
    }

    if (!canonicalGov || !allowedGovNames.has(canonicalGov)) {
      continue;
    }

    const kind = inferVenueKind(name, category, explicitKind);
    if (kindFilter !== "all" && kind !== kindFilter) {
      continue;
    }

    // Choose target URL: explicit URL -> IG -> TikTok -> website -> synthesized Google Maps search URL
    const searchQuery = [name, address || explicitCity || detected.city || canonicalGov, "Tunisia"]
      .filter(Boolean)
      .join(", ");
    const targetUrl =
      explicitUrl ??
      instagram ??
      tiktok ??
      website ??
      buildMapsSearchUrl(searchQuery, lat, lon);

    if (seenUrls.has(targetUrl)) continue;
    seenUrls.add(targetUrl);

    const city = explicitCity || detected.city || undefined;
    const seed: DiscoverySeed = {
      id:
        explicitId ??
        slugId([
          "ext",
          canonicalGov,
          name || `row-${i + 1}`,
          String(i + 1),
        ]),
      url: targetUrl,
      name: name || targetUrl,
      governorate: canonicalGov,
      ...(city ? { city } : {}),
      kind,
      ...(website ? { website } : {}),
      source: sourceTag,
      ...(lat !== undefined ? { latitude: lat } : {}),
      ...(lon !== undefined ? { longitude: lon } : {}),
      ...(phone ? { phone } : {}),
      ...(address ? { address } : {}),
    };
    BatchInputItemSchema.parse(seed);
    seeds.push(seed);
  }

  return seeds;
}

function parseSimpleRfc4180Csv(content: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const cleaned = content.replace(/^\uFEFF/, "");

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\r") {
      if (cleaned[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const nonEmpty = rows.filter((r) => r.some((cell) => cell.trim().length > 0));
  if (nonEmpty.length < 2) return [];

  const headers = nonEmpty[0].map((h) => h.trim().toLowerCase());
  const out: Array<Record<string, string>> = [];
  for (let i = 1; i < nonEmpty.length; i++) {
    const record: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      record[headers[j]] = (nonEmpty[i][j] ?? "").trim();
    }
    out.push(record);
  }
  return out;
}

/**
 * Node-capable discovery entry point: loads external `--source` (`.json`, `.jsonl`,
 * `.csv`, `.txt`, or `lib/vitrine-place-index.json`) when specified, or generates
 * nationwide 24-governorate seeds from `TUNISIA_GOVERNORATES`.
 */
export async function discoverTunisiaSeedsFromSource(
  options: DiscoverySourceOptions = {},
): Promise<DiscoverySeed[]> {
  // Always validate governorate & kind upfront (fail fast on unknown governorate e.g. "Atlantis")
  resolveGovernorateFilter(options.governorate);
  validateDiscoveryKind(options.kind);

  if (!options.sourcePath) {
    return discoverTunisiaSeeds(options);
  }

  const fsPromises = await loadNodeFsPromises();
  const pathMod = await loadNodePath();
  const content = (await fsPromises.readFile(options.sourcePath, "utf8")).replace(
    /^\uFEFF/,
    "",
  );
  const ext = pathMod.extname(options.sourcePath).toLowerCase();

  let records: unknown[] = [];
  if (ext === ".json") {
    const parsed = JSON.parse(content) as unknown;
    if (Array.isArray(parsed)) {
      records = parsed;
    } else if (
      parsed &&
      typeof parsed === "object" &&
      Array.isArray((parsed as { rows?: unknown[] }).rows)
    ) {
      records = (parsed as { rows: unknown[] }).rows;
    } else if (
      parsed &&
      typeof parsed === "object" &&
      Array.isArray((parsed as { venues?: unknown[] }).venues)
    ) {
      records = (parsed as { venues: unknown[] }).venues;
    }
  } else if (ext === ".jsonl" || ext === ".ndjson") {
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      try {
        records.push(JSON.parse(line) as unknown);
      } catch {
        // Ignore malformed source line during discovery
      }
    }
  } else if (ext === ".csv") {
    records = parseSimpleRfc4180Csv(content);
  } else {
    records = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("#"));
  }

  return discoverTunisiaSeedsFromRecords(records, options);
}

export function formatDiscoverySeedsJsonl(
  seeds: readonly DiscoverySeed[],
): string {
  if (seeds.length === 0) return "";
  return seeds.map((s) => JSON.stringify(s)).join("\n") + "\n";
}

export async function writeDiscoverySeedsFile(
  seeds: readonly DiscoverySeed[],
  outPath: string,
): Promise<void> {
  const fsPromises = await loadNodeFsPromises();
  const pathMod = await loadNodePath();
  const resolved = pathMod.resolve(outPath);
  await fsPromises.mkdir(pathMod.dirname(resolved), { recursive: true });
  const tmpPath = `${resolved}.${process.pid}.${Date.now()}.tmp`;
  await fsPromises.writeFile(tmpPath, formatDiscoverySeedsJsonl(seeds), "utf8");
  await fsPromises.rename(tmpPath, resolved);
}
