import { extractInstagramLink } from "../extractors/instagram";
import { extractLinkInBio } from "../extractors/linkinbio";
import { extractMapsLink } from "../extractors/maps";
import { resolveInternalOcrRunner } from "../extractors/ocr-node";
import { extractTikTokLink } from "../extractors/tiktok";
import {
  buildOpenAiChatBody,
  extractMenuWithVision,
  resolveVisionConfig,
  type VisionProvider,
} from "../extractors/vision-menu";
import {
  ExtractedMenuItemSchema,
  ExtractedVenueSchema,
  type ExtractedMenuItem,
  type ExtractedVenue,
  type ExtractionDiagnostic,
  type MenuVariant,
  type TransportOptions,
} from "../schema/venue-ingestion";
import { computeDedupeKeys, mergeVenues } from "../tunisia/dedupe";
import { detectTunisiaLocation } from "../tunisia/geography";
import {
  detectLanguage,
  normalizeMultilingualText,
  normalizeTunisianPhone,
  parseTunisianPrice,
} from "../tunisia/normalize";
import {
  MAX_MENU_DRAFT_ROWS,
  parseMenuTextToItems,
} from "../vitrine-menu-import";
import { extractSource } from "./orchestrator";

export interface AiAgentTraceStep {
  step: number;
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  durationMs: number;
}

export interface AiVenueAgentOptions {
  maxSteps?: number;
  maxMenuImages?: number;
  menuLanguage?: string;
  defaultCurrency?: string;
  minConfidence?: number;
  visionModel?: string;
  timeoutMs?: number;
  transport?: TransportOptions;
}

export interface AiVenueAgentResult {
  ok: boolean;
  venue: ExtractedVenue | null;
  summary: string;
  stepsExecuted: number;
  ocrPhotosProcessed: number;
  textLlmCalls: number;
  visionPhotosAnalyzed: number;
  provider: VisionProvider | null;
  model: string | null;
  trace: AiAgentTraceStep[];
  diagnostics: ExtractionDiagnostic[];
  durationMs: number;
}

const PLACE_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;

function normalizeSeedTarget(seed: string): string {
  const trimmed = seed.trim();
  if (!trimmed.includes("://") && /^ChIJ[A-Za-z0-9_-]{6,}$/.test(trimmed)) {
    const u = new URL("https://www.google.com/maps/search/");
    u.searchParams.set("api", "1");
    u.searchParams.set("query", "Google");
    u.searchParams.set("query_place_id", trimmed);
    return u.href;
  }
  return trimmed;
}

function buildOpenAiChatEndpoint(apiBaseUrl?: string): string {
  const base = (apiBaseUrl || "https://api.openai.com").replace(/\/+$/, "");
  if (base.endsWith("/chat/completions")) return base;
  if (base.endsWith("/v1")) return `${base}/chat/completions`;
  return `${base}/v1/chat/completions`;
}

function redactSecret(text: string, secret: string): string {
  if (!secret || secret.length < 4) return text;
  return text.split(secret).join("[REDACTED]");
}

const AGENT_TOOLS = [
  {
    type: "function",
    function: {
      name: "read_google_maps",
      description:
        "Inspect a Google Maps place URL, short link (maps.app.goo.gl), or Place ID (ChIJ...) to extract address, phone, opening hours, website, social links, menu URL, ordering links, reviews, and menu/gallery photo URLs.",
      parameters: {
        type: "object",
        properties: {
          url_or_place_id: {
            type: "string",
            description: "Google Maps listing URL, short link, or Place ID (ChIJ...)",
          },
        },
        required: ["url_or_place_id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "fetch_url_source",
      description:
        "Fetch and parse a restaurant website, digital menu page, PDF menu, or ordering storefront URL to extract menu items, prices, contact info, social links, and menu photo URLs.",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "Public https:// URL to fetch and extract",
          },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_linkinbio",
      description:
        "Unwrap a Link-in-Bio hub (Linktree, Taplink, Beacons, MenuQR, etc.) to discover hidden menu PDFs, ordering links, WhatsApp numbers, websites, and social profiles.",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "Link-in-Bio URL",
          },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_social_profile",
      description:
        "Inspect a public Instagram or TikTok profile/post URL to recover bio details, phone/WhatsApp, website/Linktree URL, menu captions, and menu photo URLs.",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "Instagram or TikTok URL",
          },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_internal_ocr",
      description:
        "Run FREE internal Tesseract OCR on a menu photo URL. ALWAYS try this first before calling read_menu_photos_vision! Returns raw OCR text and deterministically parsed menu rows so you can clean and structure them at zero Vision cost.",
      parameters: {
        type: "object",
        properties: {
          image_url: {
            type: "string",
            description: "Public https:// menu photo URL",
          },
        },
        required: ["image_url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_menu_photos_vision",
      description:
        "Escalate up to 4 menu photo URLs to Vision LLM ONLY when run_internal_ocr returned empty, unreadable, or garbled multi-column text, or when OCR is unavailable.",
      parameters: {
        type: "object",
        properties: {
          image_urls: {
            type: "array",
            items: { type: "string" },
            description: "1 to 4 public https:// menu photo URLs",
          },
          menu_language: {
            type: "string",
            description: "Optional ISO 639-1 language code (fr, ar, en, it...)",
          },
          default_currency: {
            type: "string",
            description: "Optional ISO 4217 currency code (TND, EUR, USD...)",
          },
        },
        required: ["image_urls"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "submit_final_venue",
      description:
        "Submit the complete, reconciled restaurant/cafe profile and structured menu once you have gathered all available info.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string" },
          kind: { type: "string", enum: ["cafe", "restaurant"] },
          description: { type: "string" },
          address: { type: "string" },
          city: { type: "string" },
          governorate: { type: "string" },
          phone: { type: "string" },
          website: { type: "string" },
          instagram: { type: "string" },
          tiktok: { type: "string" },
          facebook: { type: "string" },
          whatsapp: { type: "string" },
          menuUrl: { type: "string" },
          currency: { type: "string" },
          language: { type: "string" },
          summary: {
            type: "string",
            description:
              "Short audit note explaining which sources/tools supplied the venue details and menu.",
          },
          menu: {
            type: "array",
            items: {
              type: "object",
              properties: {
                category: { type: "string" },
                name: { type: "string" },
                description: { type: "string" },
                price: { type: ["number", "null"] },
                priceMillimes: { type: ["integer", "null"] },
                currency: { type: "string" },
                priceText: { type: "string" },
                language: { type: "string" },
                confidence: { type: "number" },
                menuImageUrl: { type: "string" },
                variants: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      label: { type: "string" },
                      priceMillimes: { type: "integer" },
                      price: { type: "number" },
                    },
                    required: ["label"],
                  },
                },
              },
              required: ["name"],
            },
          },
        },
        required: ["name", "summary"],
      },
    },
  },
] as const;

function buildUltimateAgentSystemPrompt(opts: {
  maxSteps: number;
  maxMenuImages: number;
  defaultCurrency: string;
  menuLanguage?: string;
}): string {
  return `You are Vitrine's Autonomous Hospitality Research & Menu Extraction Agent.
Your mission: given a starting venue URL, Google Maps Place ID, or link, use your tools strategically to recover COMPLETE, VERIFIED venue information (name, kind, address, city, phone/WhatsApp, hours, website, social links) AND the FULL structured menu (categories, item names, descriptions, prices, currencies, variants, languages, confidence).

Operating Playbook (strictly follow this order to maximize accuracy and minimize cost):
1. INSPECT PRIMARY SOURCE FIRST:
   - For Google Maps URLs or ChIJ... Place IDs, call read_google_maps.
   - For Linktree/Taplink/Beacons/MenuQR URLs, call read_linkinbio.
   - For Instagram/TikTok URLs, call read_social_profile.
   - For restaurant websites or PDFs, call fetch_url_source.
2. FOLLOW HIGH-VALUE DISCOVERED LINKS:
   - If the primary source lacks a complete menu (or lacks phone/socials/hours), inspect the discovered links in priority order:
     a) menuUrl / orderingUrls / website (via fetch_url_source)
     b) linkinbio (via read_linkinbio -> then follow any discovered menu URL/PDF)
     c) instagram / tiktok (via read_social_profile -> recover bio WhatsApp, linkinbio, or menu photos)
3. COST-SMART MENU PHOTO EXTRACTION (OCR FIRST -> VISION ONLY IF NEEDED):
   - When menu items are locked in menu photos (Google Maps gallery or social photos), ALWAYS call run_internal_ocr first on up to ${opts.maxMenuImages} promising photo URLs.
   - If run_internal_ocr returns readable text, clean and structure all dishes, categories, descriptions, variants, and prices directly from that OCR text — do NOT waste Vision tokens!
   - ONLY call read_menu_photos_vision if run_internal_ocr is unavailable, returns empty/garbled text, or clearly scrambles multi-column prices/Arabic+French layout.
4. RECONCILE & VERIFY:
   - Never hallucinate dishes, prices, phone numbers, or URLs not observed in tool outputs.
   - Preserve original item names & descriptions verbatim (${opts.menuLanguage ? `language hint: ${opts.menuLanguage}` : "multilingual FR/AR/EN/etc."}).
   - Default currency if implied: ${opts.defaultCurrency}. Convert decimal prices to integer thousandths (12.5 DT -> priceMillimes 12500, $14.00 -> priceMillimes 14000).
   - You have a maximum budget of ${opts.maxSteps} tool steps. Once you have gathered all useful info (or exhausted leads), call submit_final_venue immediately.`;
}

function compactVenueForAgent(venue: ExtractedVenue | null, diagnostics: ExtractionDiagnostic[]) {
  if (!venue) {
    return {
      ok: false,
      diagnostics: diagnostics.slice(0, 5).map((d) => ({
        stage: d.stage,
        code: d.code,
        message: d.message,
      })),
    };
  }
  return {
    ok: true,
    name: venue.name,
    kind: venue.kind,
    platform: venue.platform,
    placeId: venue.placeId,
    address: venue.address,
    city: venue.city,
    governorate: venue.governorate,
    phone: venue.phone,
    rating: venue.rating,
    reviewCount: venue.reviewCount,
    currency: venue.currency,
    language: venue.language,
    description: venue.description?.slice(0, 400),
    menuUrl: venue.menuUrl,
    socialLinks: venue.socialLinks,
    menuItemCount: venue.menu.length,
    sampleMenu: venue.menu.slice(0, 25).map((m) => ({
      category: m.category,
      name: m.name,
      priceMillimes: m.priceMillimes,
      priceText: m.priceText,
      currency: m.currency,
    })),
    candidatePhotoUrls: Array.from(
      new Set([...venue.gallery, ...venue.photos]),
    ).slice(0, 8),
  };
}

function normalizeAgentMenuItems(
  rawMenu: unknown,
  defaultCurrency: string,
  minConfidence: number,
  fallbackPhotoUrl?: string,
): ExtractedMenuItem[] {
  if (!Array.isArray(rawMenu)) return [];
  const scrapedAt = new Date().toISOString();
  const out: ExtractedMenuItem[] = [];
  const seen = new Set<string>();

  for (const entry of rawMenu) {
    if (out.length >= MAX_MENU_DRAFT_ROWS) break;
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!name) continue;

    const category =
      typeof rec.category === "string" && rec.category.trim()
        ? rec.category.trim()
        : "Menu";
    const details =
      typeof rec.description === "string" && rec.description.trim()
        ? rec.description.trim()
        : typeof rec.details === "string" && rec.details.trim()
          ? rec.details.trim()
          : undefined;
    const currency =
      typeof rec.currency === "string" && rec.currency.trim()
        ? rec.currency.trim().toUpperCase().slice(0, 6)
        : defaultCurrency;
    const priceText =
      typeof rec.priceText === "string" && rec.priceText.trim()
        ? rec.priceText.trim()
        : undefined;

    let priceMillimes: number | null = null;
    if (typeof rec.priceMillimes === "number" && Number.isFinite(rec.priceMillimes) && rec.priceMillimes > 0) {
      priceMillimes = Math.round(rec.priceMillimes);
    } else if (typeof rec.price === "number" && Number.isFinite(rec.price) && rec.price > 0) {
      priceMillimes =
        !Number.isInteger(rec.price) || rec.price < 500
          ? Math.round(rec.price * 1000)
          : Math.round(rec.price);
    } else if (priceText) {
      const parsed = parseTunisianPrice(priceText, {
        defaultCurrency: currency,
        allowBare: true,
      });
      if (parsed) priceMillimes = parsed.priceMillimes;
    }

    const variants: MenuVariant[] = [];
    if (Array.isArray(rec.variants)) {
      for (const v of rec.variants) {
        if (!v || typeof v !== "object") continue;
        const vr = v as Record<string, unknown>;
        const label = typeof vr.label === "string" ? vr.label.trim() : "";
        const rawVPrice =
          typeof vr.priceMillimes === "number"
            ? vr.priceMillimes
            : typeof vr.price === "number"
              ? !Number.isInteger(vr.price) || vr.price < 500
                ? Math.round(vr.price * 1000)
                : Math.round(vr.price)
              : null;
        if (label && rawVPrice !== null && rawVPrice > 0) {
          variants.push({ label: label.slice(0, 80), priceMillimes: rawVPrice });
        }
      }
    }

    if (priceMillimes === null && variants.length > 0) {
      priceMillimes = Math.min(...variants.map((v) => v.priceMillimes));
    }

    const confidence =
      typeof rec.confidence === "number" && Number.isFinite(rec.confidence)
        ? Math.max(0, Math.min(1, Math.round(rec.confidence * 100) / 100))
        : 0.88;
    if (confidence < minConfidence) continue;

    const language =
      typeof rec.language === "string" && /^[a-z]{2}/i.test(rec.language.trim())
        ? rec.language.trim().toLowerCase().slice(0, 2)
        : detectLanguage([name, details].filter(Boolean).join(" "));

    const menuImageUrl =
      typeof rec.menuImageUrl === "string" && rec.menuImageUrl.trim().startsWith("https://")
        ? rec.menuImageUrl.trim()
        : fallbackPhotoUrl;

    const candidate = ExtractedMenuItemSchema.safeParse({
      name: name.slice(0, 200),
      category: category.slice(0, 100),
      ...(details ? { details: details.slice(0, 500) } : {}),
      priceMillimes,
      ...(priceText ? { priceText: priceText.slice(0, 100) } : {}),
      currency,
      ...(variants.length ? { variants } : {}),
      language,
      ...(menuImageUrl ? { menuImageUrl, sourceUrl: menuImageUrl } : {}),
      confidence,
      scrapedAt,
    });
    if (!candidate.success) continue;

    const key = `${normalizeMultilingualText(candidate.data.name)}:${candidate.data.priceMillimes ?? ""}:${candidate.data.priceText ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(candidate.data);
  }
  return out;
}

function mergeMenuItemLists(
  primary: readonly ExtractedMenuItem[],
  secondary: readonly ExtractedMenuItem[],
): ExtractedMenuItem[] {
  const out: ExtractedMenuItem[] = [];
  const seen = new Set<string>();
  for (const item of [...primary, ...secondary]) {
    if (out.length >= MAX_MENU_DRAFT_ROWS) break;
    const priceKey =
      item.priceMillimes !== null && item.priceMillimes !== undefined
        ? String(item.priceMillimes)
        : `text:${normalizeMultilingualText(item.priceText ?? "")}`;
    const key = `${normalizeMultilingualText(item.name)}:${priceKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export async function runAiVenueAgent(
  seedInput: string,
  opts?: AiVenueAgentOptions,
): Promise<AiVenueAgentResult> {
  const startedAt = Date.now();
  const seed = normalizeSeedTarget(seedInput);
  const maxSteps = Math.max(2, Math.min(opts?.maxSteps ?? 6, 10));
  const maxMenuImages = Math.max(1, Math.min(opts?.maxMenuImages ?? 4, 8));
  const defaultCurrency = (opts?.defaultCurrency || "TND").toUpperCase();
  const minConfidence = Math.max(0, Math.min(1, opts?.minConfidence ?? 0));
  const timeoutMs = opts?.timeoutMs ?? 45_000;
  const deadlineAt = startedAt + timeoutMs;
  const remainingMs = () => Math.max(1_000, deadlineAt - Date.now());

  const diagnostics: ExtractionDiagnostic[] = [];
  const trace: AiAgentTraceStep[] = [];
  let ocrPhotosProcessed = 0;
  let textLlmCalls = 0;
  let visionPhotosAnalyzed = 0;
  let stepsExecuted = 0;

  const transport = opts?.transport;
  const visionConfig = resolveVisionConfig({
    visionApiKey: transport?.visionApiKey,
    provider: transport?.visionProvider,
    model: opts?.visionModel ?? transport?.visionModel,
    apiBaseUrl: transport?.visionBaseUrl,
  });

  // Fallback immediately to deterministic orchestrator if no OpenAI-compatible LLM is configured
  if (!visionConfig || visionConfig.provider !== "openai") {
    if (!visionConfig) {
      diagnostics.push({
        stage: "ai_agent",
        code: "agent_no_llm_configured",
        message:
          "AI Venue Agent requires OpenAI (OPENAI_API_KEY) or an OpenAI-compatible endpoint (OPENAI_BASE_URL). Falling back to deterministic extraction.",
        recoverable: true,
      });
    } else {
      diagnostics.push({
        stage: "ai_agent",
        code: "agent_requires_openai_compatible",
        message: `AI Venue Agent tool-calling requires an OpenAI-compatible provider (current: ${visionConfig.provider}). Falling back to deterministic extraction.`,
        recoverable: true,
      });
    }
    const fallback = await extractSource(seed, {
      ...transport,
      timeoutMs: remainingMs(),
    });
    return {
      ok: fallback.ok,
      venue: fallback.venue,
      summary: "Executed deterministic fallback (OpenAI-compatible LLM not configured).",
      stepsExecuted: 0,
      ocrPhotosProcessed: 0,
      textLlmCalls: 0,
      visionPhotosAnalyzed: 0,
      provider: visionConfig?.provider ?? null,
      model: visionConfig?.model ?? null,
      trace,
      diagnostics: [...diagnostics, ...fallback.diagnostics],
      durationMs: Math.max(0, Date.now() - startedAt),
    };
  }

  const fetchImpl = transport?.fetch ?? globalThis.fetch;
  const ocrRunner = resolveInternalOcrRunner(transport);
  const activeConfig = visionConfig;
  const toolTransport: TransportOptions = {
    ...transport,
    // Agent decides explicitly when to invoke OCR or Vision tools
    enableOcr: false,
    visionPreferExtraction: false,
    visionApiKey: undefined,
    visionBaseUrl: undefined,
  };

  const state: {
    accumulatedVenue: ExtractedVenue | null;
    accumulatedMenu: ExtractedMenuItem[];
    submittedPayload: Record<string, unknown> | null;
    agentSummary: string;
  } = {
    accumulatedVenue: null,
    accumulatedMenu: [],
    submittedPayload: null,
    agentSummary: "",
  };
  const visitedCalls = new Set<string>();

  function absorbVenue(next: ExtractedVenue | null) {
    if (!next) return;
    if (next.menu.length > 0) {
      state.accumulatedMenu = mergeMenuItemLists(state.accumulatedMenu, next.menu);
    }
    state.accumulatedVenue = state.accumulatedVenue
      ? mergeVenues(state.accumulatedVenue, next)
      : next;
  }

  const systemPrompt = buildUltimateAgentSystemPrompt({
    maxSteps,
    maxMenuImages,
    defaultCurrency,
    menuLanguage: opts?.menuLanguage,
  });

  const messages: Array<Record<string, unknown>> = [
    { role: "system", content: systemPrompt },
    {
      role: "user",
      content: `Research this venue completely and extract its full structured profile + menu.\nStarting input: ${seed}\nOCR available locally/sidecar: ${ocrRunner ? "yes (free — try run_internal_ocr first!)" : "no (use read_menu_photos_vision if only photos exist)"}\nDefault currency: ${defaultCurrency}${opts?.menuLanguage ? `\nMenu language hint: ${opts.menuLanguage}` : ""}`,
    },
  ];

  const endpoint = buildOpenAiChatEndpoint(activeConfig.apiBaseUrl);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (activeConfig.apiKey) {
    headers.Authorization = `Bearer ${activeConfig.apiKey}`;
  }

  async function executeTool(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const toolStart = Date.now();
    const dedupeKey = `${toolName}:${JSON.stringify(args)}`;

    if (toolName === "submit_final_venue") {
      state.submittedPayload = args;
      state.agentSummary =
        typeof args.summary === "string" && args.summary.trim()
          ? args.summary.trim()
          : "Completed autonomous venue and menu research.";
      trace.push({
        step: stepsExecuted,
        tool: toolName,
        args: {
          name: args.name,
          menuCount: Array.isArray(args.menu) ? args.menu.length : 0,
        },
        ok: true,
        summary: state.agentSummary,
        durationMs: Math.max(0, Date.now() - toolStart),
      });
      return { ok: true, accepted: true };
    }

    if (visitedCalls.has(dedupeKey)) {
      trace.push({
        step: stepsExecuted,
        tool: toolName,
        args,
        ok: true,
        summary: "Skipped duplicate tool call.",
        durationMs: 0,
      });
      return { ok: false, skipped: true, reason: "Already executed with identical arguments." };
    }
    visitedCalls.add(dedupeKey);

    try {
      if (toolName === "read_google_maps") {
        const raw = typeof args.url_or_place_id === "string" ? args.url_or_place_id.trim() : "";
        const target =
          !raw.includes("://") && PLACE_ID_RE.test(raw)
            ? normalizeSeedTarget(raw)
            : raw;
        const res = await extractMapsLink(target, {
          ...toolTransport,
          timeoutMs: Math.min(remainingMs(), 18_000),
        });
        diagnostics.push(...res.diagnostics);
        absorbVenue(res.venue);
        const compact = compactVenueForAgent(res.venue, res.diagnostics);
        trace.push({
          step: stepsExecuted,
          tool: toolName,
          args: { url_or_place_id: target },
          ok: res.ok,
          summary: res.venue
            ? `Found "${res.venue.name}" (${res.venue.menu.length} menu items, ${res.venue.gallery.length + res.venue.photos.length} photos${res.venue.socialLinks.website ? `, website: ${res.venue.socialLinks.website}` : ""})`
            : "Could not read Google Maps listing.",
          durationMs: Math.max(0, Date.now() - toolStart),
        });
        return compact;
      }

      if (toolName === "fetch_url_source") {
        const url = typeof args.url === "string" ? args.url.trim() : "";
        const res = await extractSource(url, {
          ...toolTransport,
          timeoutMs: Math.min(remainingMs(), 18_000),
        });
        diagnostics.push(...res.diagnostics);
        absorbVenue(res.venue);
        const compact = compactVenueForAgent(res.venue, res.diagnostics);
        trace.push({
          step: stepsExecuted,
          tool: toolName,
          args: { url },
          ok: res.ok,
          summary: res.venue
            ? `Read ${url} -> "${res.venue.name}" (${res.venue.menu.length} menu items)`
            : `No structured data from ${url}`,
          durationMs: Math.max(0, Date.now() - toolStart),
        });
        return compact;
      }

      if (toolName === "read_linkinbio") {
        const url = typeof args.url === "string" ? args.url.trim() : "";
        const res = await extractLinkInBio(url, {
          ...toolTransport,
          timeoutMs: Math.min(remainingMs(), 14_000),
        });
        diagnostics.push(...res.diagnostics);
        if (res.menuItems && res.menuItems.length > 0) {
          state.accumulatedMenu = mergeMenuItemLists(
            state.accumulatedMenu,
            res.menuItems,
          );
        }
        const ok =
          res.links.length > 0 ||
          res.phones.length > 0 ||
          Boolean(res.menuItems?.length);
        trace.push({
          step: stepsExecuted,
          tool: toolName,
          args: { url },
          ok,
          summary: ok
            ? `Unwrapped Link-in-Bio (${res.links.length} links, ${res.phones.length} phones, ${res.menuItems?.length ?? 0} menu items)`
            : `Could not unwrap ${url}`,
          durationMs: Math.max(0, Date.now() - toolStart),
        });
        return {
          ok,
          title: res.title,
          description: res.description?.slice(0, 300),
          phones: res.phones,
          addressHints: res.addressHints,
          links: res.links.slice(0, 20),
          menuItemCount: res.menuItems?.length ?? 0,
        };
      }

      if (toolName === "read_social_profile") {
        const url = typeof args.url === "string" ? args.url.trim() : "";
        const isTikTok = /tiktok\.com/i.test(url);
        const res = isTikTok
          ? await extractTikTokLink(url, {
              ...toolTransport,
              timeoutMs: Math.min(remainingMs(), 14_000),
            })
          : await extractInstagramLink(url, {
              ...toolTransport,
              timeoutMs: Math.min(remainingMs(), 14_000),
            });
        diagnostics.push(...res.diagnostics);
        absorbVenue(res.venue);
        const compact = compactVenueForAgent(res.venue, res.diagnostics);
        trace.push({
          step: stepsExecuted,
          tool: toolName,
          args: { url },
          ok: res.ok,
          summary: res.venue
            ? `Read ${isTikTok ? "TikTok" : "Instagram"} -> "${res.venue.name}" (${res.venue.menu.length} items, ${res.venue.photos.length} photos)`
            : `Limited public data on ${url}`,
          durationMs: Math.max(0, Date.now() - toolStart),
        });
        return compact;
      }

      if (toolName === "run_internal_ocr") {
        const imageUrl = typeof args.image_url === "string" ? args.image_url.trim() : "";
        if (!ocrRunner) {
          trace.push({
            step: stepsExecuted,
            tool: toolName,
            args: { image_url: imageUrl },
            ok: false,
            summary: "Internal OCR unavailable in this runtime; escalate to read_menu_photos_vision.",
            durationMs: Math.max(0, Date.now() - toolStart),
          });
          return {
            ok: false,
            available: false,
            message:
              "Internal OCR is unavailable in this Worker runtime without a sidecar. Use read_menu_photos_vision.",
          };
        }
        const rawText = (await ocrRunner(imageUrl))?.trim() || "";
        ocrPhotosProcessed += 1;
        const parsedItems: ExtractedMenuItem[] =
          rawText.length >= 10
            ? parseMenuTextToItems(rawText, {
                defaultCurrency,
                allowBare: defaultCurrency === "TND",
              }).map((item) => ({
                ...item,
                sourceUrl: imageUrl,
                menuImageUrl: imageUrl,
                confidence: 0.75,
              }))
            : [];
        if (parsedItems.length > 0) {
          state.accumulatedMenu = mergeMenuItemLists(
            state.accumulatedMenu,
            parsedItems,
          );
        }
        trace.push({
          step: stepsExecuted,
          tool: toolName,
          args: { image_url: imageUrl },
          ok: rawText.length > 0,
          summary:
            rawText.length > 0
              ? `Internal OCR extracted ${rawText.length} chars (${parsedItems.length} quick-parsed items)`
              : "Internal OCR returned empty text (good candidate for Vision escalation)",
          durationMs: Math.max(0, Date.now() - toolStart),
        });
        return {
          ok: rawText.length > 0,
          charCount: rawText.length,
          rawText: rawText.slice(0, 6_000),
          quickParsedItemCount: parsedItems.length,
          quickParsedItems: parsedItems.slice(0, 30).map((i) => ({
            category: i.category,
            name: i.name,
            priceMillimes: i.priceMillimes,
            priceText: i.priceText,
          })),
        };
      }

      if (toolName === "read_menu_photos_vision") {
        const urls = Array.isArray(args.image_urls)
          ? args.image_urls
              .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
              .slice(0, maxMenuImages)
          : [];
        const vRes = await extractMenuWithVision(urls, {
          visionApiKey: activeConfig.apiKey,
          provider: activeConfig.provider,
          model: activeConfig.model,
          apiBaseUrl: activeConfig.apiBaseUrl,
          maxImages: maxMenuImages,
          menuLanguage:
            typeof args.menu_language === "string"
              ? args.menu_language
              : opts?.menuLanguage,
          defaultCurrency:
            typeof args.default_currency === "string"
              ? args.default_currency
              : defaultCurrency,
          minConfidence,
          fetch: fetchImpl,
          resolveDns: transport?.resolveDns,
          timeoutMs: Math.min(remainingMs(), 25_000),
        });
        diagnostics.push(...vRes.diagnostics);
        visionPhotosAnalyzed += vRes.photosAnalyzed ?? 0;
        if (vRes.items.length > 0) {
          state.accumulatedMenu = mergeMenuItemLists(
            vRes.items,
            state.accumulatedMenu,
          );
        }
        trace.push({
          step: stepsExecuted,
          tool: toolName,
          args: { image_urls: urls },
          ok: vRes.ok,
          summary: `Vision LLM analyzed ${vRes.photosAnalyzed ?? 0} photo(s) -> ${vRes.items.length} menu items`,
          durationMs: Math.max(0, Date.now() - toolStart),
        });
        return {
          ok: vRes.ok,
          photosAnalyzed: vRes.photosAnalyzed ?? 0,
          currency: vRes.currency,
          itemCount: vRes.items.length,
          items: vRes.items.slice(0, 60),
        };
      }

      return { ok: false, error: `Unknown tool: ${toolName}` };
    } catch (err) {
      const msg = redactSecret(
        err instanceof Error ? err.message : "Tool execution failed.",
        activeConfig.apiKey,
      );
      trace.push({
        step: stepsExecuted,
        tool: toolName,
        args,
        ok: false,
        summary: msg.slice(0, 200),
        durationMs: Math.max(0, Date.now() - toolStart),
      });
      return { ok: false, error: msg.slice(0, 400) };
    }
  }

  // Main OpenAI Tool-Calling Agent Loop
  for (let step = 1; step <= maxSteps && Date.now() < deadlineAt; step++) {
    stepsExecuted = step;
    textLlmCalls += 1;

    const sendAgentStep = (compat?: {
      omitTemperature?: boolean;
      forceMaxCompletionTokens?: boolean;
    }) =>
      fetchImpl(endpoint, {
        method: "POST",
        signal: AbortSignal.timeout(Math.min(remainingMs(), 25_000)),
        headers,
        body: JSON.stringify(
          buildOpenAiChatBody(activeConfig.model, messages, {
            maxTokens: 4096,
            omitTemperature: compat?.omitTemperature,
            forceMaxCompletionTokens: compat?.forceMaxCompletionTokens,
            extra: {
              tools: AGENT_TOOLS,
              tool_choice:
                step === maxSteps
                  ? { type: "function", function: { name: "submit_final_venue" } }
                  : "auto",
            },
          }),
        ),
      });

    let response: Response;
    try {
      response = await sendAgentStep();
      if (response.status === 400) {
        const errBody = await response.text().catch(() => "");
        const dropTemp = /temperature/i.test(errBody);
        const flipTokens = /max_tokens|max_completion_tokens/i.test(errBody);
        if (dropTemp || flipTokens) {
          response = await sendAgentStep({
            omitTemperature: dropTemp,
            forceMaxCompletionTokens: flipTokens
              ? !/^(?:gpt-[5-9]|o[1-9])/i.test(activeConfig.model.trim())
              : undefined,
          });
        } else {
          diagnostics.push({
            stage: "ai_agent",
            code: "agent_http_400",
            message: redactSecret(
              `AI Agent LLM returned HTTP 400${errBody ? `: ${errBody.slice(0, 180)}` : "."}`,
              activeConfig.apiKey,
            ),
            recoverable: false,
          });
          break;
        }
      }
    } catch (err) {
      diagnostics.push({
        stage: "ai_agent",
        code: "agent_network_error",
        message: redactSecret(
          err instanceof Error ? err.message : "AI Agent LLM request failed.",
          activeConfig.apiKey,
        ),
        recoverable: true,
      });
      break;
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      diagnostics.push({
        stage: "ai_agent",
        code:
          response.status === 429
            ? "http_429_rate_limited"
            : `agent_http_${response.status}`,
        message: redactSecret(
          `AI Agent LLM returned HTTP ${response.status}${errText ? `: ${errText.slice(0, 180)}` : "."}`,
          activeConfig.apiKey,
        ),
        recoverable: response.status === 429 || response.status >= 500,
      });
      break;
    }

    const data = (await response.json()) as {
      choices?: Array<{
        message?: {
          role?: string;
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            type: "function";
            function: { name: string; arguments: string };
          }>;
        };
      }>;
    };

    const assistantMsg = data.choices?.[0]?.message;
    if (!assistantMsg) break;

    messages.push({
      role: "assistant",
      content: assistantMsg.content ?? null,
      ...(assistantMsg.tool_calls?.length
        ? { tool_calls: assistantMsg.tool_calls }
        : {}),
    });

    const toolCalls = assistantMsg.tool_calls ?? [];
    if (toolCalls.length === 0) {
      if (typeof assistantMsg.content === "string" && assistantMsg.content.trim()) {
        state.agentSummary = assistantMsg.content.trim().slice(0, 500);
      }
      break;
    }

    for (const tc of toolCalls) {
      let parsedArgs: Record<string, unknown> = {};
      try {
        const rawParsed = JSON.parse(tc.function.arguments || "{}") as unknown;
        if (rawParsed && typeof rawParsed === "object") {
          parsedArgs = rawParsed as Record<string, unknown>;
        }
      } catch {
        parsedArgs = {};
      }
      const toolResult = await executeTool(tc.function.name, parsedArgs);
      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: JSON.stringify(toolResult),
      });
    }

    if (state.submittedPayload) break;
  }

  // If agent made zero tool extractions (e.g. model rejected tools), run deterministic baseline
  if (!state.accumulatedVenue && !state.submittedPayload && Date.now() < deadlineAt) {
    const baseline = await extractSource(seed, {
      ...transport,
      timeoutMs: remainingMs(),
    });
    diagnostics.push(...baseline.diagnostics);
    absorbVenue(baseline.venue);
  }

  const accumulatedVenue = state.accumulatedVenue;
  const submittedPayload = state.submittedPayload;
  const sub: Record<string, unknown> = submittedPayload ?? {};

  // Reconcile submittedPayload + accumulatedVenue into one schema-valid ExtractedVenue
  const fallbackPhoto =
    accumulatedVenue?.gallery[0] ?? accumulatedVenue?.photos[0];
  const submittedMenu = submittedPayload
    ? normalizeAgentMenuItems(
        submittedPayload.menu,
        typeof submittedPayload.currency === "string" && submittedPayload.currency.trim()
          ? submittedPayload.currency.trim().toUpperCase()
          : accumulatedVenue?.currency || defaultCurrency,
        minConfidence,
        fallbackPhoto,
      )
    : [];

  const finalMenu = mergeMenuItemLists(submittedMenu, state.accumulatedMenu);

  const finalName =
    (typeof sub.name === "string" && sub.name.trim()) ||
    accumulatedVenue?.name ||
    "";

  let finalVenue: ExtractedVenue | null = null;
  if (finalName) {
    const rawAddress =
      (typeof sub.address === "string" && sub.address.trim()) ||
      accumulatedVenue?.address;
    const rawPhone =
      (typeof sub.phone === "string" && sub.phone.trim()) ||
      accumulatedVenue?.phone;
    const normalizedPhone = rawPhone
      ? normalizeTunisianPhone(rawPhone) ?? rawPhone.slice(0, 40)
      : undefined;

    const geo = detectTunisiaLocation({
      address: rawAddress,
      text: [finalName, rawAddress].filter(Boolean).join(" "),
      latitude: accumulatedVenue?.latitude,
      longitude: accumulatedVenue?.longitude,
    });

    const currency =
      (typeof sub.currency === "string" && sub.currency.trim()
        ? sub.currency.trim().toUpperCase().slice(0, 6)
        : undefined) ||
      accumulatedVenue?.currency ||
      finalMenu[0]?.currency ||
      defaultCurrency;

    const langRaw =
      (typeof sub.language === "string" && sub.language.trim().toLowerCase()) ||
      accumulatedVenue?.language ||
      detectLanguage(
        [finalName, rawAddress, ...finalMenu.slice(0, 5).map((m) => m.name)]
          .filter(Boolean)
          .join(" "),
      );
    const language: "fr" | "ar" | "en" =
      langRaw === "ar" || langRaw === "en" || langRaw === "fr" ? langRaw : "fr";

    const socialLinks = {
      ...(accumulatedVenue?.socialLinks ?? {}),
      ...(typeof sub.website === "string" && sub.website.trim().startsWith("https://")
        ? { website: sub.website.trim() }
        : {}),
      ...(typeof sub.instagram === "string" && sub.instagram.trim().startsWith("https://")
        ? { instagram: sub.instagram.trim() }
        : {}),
      ...(typeof sub.tiktok === "string" && sub.tiktok.trim().startsWith("https://")
        ? { tiktok: sub.tiktok.trim() }
        : {}),
      ...(typeof sub.facebook === "string" && sub.facebook.trim().startsWith("https://")
        ? { facebook: sub.facebook.trim() }
        : {}),
      ...(typeof sub.whatsapp === "string" && sub.whatsapp.trim()
        ? { whatsapp: sub.whatsapp.trim() }
        : {}),
    };

    const candidateVenue = {
      name: finalName.slice(0, 200),
      kind:
        sub.kind === "cafe" || sub.kind === "restaurant"
          ? sub.kind
          : accumulatedVenue?.kind ?? "restaurant",
      sourceUrl: accumulatedVenue?.sourceUrl || seed,
      canonicalUrl: accumulatedVenue?.canonicalUrl || seed,
      platform: accumulatedVenue?.platform ?? "google_maps",
      ...(accumulatedVenue?.placeId ? { placeId: accumulatedVenue.placeId } : {}),
      ...(accumulatedVenue?.cid ? { cid: accumulatedVenue.cid } : {}),
      ...(accumulatedVenue?.featureId ? { featureId: accumulatedVenue.featureId } : {}),
      ...((typeof sub.description === "string" && sub.description.trim()) ||
      accumulatedVenue?.description
        ? {
            description: (
              (typeof sub.description === "string" && sub.description.trim()) ||
              accumulatedVenue?.description ||
              ""
            ).slice(0, 2000),
          }
        : {}),
      ...(rawAddress ? { address: rawAddress.slice(0, 500) } : {}),
      ...((typeof sub.governorate === "string" && sub.governorate.trim()) ||
      accumulatedVenue?.governorate ||
      geo.governorate
        ? {
            governorate:
              (typeof sub.governorate === "string" && sub.governorate.trim()) ||
              accumulatedVenue?.governorate ||
              geo.governorate,
          }
        : {}),
      ...((typeof sub.city === "string" && sub.city.trim()) ||
      accumulatedVenue?.city ||
      geo.city
        ? {
            city:
              (typeof sub.city === "string" && sub.city.trim()) ||
              accumulatedVenue?.city ||
              geo.city,
          }
        : {}),
      ...(accumulatedVenue?.latitude !== undefined
        ? { latitude: accumulatedVenue.latitude }
        : {}),
      ...(accumulatedVenue?.longitude !== undefined
        ? { longitude: accumulatedVenue.longitude }
        : {}),
      ...(normalizedPhone ? { phone: normalizedPhone } : {}),
      ...(accumulatedVenue?.rating !== undefined
        ? { rating: accumulatedVenue.rating }
        : {}),
      ...(accumulatedVenue?.reviewCount !== undefined
        ? { reviewCount: accumulatedVenue.reviewCount }
        : {}),
      language,
      currency,
      ...(accumulatedVenue?.hours?.length ? { hours: accumulatedVenue.hours } : {}),
      photos: accumulatedVenue?.photos ?? [],
      gallery: accumulatedVenue?.gallery ?? [],
      reviews: accumulatedVenue?.reviews ?? [],
      socialLinks,
      ...((typeof sub.menuUrl === "string" && sub.menuUrl.trim().startsWith("https://")) ||
      accumulatedVenue?.menuUrl
        ? {
            menuUrl:
              (typeof sub.menuUrl === "string" && sub.menuUrl.trim().startsWith("https://")
                ? sub.menuUrl.trim()
                : undefined) ?? accumulatedVenue?.menuUrl,
          }
        : {}),
      menu: finalMenu,
      dedupeKeys: [],
      diagnostics,
    };

    const validated = ExtractedVenueSchema.safeParse(candidateVenue);
    if (validated.success) {
      validated.data.dedupeKeys = computeDedupeKeys(validated.data);
      finalVenue = validated.data;
    } else if (accumulatedVenue) {
      finalVenue = { ...accumulatedVenue, menu: finalMenu };
    }
  }

  return {
    ok: Boolean(finalVenue && (finalVenue.menu.length > 0 || finalVenue.name)),
    venue: finalVenue,
    summary:
      state.agentSummary ||
      (finalVenue
        ? `Researched "${finalVenue.name}" in ${stepsExecuted} agent step(s) (${finalVenue.menu.length} menu items).`
        : "Agent completed without extracting venue data."),
    stepsExecuted,
    ocrPhotosProcessed,
    textLlmCalls,
    visionPhotosAnalyzed,
    provider: activeConfig.provider,
    model: activeConfig.model,
    trace,
    diagnostics,
    durationMs: Math.max(0, Date.now() - startedAt),
  };
}
