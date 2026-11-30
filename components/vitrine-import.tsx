"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type {
  ExtractedVenue,
  ExtractionDiagnostic,
  MenuVariant,
  VenueLanguage,
} from "../lib/schema/venue-ingestion";
import { detectLanguage } from "../lib/tunisia/normalize";
import { optionsCurrency } from "../lib/vitrine";
import { layouts, type Layout } from "../lib/vitrine-design";
import type { ProfilePreview, PublicListing } from "../lib/vitrine-listing-data";
import type { MapsEvidence } from "../lib/vitrine-maps-data";
import {
  MAX_MENU_DRAFT_ROWS,
  formatMenuRows,
  parseMenuRows,
  type MenuDraftRow,
} from "../lib/vitrine-menu-import";
import { inspectSource, type SourcePreview } from "../lib/vitrine-source";
import { readStructuredBusiness } from "../lib/vitrine-structured-import";
import type { WebsiteImport } from "../lib/vitrine-website-data";
import { DraftWebsitePreview } from "./vitrine-draft-preview";
import { preparePhoto, submitJson } from "./vitrine-forms";
import {
  MenuDraftEditor,
  menuVariantRowKey,
  recognizeMenu,
  scanMapsGallery,
} from "./vitrine-menu-draft";
import { Brand, Icon } from "./vitrine-ui";

type BusinessType = "restaurant" | "cafe";
const MAX_DRAFT_TEXT_CHARS = 120_000;
const sample = "/setup?source=https%3A%2F%2Fmaps.app.goo.gl%2FfGzBi6KDHVRtqg7e8";

type SourcePreviewResponse = {
  ok?: boolean;
  source?: SourcePreview;
  preview?: SourcePreview;
  venue?: ExtractedVenue | null;
  diagnostics?: ExtractionDiagnostic[];
  attemptedStrategies?: string[];
  website?: WebsiteImport;
  websiteError?: string;
  error?: string;
  listing?: PublicListing | null;
  profile?: ProfilePreview | null;
  maps?: MapsEvidence;
};

const DIAGNOSTIC_HINTS: Record<string, string> = {
  instagram_auth_wall:
    "Instagram requires sign-in to view this profile directly. Paste a specific Instagram post/reel link (/p/... or /reel/...), your Google Maps link, or your official website below.",
  tiktok_challenge:
    "TikTok requested a browser verification check. Try a direct TikTok video/photo URL or add your website/menu photo below.",
  robots_disallowed:
    "This website restricts automated reading (robots.txt). You can paste your menu or upload a menu photo below.",
  ssrf_blocked:
    "That link points to a private or blocked address and cannot be fetched.",
  dns_rebind_blocked:
    "That hostname resolved to a private address and cannot be fetched.",
  unresolved_short_link:
    "This short link could not be expanded automatically. Open it in Google Maps and paste the full URL.",
  timeout:
    "The source took too long to respond. Retry the lookup or upload a menu photo.",
  vision_timeout:
    "The menu reader took too long to respond. Retry the lookup or upload a menu photo.",
  not_found:
    "This listing or page was not found (404). Check the URL and try again.",
  ocr_unavailable_in_worker:
    "Photo OCR runs in your browser or batch CLI — upload a menu photo below to scan it directly.",
  pdf_parse_failed:
    "The menu PDF could not be read automatically. Upload a clear screenshot or paste the dishes below.",
  http_429_rate_limited:
    "Google Maps temporarily rate-limited automated lookups from this server. Paste your official website, Instagram/TikTok link, or upload a menu photo below — or enter your details manually.",
  maps_rate_limited_osm_fallback:
    "Google Maps rate-limited this server, so business details were imported from OpenStreetMap. Add your website, Instagram, or a menu photo to import your menu.",
  maps_rate_limited_overture_fallback:
    "Google Maps rate-limited this server, so business details were matched from the Overture Maps directory.",
  maps_rate_limited_partial_fallback:
    "Google Maps rate-limited this server, so basic name and location were read from the link. Add your phone, website, or menu photo below.",
};

function humanizeDiagnostic(diag: ExtractionDiagnostic): string {
  if (diag.hint && diag.hint.trim()) return diag.hint.trim();
  return DIAGNOSTIC_HINTS[diag.code] || diag.message;
}

function safeExternalHref(raw: string | undefined | null): string {
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
    return "";
  } catch {
    return "";
  }
}

function inspect(input: string) {
  if (!input.trim()) return { preview: null, error: "" };
  try {
    return { preview: inspectSource(input), error: "" };
  } catch (error) {
    return { preview: null, error: (error as Error).message };
  }
}

function getSignInUrl(entry: string, values: Record<string, string>) {
  const signIn = new URL(entry, "https://app.local");
  signIn.searchParams.set("return_to", `/setup?${new URLSearchParams(values)}`);
  return signIn.pathname + signIn.search;
}

export function BusinessImport({
  initialSource,
  initialName,
  initialAddress,
  initialPhone,
  initialDescription,
  initialCurrency,
  initialWebsite,
  initialKind,
  initialView,
  initialLayout,
  restore,
  signedIn,
  signInPath,
}: {
  initialSource: string;
  initialName: string;
  initialAddress?: string;
  initialPhone?: string;
  initialDescription?: string;
  initialCurrency?: string;
  initialWebsite?: string;
  initialKind: BusinessType;
  initialView: boolean;
  initialLayout?: Layout;
  restore: string;
  signedIn: boolean;
  signInPath: string;
}) {
  const [websiteInput, setWebsiteInput] = useState(initialWebsite ?? "");
  const [discovered, setDiscovered] = useState<WebsiteImport | null>(null);
  const [liveMaps, setMapsEvidence] = useState<MapsEvidence | null>(null);
  const [listing, setListing] = useState<PublicListing | null>(null);
  const [profile, setProfile] = useState<ProfilePreview | null>(null);
  const [extractedVenue, setExtractedVenue] = useState<ExtractedVenue | null>(null);
  const [diagnostics, setDiagnostics] = useState<ExtractionDiagnostic[]>([]);
  const [attemptedStrategies, setAttemptedStrategies] = useState<string[]>([]);
  const [discoveryError, setDiscoveryError] = useState("");
  const [galleryStatus, setGalleryStatus] = useState("");
  const [readingMenu, setReadingMenu] = useState(false);
  const [currency, setCurrency] = useState(initialCurrency ?? "TND");
  const [language, setLanguage] = useState<VenueLanguage>("fr");
  const [source, setSource] = useState(initialSource);
  const [result, setResult] = useState(() => inspect(initialSource));
  const [name, setName] = useState(initialName || result.preview?.name || "");
  const [address, setAddress] = useState(initialAddress ?? result.preview?.address ?? "");
  const [kind, setKind] = useState<BusinessType>(initialKind);
  const [phone, setPhone] = useState(initialPhone ?? "");
  const [description, setDescription] = useState(initialDescription ?? "");
  const [structuredNotice, showStructuredNotice] = useState("");
  const [photo, setPhoto] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [menuText, setMenuText] = useState("");
  const [variantsByRow, setVariantsByRow] = useState<Record<string, MenuVariant[]>>({});
  const [menuBusy, setMenuBusy] = useState(false);
  const [chosenLayout, setLayout] = useState(initialLayout);
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [full, setFull] = useState(initialView);
  const [resolving, setResolving] = useState(Boolean(result.preview));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const descriptionReviewed = useRef(initialDescription !== undefined);
  const menuEdited = useRef(false);
  const reviewed = useRef(Boolean(initialName));
  const addressReviewed = useRef(initialAddress !== undefined);
  const phoneReviewed = useRef(initialPhone !== undefined);
  const kindReviewed = useRef(false);
  const languageReviewed = useRef(false);
  const lookup = useRef<AbortController | null>(null);

  const apply = useCallback((preview: SourcePreview) => {
    setResult({ preview, error: "" });
    if (!reviewed.current) setName(preview.name || "");
    if (!addressReviewed.current) setAddress(preview.address ?? "");
  }, []);

  const expand = useCallback(
    async (preview: SourcePreview, businessWebsite = "") => {
      lookup.current?.abort();
      const request = new AbortController();
      lookup.current = request;
      setDiscoveryError("");
      setReadingMenu(false);
      setGalleryStatus("");
      setResolving(true);
      try {
        const response = await fetch("/api/source-preview", {
          method: "POST",
          signal: request.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source: preview.url, website: businessWebsite }),
        });
        const data = (await response.json()) as SourcePreviewResponse;
        if (request.signal.aborted) return;
        if (!response.ok) {
          if (Array.isArray(data.diagnostics)) setDiagnostics(data.diagnostics);
          if (Array.isArray(data.attemptedStrategies)) {
            setAttemptedStrategies(data.attemptedStrategies);
          }
          throw new Error(data.error || "Link lookup failed.");
        }

        const nextPreview = data.preview ?? data.source;
        if (nextPreview) apply(nextPreview);

        const venue = data.venue ?? null;
        const nextDiags = data.diagnostics ?? venue?.diagnostics ?? [];
        setExtractedVenue(venue);
        setDiagnostics(nextDiags);
        setAttemptedStrategies(data.attemptedStrategies ?? []);
        setListing(data.listing ?? null);
        setMapsEvidence(data.maps ?? null);
        setProfile(data.profile ?? null);

        const sourceName =
          venue?.name || data.maps?.name || data.profile?.name || data.listing?.name;
        const sourceAddress =
          venue?.address || data.maps?.address || data.listing?.address;
        const sourcePhone =
          venue?.phone || data.maps?.phone || data.listing?.phone;
        const sourceDescription =
          venue?.description || data.website?.description;

        if (!reviewed.current && sourceName) setName(sourceName);
        if (!addressReviewed.current && sourceAddress) setAddress(sourceAddress);
        if (!phoneReviewed.current && sourcePhone) setPhone(sourcePhone);
        if (!descriptionReviewed.current && sourceDescription) {
          setDescription(sourceDescription);
        }
        if (!kindReviewed.current && venue?.kind) {
          setKind(venue.kind);
        }
        if (venue?.currency || data.website?.currency) {
          setCurrency(venue?.currency || data.website?.currency || "TND");
        }
        if (!languageReviewed.current) {
          const detectedLang =
            venue?.language ??
            detectLanguage(
              [sourceName, sourceDescription, sourceAddress]
                .filter(Boolean)
                .join(" "),
            );
          setLanguage(detectedLang);
        }

        setDiscoveryError(data.websiteError ?? "");

        let menuAvailable = false;
        if (!menuEdited.current && venue && venue.menu.length > 0) {
          const rows: MenuDraftRow[] = venue.menu
            .slice(0, MAX_MENU_DRAFT_ROWS)
            .map((item) => ({
              name: item.name,
              category: item.category || "Menu",
              details: item.details ?? "",
              price: item.priceMillimes ?? 0,
              ...(item.priceText ? { priceText: item.priceText } : {}),
              ...(item.variants?.length ? { variants: item.variants } : {}),
            }));
          const nextVariants: Record<string, MenuVariant[]> = {};
          for (const row of rows) {
            if (row.variants?.length) {
              nextVariants[menuVariantRowKey(row.name, row.category)] = row.variants;
            }
          }
          setVariantsByRow(nextVariants);
          setMenuText(formatMenuRows(rows).slice(0, MAX_DRAFT_TEXT_CHARS));
          menuAvailable = true;
        }

        if (data.website) {
          const record = data.website;
          const { menuImage, ...sourceRecord } = record;
          setDiscovered(sourceRecord);
          if (!reviewed.current && record.name && !sourceName) setName(record.name);
          if (!addressReviewed.current && record.address && !sourceAddress) {
            setAddress(record.address);
          }
          if (!phoneReviewed.current && record.phone && !sourcePhone) {
            setPhone(record.phone);
          }
          if (!descriptionReviewed.current && record.description && !sourceDescription) {
            setDescription(record.description);
          }
          if (!menuEdited.current && !menuAvailable && record.menu.length) {
            const nextVariants: Record<string, MenuVariant[]> = {};
            for (const row of record.menu) {
              if (row.variants?.length) {
                nextVariants[menuVariantRowKey(row.name, row.category)] = row.variants;
              }
            }
            setVariantsByRow(nextVariants);
            setMenuText(formatMenuRows(record.menu).slice(0, MAX_DRAFT_TEXT_CHARS));
            setCurrency(record.currency);
            menuAvailable = true;
          } else if (!menuEdited.current && !menuAvailable && menuImage) {
            setReadingMenu(true);
            try {
              const binary = Uint8Array.from(atob(menuImage.data), (ch) => ch.charCodeAt(0));
              const menuFile = new File([binary], "source-menu", { type: menuImage.type });
              const ocrResult = await recognizeMenu(menuFile, () => {});
              if (request.signal.aborted || menuEdited.current) return;
              if (ocrResult.rows.length) {
                menuAvailable = true;
                setDiscovered({ ...sourceRecord, menu: ocrResult.rows });
                setMenuText(formatMenuRows(ocrResult.rows).slice(0, MAX_DRAFT_TEXT_CHARS));
                const explicit = /£|\bGBP\b/i.test(ocrResult.text)
                  ? "GBP"
                  : /€|\bEUR\b/i.test(ocrResult.text)
                    ? "EUR"
                    : /\b(TND|DT)\b/i.test(ocrResult.text)
                      ? "TND"
                      : "";
                if (explicit || sourceRecord.currency) {
                  setCurrency(explicit || sourceRecord.currency);
                }
                showStructuredNotice(
                  "Prices were read from a menu image. Check each row against the source before saving.",
                );
              } else {
                setDiscoveryError(
                  "A menu image was found, but the prices could not be read. Open the source menu or upload a clearer image.",
                );
              }
            } catch {
              if (!request.signal.aborted) {
                setDiscoveryError(
                  "Could not read the source menu image. Upload a clear photo or add the dishes.",
                );
              }
            } finally {
              if (!request.signal.aborted) setReadingMenu(false);
            }
          }
        }

        const maps = data.maps;
        if (
          !menuEdited.current &&
          maps?.gallery?.length &&
          !menuAvailable &&
          !data.website?.menuPages?.length
        ) {
          setReadingMenu(true);
          const pages: string[] = [];
          let galleryCurrency = "";
          const found = new Map<string, ReturnType<typeof parseMenuRows>["rows"][number]>();
          try {
            const readable = await scanMapsGallery(
              maps.gallery,
              request.signal,
              /tunisia|tunisie|tunis/i.test(maps.address || venue?.governorate || ""),
              (rows, url, curr) => {
                if (request.signal.aborted || menuEdited.current) return;
                if (curr && galleryCurrency && galleryCurrency !== curr) return;
                if (curr) galleryCurrency = curr;
                pages.push(url);
                for (const row of rows) {
                  const key = row.name.normalize("NFKC").toLowerCase() + "|" + row.price;
                  if (!found.has(key) && found.size < MAX_MENU_DRAFT_ROWS) {
                    found.set(key, row);
                  }
                }
                const menu = [...found.values()];
                setDiscovered({
                  source: maps.source,
                  name: maps.name,
                  address: maps.address,
                  phone: maps.phone,
                  description: "",
                  photos: [],
                  reviews: [],
                  reviewUrl: "",
                  ...data.website,
                  menuUrl: pages[0],
                  menuPages: [...pages],
                  currency: galleryCurrency || "TND",
                  menu,
                });
                setMenuText(formatMenuRows(menu).slice(0, MAX_DRAFT_TEXT_CHARS));
                if (curr) setCurrency(curr);
                setDiscoveryError("");
                showStructuredNotice(
                  menu.length
                    ? "Read from Google Maps photos. Check the dish names and prices against the originals before publishing."
                    : "Menu photo found. Prices need review.",
                );
              },
              (index) =>
                setGalleryStatus(
                  `Checking photo ${index} of ${maps.gallery!.length} available${maps.galleryTotal && maps.galleryTotal > maps.gallery!.length ? ` (${maps.galleryTotal} listed on Maps)` : ""}…`,
                ),
            );
            if (!request.signal.aborted && !menuEdited.current && !pages.length) {
              setDiscoveryError(
                readable
                  ? `Read ${readable} of ${maps.gallery.length} available photos. No dish and price pairs could be confirmed.`
                  : "The menu reader could not open any gallery photos. Retry the import.",
              );
            }
          } catch {
            if (!request.signal.aborted && !found.size) {
              setDiscoveryError(
                "The gallery could not be read. Add a menu link or upload a menu photo.",
              );
            }
          } finally {
            if (!request.signal.aborted) setReadingMenu(false);
          }
        }
      } catch (error) {
        if (!request.signal.aborted) {
          apply(preview);
          setDiscoveryError(error instanceof Error ? error.message : "Link lookup failed.");
        }
      } finally {
        if (!request.signal.aborted) setResolving(false);
      }
    },
    [apply],
  );

  useEffect(() => {
    const initial = inspect(initialSource).preview;
    if (initial) {
      const timer = window.setTimeout(() => {
        void expand(initial, initialWebsite ?? "");
      }, 0);
      return () => {
        window.clearTimeout(timer);
        lookup.current?.abort();
      };
    }
    return () => lookup.current?.abort();
  }, [initialSource, initialWebsite, expand]);

  useEffect(() => {
    if (!restore) return;
    const timer = window.setTimeout(() => {
      try {
        const draft = JSON.parse(
          sessionStorage.getItem("vitrine:draft:" + restore) ?? "null",
        ) as { photo?: string; menu?: string } | null;
        if (typeof draft?.photo === "string") setPhoto(draft.photo.slice(0, 480000));
        if (typeof draft?.menu === "string") {
          menuEdited.current = true;
          setMenuText(draft.menu.slice(0, MAX_DRAFT_TEXT_CHARS));
        }
      } catch {}
    }, 0);
    return () => window.clearTimeout(timer);
  }, [restore]);

  function handleUseLink() {
    lookup.current?.abort();
    setMessage("");
    setResolving(false);
    const found = inspect(source);
    if (!found.preview) {
      setResult({ preview: null, error: found.error || "Paste a business link first." });
      return;
    }
    apply(found.preview);
    void expand(found.preview);
  }

  const current = result.preview ?? inspect(source).preview;
  const menuPages = discovered?.menuPages;
  const mapsEvidence = liveMaps;
  const layout =
    chosenLayout ??
    (discovered?.photos.length || mapsEvidence?.photos.length || extractedVenue?.photos.length
      ? "bistro"
      : "courtyard");
  const parsed = parseMenuRows(menuText);
  const canSave =
    name.trim().length >= 2 &&
    (!source.trim() || Boolean(current)) &&
    !resolving &&
    !menuBusy &&
    !photoBusy &&
    !parsed.skipped.length &&
    /^[+\d().\s-]*$/.test(phone.trim());
  const values = {
    source: current?.url ?? "",
    name: name.trim(),
    address: address.trim(),
    phone: phone.trim(),
    description: description.trim(),
    kind,
    layout,
    currency,
    website: websiteInput.trim(),
  };

  async function importBusinessFile(file: File) {
    if (file.size > 1_000_000) {
      throw new Error("Choose a JSON or JSON-LD file under 1 MB.");
    }
    const imported = readStructuredBusiness(await file.text(), name);
    const received = [];
    if (imported.name && !name.trim()) {
      setName(imported.name);
      reviewed.current = true;
      received.push("name");
    }
    if (imported.address && !address.trim()) {
      setAddress(imported.address);
      addressReviewed.current = true;
      received.push("address");
    }
    if (imported.phone && !phone.trim()) {
      setPhone(imported.phone);
      phoneReviewed.current = true;
      received.push("phone");
    }
    if (imported.description && !description.trim()) {
      setDescription(imported.description);
      descriptionReviewed.current = true;
      received.push("description");
    }
    if (imported.kind && !initialSource) setKind(imported.kind);
    if (imported.menu.length) {
      const existing = new Set(
        parsed.rows.map((row) => JSON.stringify([row.category, row.name, row.price])),
      );
      const fresh = imported.menu
        .filter((row) => !existing.has(JSON.stringify([row.category, row.name, row.price])))
        .slice(0, Math.max(0, MAX_MENU_DRAFT_ROWS - parsed.rows.length));
      const next = [menuText.trimEnd(), formatMenuRows(fresh)]
        .filter(Boolean)
        .join("\n");
      if (next.length > MAX_DRAFT_TEXT_CHARS) {
        throw new Error("This menu exceeds the draft limit. Import a smaller menu.");
      }
      if (fresh.length) {
        menuEdited.current = true;
        setMenuText(next);
        received.push(`${fresh.length} menu ${fresh.length === 1 ? "item" : "items"}`);
      }
    }
    const report = received.length
      ? `Added ${received.join(", ")}. Review the draft before saving.`
      : "This file did not add any new details.";
    showStructuredNotice(
      report +
        (imported.excluded
          ? ` Skipped ${imported.excluded} menu entries with missing or non-TND prices.`
          : ""),
    );
  }

  function viewWebsite(next: boolean) {
    setFull(next);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("view", "website");
    else url.searchParams.delete("view");
    if (source.trim()) url.searchParams.set("source", current?.url ?? source.trim());
    else url.searchParams.delete("source");
    if (chosenLayout) url.searchParams.set("look", chosenLayout);
    if (websiteInput.trim()) url.searchParams.set("website", websiteInput.trim());
    else url.searchParams.delete("website");
    url.hash = "";
    window.history.replaceState(window.history.state, "", url);
    window.scrollTo(0, 0);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!signedIn || saving || !canSave) return;
    setSaving(true);
    setMessage("");
    try {
      const enrichedMenuItems = parsed.rows.map((row, index) => {
        const key = menuVariantRowKey(row.name, row.category);
        const variants = variantsByRow[key] ?? row.variants;
        return {
          ...row,
          ...(variants?.length ? { variants } : {}),
          sortOrder: index,
        };
      });

      const coverPhoto =
        photo ||
        safeExternalHref(extractedVenue?.photos?.[0]) ||
        "";

      const created = await submitJson<{ slug: string }>("/api/workspace", {
        ...values,
        action: "create",
        photo: coverPhoto,
        language,
        menuItems: enrichedMenuItems,
        ...(extractedVenue
          ? {
              latitude: extractedVenue.latitude,
              longitude: extractedVenue.longitude,
              governorate: extractedVenue.governorate,
              city: extractedVenue.city,
              placeId: extractedVenue.placeId,
              mapsCid: extractedVenue.cid,
              mapsFtid: extractedVenue.featureId,
              websiteUrl: safeExternalHref(extractedVenue.socialLinks.website) || undefined,
              instagramUrl: safeExternalHref(extractedVenue.socialLinks.instagram) || undefined,
              tiktokUrl: safeExternalHref(extractedVenue.socialLinks.tiktok) || undefined,
              facebookUrl: safeExternalHref(extractedVenue.socialLinks.facebook) || undefined,
              rating: extractedVenue.rating,
              reviewCount: extractedVenue.reviewCount,
              hours: extractedVenue.hours,
              dedupeKey: extractedVenue.dedupeKeys[0],
            }
          : {}),
      });
      if (restore) {
        try {
          sessionStorage.removeItem("vitrine:draft:" + restore);
        } catch {}
      }
      window.location.assign(
        `/dashboard?site=${encodeURIComponent(created.slug)}&tab=website`,
      );
    } catch (error) {
      setMessage((error as Error).message);
      setSaving(false);
    }
  }

  const selectLayout = (
    <label className="preview-look">
      <span>Layout</span>
      <select
        value={layout}
        onChange={(event) => {
          const selected = layouts.find((item) => item.id === event.target.value);
          if (!selected) return;
          setLayout(selected.id);
          const url = new URL(window.location.href);
          url.searchParams.set("look", selected.id);
          window.history.replaceState(window.history.state, "", url);
        }}
      >
        {layouts.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
    </label>
  );
  const imported = result.preview;
  const website = (
    <DraftWebsitePreview
      name={name.trim() || (kind === "restaurant" ? "Your restaurant" : "Your café")}
      address={address.trim()}
      phone={phone.trim()}
      description={description.trim()}
      photo={photo}
      menu={parsed.rows}
      reference={null}
      source={current}
      sourcedMenu={false}
      currency={currency}
      discovered={discovered}
      mapsEvidence={mapsEvidence}
      layout={layout}
      compact={!full}
    />
  );

  const showPreview = Boolean(name.trim());
  const missingFields = [
    !address.trim() && "address",
    !phone.trim() && "phone",
    !parsed.rows.length && "menu",
  ].filter(Boolean);

  const extractedSocialLinks = [
    { label: "Website", url: safeExternalHref(extractedVenue?.socialLinks.website) },
    { label: "Instagram", url: safeExternalHref(extractedVenue?.socialLinks.instagram) },
    { label: "TikTok", url: safeExternalHref(extractedVenue?.socialLinks.tiktok) },
    { label: "Facebook", url: safeExternalHref(extractedVenue?.socialLinks.facebook) },
    { label: "Link-in-Bio", url: safeExternalHref(extractedVenue?.socialLinks.linkinbio) },
    { label: "WhatsApp", url: safeExternalHref(extractedVenue?.socialLinks.whatsapp) },
    { label: "Menu URL", url: safeExternalHref(extractedVenue?.menuUrl) },
  ].filter((entry) => Boolean(entry.url));

  const actionableDiagnostics = diagnostics.filter(
    (d) =>
      d.code in DIAGNOSTIC_HINTS ||
      (!d.recoverable && d.message) ||
      Boolean(d.hint),
  );

  const locationSummary = extractedVenue
    ? [extractedVenue.city, extractedVenue.governorate].filter(Boolean).join(", ")
    : "";

  if (full) {
    return (
      <section className="full-draft" aria-label="Website preview">
        <div className="preview-toolbar">
          <div className="preview-toolbar-leading">
            <Brand small />
            <span>
              {readingMenu
                ? galleryStatus || "Reading the menu image…"
                : resolving
                  ? "Checking the link…"
                  : "Website preview"}
            </span>
          </div>
          <div className="preview-toolbar-controls">
            {selectLayout}
            <div className="preview-devices" aria-label="Preview size">
              <button
                type="button"
                aria-pressed={device === "desktop"}
                onClick={() => setDevice("desktop")}
              >
                Desktop
              </button>
              <button
                type="button"
                aria-pressed={device === "phone"}
                onClick={() => setDevice("phone")}
              >
                Phone
              </button>
            </div>
            <button
              type="button"
              className="button button-primary"
              onClick={() => viewWebsite(false)}
            >
              Edit draft
            </button>
          </div>
        </div>
        {(result.error || discoveryError) && (
          <p className="form-error" role="alert">
            {result.error || discoveryError}
          </p>
        )}
        <div className={`preview-viewport preview-viewport-${device}`}>
          {showPreview ? (
            website
          ) : (
            <div className="import-placeholder">
              <h2>
                {resolving ? "Opening your business link…" : "Add a business name to start"}
              </h2>
              {!resolving && (
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => viewWebsite(false)}
                >
                  Back to editor
                </button>
              )}
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <div className="import-layout">
      <form className="panel setup-form import-form" onSubmit={save}>
        <div className="import-link-block">
          <label htmlFor="profile-link">
            Business profile link <small>Optional</small>
          </label>
          <div className="import-link-field">
            <input
              id="profile-link"
              type="text"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="Paste Google Maps, Instagram, TikTok, or website link"
              value={source}
              maxLength={2048}
              aria-invalid={Boolean(result.error)}
              onChange={(event) => {
                lookup.current?.abort();
                setResolving(false);
                setReadingMenu(false);
                setSource(event.target.value);
                setResult({ preview: null, error: "" });
                setDiscovered(null);
                setMapsEvidence(null);
                setListing(null);
                setProfile(null);
                setExtractedVenue(null);
                setDiagnostics([]);
                setAttemptedStrategies([]);
                setVariantsByRow({});
                setDiscoveryError("");
                setWebsiteInput("");
                setMessage("");
                if (!reviewed.current) setName("");
                if (!addressReviewed.current) setAddress("");
                if (!phoneReviewed.current) setPhone("");
                if (!descriptionReviewed.current) setDescription("");
                showStructuredNotice("");
                if (!menuEdited.current) setMenuText("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleUseLink();
                }
              }}
            />
            <button
              type="button"
              className="button button-neutral"
              onClick={handleUseLink}
              disabled={resolving || saving}
            >
              {resolving ? "Checking…" : "Use link"}
            </button>
          </div>
          {result.error && (
            <p className="form-error" role="alert">
              {result.error}
            </p>
          )}
          {resolving && (
            <p className="form-help" role="status">
              {readingMenu
                ? galleryStatus || "Reading the menu image…"
                : "Checking the business link…"}
            </p>
          )}
          {imported && !resolving && (
            <div className="import-source-result" role="status">
              <Icon
                name={
                  imported.platform === "Google Maps"
                    ? "pin"
                    : imported.platform === "Instagram"
                      ? "instagram"
                      : imported.platform === "TikTok"
                        ? "music"
                        : "link"
                }
              />
              <p>
                <strong>
                  {mapsEvidence
                    ? "Google Maps listing read"
                    : discovered
                      ? "Business website read"
                      : extractedVenue
                        ? `${imported.platform} details read`
                        : profile
                          ? "Profile found"
                          : listing
                            ? "Business listing matched"
                            : imported.short
                              ? "Link saved"
                              : "Business link recognized"}
                </strong>
                <span>
                  {extractedVenue
                    ? [
                        parsed.rows.length
                          ? `${parsed.rows.length} menu ${parsed.rows.length === 1 ? "item" : "items"}`
                          : "No priced menu found",
                        locationSummary || null,
                        extractedVenue.rating != null
                          ? `★ ${extractedVenue.rating.toFixed(1)}${extractedVenue.reviewCount ? ` (${extractedVenue.reviewCount})` : ""}`
                          : null,
                        extractedVenue.language.toUpperCase(),
                        extractedVenue.hours?.length
                          ? `${extractedVenue.hours.length} hours`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : mapsEvidence
                      ? `${discovered?.menu.length ? `${discovered.menu.length} priced items` : menuPages?.length ? "Photographed menu found" : "No priced menu found"} · ${mapsEvidence.photos.length} Maps photos · ${mapsEvidence.reviews.length} Maps review excerpts`
                      : discovered
                        ? `${discovered.menu.length} priced items · ${discovered.photos.length} photos · ${discovered.reviews.length} review excerpts`
                        : profile
                          ? `${profile.name} · @${profile.handle}`
                          : listing
                            ? [listing.name, listing.address].filter(Boolean).join(" · ")
                            : imported.short
                              ? "If the share link does not open, use the full listing URL or enter the business name."
                              : missingFields.length
                                ? `Still needed: ${missingFields.join(", ")}. Add them below.`
                                : "Review your details before saving."}
                </span>
              </p>
              <a
                href={imported.url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${imported.platform} link (new tab)`}
              >
                Open
              </a>
            </div>
          )}
          {extractedSocialLinks.length > 0 && !resolving && (
            <div className="import-source-links" aria-label="Discovered business links">
              {extractedSocialLinks.map((entry) => (
                <a
                  key={`${entry.label}-${entry.url}`}
                  href={entry.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {entry.label}
                </a>
              ))}
            </div>
          )}
          {listing && !extractedSocialLinks.length && (
            <div className="import-source-links" aria-label="Matched business sources">
              {listing.instagram && imported?.platform !== "Instagram" && (
                <a href={listing.instagram} target="_blank" rel="noreferrer">
                  Instagram
                </a>
              )}
              {listing.tiktok && imported?.platform !== "TikTok" && (
                <a href={listing.tiktok} target="_blank" rel="noreferrer">
                  TikTok
                </a>
              )}
              {discovered && (
                <a href={discovered.source} target="_blank" rel="noreferrer">
                  Business website
                </a>
              )}
              <a href={listing.source} target="_blank" rel="noreferrer">
                Overture Maps data
              </a>
            </div>
          )}
          {parsed.rows.length > 0 && (
            <a className="button button-neutral" href="#draft-editor-title">
              View menu · {parsed.rows.length} items
            </a>
          )}
          {!!menuPages?.length && (
            <div className="form-help">
              Menu photos from the source.{" "}
              {menuPages.map((url, i) => (
                <a key={url} href={url} target="_blank" rel="noreferrer">
                  {" "}
                  Page {i + 1}{" "}
                </a>
              ))}
            </div>
          )}
          {discoveryError && (
            <p className={extractedVenue ? "form-help" : "form-error"} role={extractedVenue ? "status" : "alert"}>
              {discoveryError}
            </p>
          )}
          {!discoveryError && actionableDiagnostics.length > 0 && !resolving && (
            <div className="form-help" role="status">
              {actionableDiagnostics.slice(0, 2).map((diag, idx) => (
                <p key={`${diag.code}-${idx}`} style={{ margin: "4px 0" }}>
                  {humanizeDiagnostic(diag)}
                </p>
              ))}
            </div>
          )}
          {attemptedStrategies.length > 0 && !resolving && (
            <details className="form-help">
              <summary>Extraction details ({attemptedStrategies.length} strategies)</summary>
              <p style={{ margin: "6px 0 4px" }}>
                Strategies: <code>{attemptedStrategies.join(", ")}</code>
              </p>
              {diagnostics.length > 0 && (
                <ul style={{ margin: "4px 0 0 18px", padding: 0 }}>
                  {diagnostics.map((d, i) => (
                    <li key={`${d.stage}-${d.code}-${i}`}>
                      <code>{d.code}</code>: {humanizeDiagnostic(d)}
                    </li>
                  ))}
                </ul>
              )}
            </details>
          )}
          {imported && imported.platform !== "Website" && (
            <div className="import-linked-website">
              <label htmlFor="business-website">Official website or menu page</label>
              <div className="import-link-field">
                <input
                  id="business-website"
                  inputMode="url"
                  value={websiteInput}
                  placeholder="https://your-restaurant.com/menu"
                  onChange={(event) => setWebsiteInput(event.target.value)}
                  maxLength={2048}
                />
                <button
                  type="button"
                  className="button button-neutral"
                  disabled={resolving || !websiteInput.trim()}
                  onClick={() => void expand(imported, websiteInput.trim())}
                >
                  Import website
                </button>
              </div>
              <p className="form-help">
                If Vitrine can’t find the menu from this link, add a menu page or upload a menu
                photo below.
              </p>
            </div>
          )}
          {!source && (
            <a className="text-button" href={sample}>
              Try an example link
            </a>
          )}
        </div>
        <label>
          Business name
          <input
            name="name"
            autoComplete="organization"
            value={name}
            onChange={(event) => {
              reviewed.current = true;
              setName(event.target.value);
            }}
            minLength={2}
            maxLength={120}
            required
            placeholder="e.g. Dar Olive"
          />
        </label>
        <label>
          Location <small>Optional</small>
          <input
            name="address"
            autoComplete="street-address"
            value={address}
            onChange={(event) => {
              addressReviewed.current = true;
              setAddress(event.target.value);
            }}
            maxLength={300}
            placeholder="Street address or neighborhood"
          />
        </label>
        <div className="form-row">
          <label>
            Business type
            <select
              name="kind"
              value={kind}
              onChange={(event) => {
                kindReviewed.current = true;
                setKind(event.target.value === "cafe" ? "cafe" : "restaurant");
              }}
            >
              <option value="restaurant">Restaurant</option>
              <option value="cafe">Café</option>
            </select>
          </label>
          <label>
            Storefront language
            <select
              name="language"
              value={language}
              onChange={(event) => {
                languageReviewed.current = true;
                const val = event.target.value;
                setLanguage(val === "ar" || val === "en" ? val : "fr");
              }}
            >
              <option value="fr">Français</option>
              <option value="ar">العربية (RTL)</option>
              <option value="en">English</option>
            </select>
          </label>
        </div>
        <label>
          Public phone <small>Optional</small>
          <input
            type="tel"
            value={phone}
            autoComplete="tel"
            maxLength={40}
            onChange={(event) => {
              phoneReviewed.current = true;
              setPhone(event.target.value);
            }}
          />
        </label>
        <label>
          Website introduction <small>Optional</small>
          <textarea
            rows={2}
            value={description}
            maxLength={1200}
            onChange={(event) => {
              descriptionReviewed.current = true;
              setDescription(event.target.value);
            }}
          />
        </label>
        <label>
          Menu currency
          <select value={currency} onChange={(event) => setCurrency(event.target.value)}>
            {optionsCurrency.map((code) => (
              <option key={code}>{code}</option>
            ))}
          </select>
        </label>
        {resolving && !parsed.rows.length ? (
          <p role="status">Looking for menu items…</p>
        ) : (
          <MenuDraftEditor
            currency={currency}
            onBusinessFile={importBusinessFile}
            notice={structuredNotice}
            text={menuText}
            setText={(value) => {
              menuEdited.current = true;
              setMenuText(value);
            }}
            busy={menuBusy}
            setBusy={setMenuBusy}
            variantsByRow={variantsByRow}
            onVariantsChange={setVariantsByRow}
            diagnostics={diagnostics}
          />
        )}
        <label>
          Cover photo <small>Optional</small>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={photoBusy}
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              setPhotoBusy(true);
              setMessage("");
              try {
                setPhoto(await preparePhoto(file));
              } catch (error) {
                setMessage((error as Error).message);
              } finally {
                setPhotoBusy(false);
              }
            }}
          />
        </label>
        {photo && (
          <button type="button" className="text-button" onClick={() => setPhoto("")}>
            Remove cover photo
          </button>
        )}
        {message && (
          <p className="form-error" role="alert">
            {message}
          </p>
        )}
        {signedIn ? (
          <button className="button button-primary" disabled={saving || !canSave}>
            {saving ? "Saving draft…" : "Save website draft"}
          </button>
        ) : canSave ? (
          <a
            className="button button-primary"
            target="_top"
            href={getSignInUrl(signInPath, values)}
            onClick={(event) => {
              if (!photo && !menuEdited.current && !discovered && !extractedVenue) return;
              try {
                const token = crypto.randomUUID();
                sessionStorage.setItem(
                  "vitrine:draft:" + token,
                  JSON.stringify({ photo, menu: menuText }),
                );
                event.currentTarget.href = getSignInUrl(signInPath, {
                  ...values,
                  restore: token,
                });
              } catch {
                event.preventDefault();
                setMessage(
                  "This browser could not keep the menu and photo through sign-in. Open Vitrine in your regular browser and try again.",
                );
              }
            }}
          >
            Sign in to save draft
          </a>
        ) : (
          <button type="button" className="button button-primary" disabled>
            Sign in to save draft
          </button>
        )}
      </form>
      <section className="panel import-preview" aria-label="Website preview">
        <div className="import-preview-label">
          <h2>Website preview</h2>
          {selectLayout}
          <button
            type="button"
            className="button button-neutral"
            disabled={!showPreview}
            onClick={() => viewWebsite(true)}
          >
            Full preview
          </button>
        </div>
        {showPreview ? (
          website
        ) : (
          <div className="import-placeholder">
            <h3>
              {resolving ? "Opening your business link…" : "Your draft will appear here"}
            </h3>
            {!resolving && <p>Enter a business name or import it from your source.</p>}
          </div>
        )}
      </section>
    </div>
  );
}
