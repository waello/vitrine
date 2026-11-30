import {
  ExtractedMenuItemSchema,
  MenuVariantSchema,
  type ExtractedMenuItem,
  type ExtractionDiagnostic,
  type MenuVariant,
  type TransportOptions,
} from "../schema/venue-ingestion";
import {
  detectLanguage,
  normalizeMultilingualText,
  parseTunisianPrice,
} from "../tunisia/normalize";
import {
  MAX_MENU_DRAFT_ROWS,
  parseMenuTextToItems,
} from "../vitrine-menu-import";
import {
  isPrivateOrBlockedHost,
  isPublicIpAddress,
} from "../vitrine-website-url";

export type VisionProvider = "openai" | "gemini" | "anthropic";

export const OPENAI_VISION_MODELS = [
  "gpt-6-luna",
  "gpt-4o-mini",
  "gpt-4o",
  "gpt-4.1-mini",
  "gpt-4.1",
] as const;

export interface VisionImageInput {
  url?: string;
  base64?: string;
  mimeType?: string;
}

export interface VisionMenuOptions {
  apiKey?: string;
  visionApiKey?: string;
  provider?: VisionProvider;
  model?: string;
  apiBaseUrl?: string;
  fetch?: typeof fetch;
  resolveDns?: (host: string) => Promise<string[]>;
  timeoutMs?: number;
  defaultCurrency?: string;
  maxImages?: number;
  menuLanguage?: string;
  minConfidence?: number;
  inlineImages?: boolean;
  imageDetail?: "low" | "high" | "auto";
  env?: Record<string, string | undefined>;
}

export interface ResolvedVisionConfig {
  provider: VisionProvider;
  apiKey: string;
  model: string;
  apiBaseUrl?: string;
}

export interface VisionRuntimeStatus {
  configured: boolean;
  provider: VisionProvider | null;
  model: string;
  baseUrlHost: string | null;
  customBaseUrl: boolean;
}

export interface VisionMenuResult {
  ok: boolean;
  skipped: boolean;
  provider?: VisionProvider;
  model?: string;
  photosAnalyzed?: number;
  items: ExtractedMenuItem[];
  currency: string;
  diagnostics: ExtractionDiagnostic[];
}

const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_MAX_IMAGES = 4;
const MAX_INLINE_IMAGE_BYTES = 10_000_000;

const DEFAULT_MODELS: Record<VisionProvider, string> = {
  openai: "gpt-6-luna",
  gemini: "gemini-2.0-flash",
  anthropic: "claude-3-5-sonnet-latest",
};

function parseVisionProvider(raw?: string): VisionProvider | undefined {
  const normalized = (raw ?? "").trim().toLowerCase();
  if (
    normalized === "openai" ||
    normalized === "gemini" ||
    normalized === "anthropic"
  ) {
    return normalized;
  }
  return undefined;
}

function buildVisionSystemPrompt(
  defaultCurrency: string,
  menuLanguage?: string,
): string {
  const langHint = menuLanguage?.trim()
    ? `Primary expected menu language/script: ${menuLanguage.trim()} (preserve exact original item names and descriptions in whatever language appears on the menu).`
    : "Menus may be in French, Arabic, Tunisian Darija, English, Italian, or any other language — always preserve exact original item names and descriptions.";

  return `You are a precision restaurant and cafe menu extraction engine reading uploaded menu photos.
${langHint}
Return ONLY valid JSON matching this exact schema:
{
  "isMenuPhoto": true,
  "currency": "${defaultCurrency}",
  "items": [
    {
      "category": "Pizzas",
      "name": "Pizza Margherita",
      "description": "Sauce tomate, mozzarella, basilic frais",
      "price": 14.0,
      "priceMillimes": 14000,
      "currency": "${defaultCurrency}",
      "priceText": "14,000 DT",
      "language": "fr",
      "confidence": 0.94,
      "imageIndex": 0,
      "variants": [{"label": "26cm", "priceMillimes": 14000}]
    }
  ]
}
Rules:
- If an image is NOT a menu (e.g., food dish, interior, exterior, selfie) or contains no readable menu items, skip it. If none of the images contain menu items, return {"isMenuPhoto":false,"currency":"${defaultCurrency}","items":[]}.
- Preserve the original item name and description verbatim; set "description" to null if absent.
- Detect the ISO 639-1 2-letter "language" code for each item (e.g. "fr", "ar", "en", "it", "es").
- Provide "price" as the printed numeric amount (e.g. 12.5 or 14) and "priceMillimes" as integer thousandths (e.g. 12.5 DT -> 12500, $14.00 -> 14000).
- Set "currency" to the ISO 4217 code visible on the menu (e.g. "TND", "EUR", "USD", "GBP"), defaulting to "${defaultCurrency}" if implied.
- Put exact original price formatting in "priceText" (e.g. "12,500 DT", "$14.00").
- For market/variable prices ("selon arrivage", "au poids", "market price", "حسب السوق"), set "price" and "priceMillimes" to null and put the text in "priceText".
- Include "variants" whenever multiple sizes/portions appear (e.g. 26cm/33cm, S/M/L, Simple/Double).
- Set "confidence" between 0.0 and 1.0 reflecting how clearly the item name and price were read.
- Set "imageIndex" to the 0-based index of the input image where the item appears.
- Do NOT invent or hallucinate items that are not visibly written in the photos.`;
}

function readEnv(
  opts?: VisionMenuOptions,
): Record<string, string | undefined> | undefined {
  if (opts?.env) return opts.env;
  if (typeof process !== "undefined" && process.env) {
    return process.env;
  }
  return undefined;
}

function detectProviderFromKey(key: string): VisionProvider {
  if (key.startsWith("sk-ant-")) return "anthropic";
  if (key.startsWith("AIza")) return "gemini";
  return "openai";
}

function resolveEnvBaseUrl(
  env: Record<string, string | undefined> | undefined,
  provider: VisionProvider,
): string | undefined {
  const custom = env?.VITRINE_VISION_BASE_URL?.trim();
  if (custom) return custom;
  if (provider === "openai") {
    const openaiBase = env?.OPENAI_BASE_URL?.trim();
    if (openaiBase) return openaiBase;
  }
  return undefined;
}

function resolveEnvModel(
  env: Record<string, string | undefined> | undefined,
  provider: VisionProvider,
): string | undefined {
  const custom = env?.VITRINE_VISION_MODEL?.trim();
  if (custom) return custom;
  if (provider === "openai") {
    const openaiModel = env?.OPENAI_VISION_MODEL?.trim();
    if (openaiModel) return openaiModel;
  }
  return undefined;
}

export function resolveVisionConfig(
  opts?: VisionMenuOptions,
): ResolvedVisionConfig | null {
  const env = readEnv(opts);
  const envProvider = parseVisionProvider(env?.VITRINE_VISION_PROVIDER);
  const directKey = (opts?.apiKey ?? opts?.visionApiKey ?? "").trim();
  const explicitBaseUrl = opts?.apiBaseUrl?.trim();

  if (directKey) {
    const provider: VisionProvider =
      opts?.provider ??
      (explicitBaseUrl ? "openai" : envProvider ?? detectProviderFromKey(directKey));
    const apiBaseUrl = explicitBaseUrl || resolveEnvBaseUrl(env, provider);
    return {
      provider,
      apiKey: directKey,
      model:
        opts?.model?.trim() ||
        resolveEnvModel(env, provider) ||
        DEFAULT_MODELS[provider],
      ...(apiBaseUrl ? { apiBaseUrl } : {}),
    };
  }

  // Allow explicit keyless OpenAI-compatible endpoints (e.g. local Ollama / vLLM / LM Studio)
  if (explicitBaseUrl) {
    const provider: VisionProvider = opts?.provider ?? "openai";
    return {
      provider,
      apiKey: "",
      model:
        opts?.model?.trim() ||
        resolveEnvModel(env, provider) ||
        DEFAULT_MODELS[provider],
      apiBaseUrl: explicitBaseUrl,
    };
  }

  if (!env) return null;

  const genericKey = env.VITRINE_VISION_API_KEY?.trim();
  const preferredProvider = opts?.provider ?? envProvider;

  const envCandidates: Array<{ provider: VisionProvider; key?: string }> = [
    { provider: "openai", key: env.OPENAI_API_KEY },
    { provider: "gemini", key: env.GEMINI_API_KEY },
    { provider: "anthropic", key: env.ANTHROPIC_API_KEY },
  ];

  if (preferredProvider) {
    const match = envCandidates.find(
      (c) => c.provider === preferredProvider && c.key?.trim(),
    );
    const chosenKey = genericKey || match?.key?.trim() || "";
    const apiBaseUrl = resolveEnvBaseUrl(env, preferredProvider);
    if (!chosenKey && !apiBaseUrl) return null;
    return {
      provider: preferredProvider,
      apiKey: chosenKey,
      model:
        opts?.model?.trim() ||
        resolveEnvModel(env, preferredProvider) ||
        DEFAULT_MODELS[preferredProvider],
      ...(apiBaseUrl ? { apiBaseUrl } : {}),
    };
  }

  if (genericKey) {
    const baseUrl = env.VITRINE_VISION_BASE_URL?.trim();
    const provider: VisionProvider = baseUrl
      ? "openai"
      : detectProviderFromKey(genericKey);
    const apiBaseUrl = baseUrl || resolveEnvBaseUrl(env, provider);
    return {
      provider,
      apiKey: genericKey,
      model:
        opts?.model?.trim() ||
        resolveEnvModel(env, provider) ||
        DEFAULT_MODELS[provider],
      ...(apiBaseUrl ? { apiBaseUrl } : {}),
    };
  }

  for (const candidate of envCandidates) {
    if (candidate.key?.trim()) {
      const apiBaseUrl = resolveEnvBaseUrl(env, candidate.provider);
      return {
        provider: candidate.provider,
        apiKey: candidate.key.trim(),
        model:
          opts?.model?.trim() ||
          resolveEnvModel(env, candidate.provider) ||
          DEFAULT_MODELS[candidate.provider],
        ...(apiBaseUrl ? { apiBaseUrl } : {}),
      };
    }
  }

  const keylessBase =
    env.VITRINE_VISION_BASE_URL?.trim() || env.OPENAI_BASE_URL?.trim();
  if (keylessBase) {
    return {
      provider: "openai",
      apiKey: "",
      model:
        opts?.model?.trim() ||
        resolveEnvModel(env, "openai") ||
        DEFAULT_MODELS.openai,
      apiBaseUrl: keylessBase,
    };
  }

  return null;
}

export function readVisionTransportFromEnv(
  readKey: (key: string) => string | undefined,
): Pick<
  TransportOptions,
  "visionApiKey" | "visionProvider" | "visionModel" | "visionBaseUrl"
> {
  const envMap: Record<string, string | undefined> = {
    VITRINE_VISION_API_KEY: readKey("VITRINE_VISION_API_KEY"),
    OPENAI_API_KEY: readKey("OPENAI_API_KEY"),
    GEMINI_API_KEY: readKey("GEMINI_API_KEY"),
    ANTHROPIC_API_KEY: readKey("ANTHROPIC_API_KEY"),
    VITRINE_VISION_PROVIDER: readKey("VITRINE_VISION_PROVIDER"),
    VITRINE_VISION_MODEL: readKey("VITRINE_VISION_MODEL"),
    OPENAI_VISION_MODEL: readKey("OPENAI_VISION_MODEL"),
    VITRINE_VISION_BASE_URL: readKey("VITRINE_VISION_BASE_URL"),
    OPENAI_BASE_URL: readKey("OPENAI_BASE_URL"),
  };
  const resolved = resolveVisionConfig({ env: envMap });
  if (!resolved) return {};
  return {
    ...(resolved.apiKey ? { visionApiKey: resolved.apiKey } : {}),
    visionProvider: resolved.provider,
    visionModel: resolved.model,
    ...(resolved.apiBaseUrl ? { visionBaseUrl: resolved.apiBaseUrl } : {}),
  };
}

export function getVisionRuntimeStatus(
  readKey: (key: string) => string | undefined,
): VisionRuntimeStatus {
  const transport = readVisionTransportFromEnv(readKey);
  const configured = Boolean(transport.visionApiKey || transport.visionBaseUrl);
  let baseUrlHost: string | null = null;
  if (transport.visionBaseUrl) {
    try {
      baseUrlHost = new URL(transport.visionBaseUrl).host;
    } catch {
      baseUrlHost = "custom";
    }
  }
  return {
    configured,
    provider: transport.visionProvider ?? null,
    model: transport.visionModel ?? DEFAULT_MODELS.openai,
    baseUrlHost,
    customBaseUrl: Boolean(transport.visionBaseUrl),
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function normalizeImageInput(
  input: string | VisionImageInput,
): VisionImageInput | null {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("data:")) {
      const m = trimmed.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
      if (m) return { base64: m[2], mimeType: m[1] };
    }
    return { url: trimmed };
  }
  if (!input || (!input.url && !input.base64)) return null;
  return input;
}

function redactSecret(message: string, apiKey: string): string {
  if (!apiKey) return message;
  return message.split(apiKey).join("[REDACTED]");
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return (fenced ? fenced[1] : trimmed).trim();
}

function normalizeMillimesValue(
  rawValue: unknown,
  defaultCurrency: string,
): { priceMillimes: number | null; currency: string } {
  if (rawValue === null || rawValue === undefined) {
    return { priceMillimes: null, currency: defaultCurrency };
  }
  if (typeof rawValue === "number" && Number.isFinite(rawValue)) {
    if (rawValue <= 0) return { priceMillimes: null, currency: defaultCurrency };
    // Distinguish integer millimes (e.g., 12500 or 750) from dinar amounts (e.g., 12.5 or 14)
    if (!Number.isInteger(rawValue) || rawValue < 500) {
      return {
        priceMillimes: Math.round(rawValue * 1000),
        currency: defaultCurrency,
      };
    }
    return { priceMillimes: Math.round(rawValue), currency: defaultCurrency };
  }
  if (typeof rawValue === "string" && rawValue.trim()) {
    const parsed = parseTunisianPrice(rawValue, {
      defaultCurrency,
      allowBare: true,
    });
    if (parsed) {
      return { priceMillimes: parsed.priceMillimes, currency: parsed.currency };
    }
  }
  return { priceMillimes: null, currency: defaultCurrency };
}

const ISO_LANG_RE = /^[a-z]{2}(?:-[a-z]{2})?$/i;

function resolveItemLanguage(
  rawLang: unknown,
  sampleText: string,
  hintLang?: string,
): string {
  if (typeof rawLang === "string") {
    const cleaned = rawLang.trim().toLowerCase().slice(0, 12);
    if (ISO_LANG_RE.test(cleaned)) {
      return cleaned.slice(0, 2);
    }
  }
  const detected = detectLanguage(sampleText);
  if (detected) return detected;
  if (hintLang && ISO_LANG_RE.test(hintLang.trim())) {
    return hintLang.trim().toLowerCase().slice(0, 2);
  }
  return "fr";
}

function parseConfidenceValue(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    if (raw > 1 && raw <= 100) return Math.round((raw / 100) * 100) / 100;
    return Math.max(0, Math.min(1, Math.round(raw * 100) / 100));
  }
  return 0.85;
}

function parseVisionPayload(
  rawText: string,
  defaultCurrency: string,
  images: readonly VisionImageInput[],
  opts?: {
    menuLanguage?: string;
    minConfidence?: number;
    scrapedAt?: string;
  },
): { items: ExtractedMenuItem[]; currency: string } {
  const cleaned = stripJsonFences(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const objMatch = cleaned.match(/\{[\s\S]*\}/);
    if (!objMatch) return { items: [], currency: defaultCurrency };
    try {
      parsed = JSON.parse(objMatch[0]);
    } catch {
      return { items: [], currency: defaultCurrency };
    }
  }

  const root =
    parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  const rawItems = Array.isArray(parsed)
    ? parsed
    : Array.isArray(root.items)
      ? root.items
      : Array.isArray(root.menu)
        ? root.menu
        : [];
  let rootCurrency =
    typeof root.currency === "string" && root.currency.trim()
      ? root.currency.trim().toUpperCase().slice(0, 6)
      : defaultCurrency;

  const minConfidence =
    typeof opts?.minConfidence === "number" && Number.isFinite(opts.minConfidence)
      ? Math.max(0, Math.min(1, opts.minConfidence))
      : 0;
  const scrapedAt = opts?.scrapedAt || new Date().toISOString();
  const fallbackImageUrl = images.find((img) => img.url)?.url;

  const items: ExtractedMenuItem[] = [];
  const indexByKey = new Map<string, number>();

  for (const entry of rawItems) {
    if (items.length >= MAX_MENU_DRAFT_ROWS) break;
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!name) continue;
    const category =
      typeof rec.category === "string" && rec.category.trim()
        ? rec.category.trim()
        : "Menu";
    const details =
      typeof rec.details === "string" && rec.details.trim()
        ? rec.details.trim()
        : typeof rec.description === "string" && rec.description.trim()
          ? rec.description.trim()
          : undefined;
    const priceText =
      typeof rec.priceText === "string" && rec.priceText.trim()
        ? rec.priceText.trim()
        : undefined;

    const itemCurrencyHint =
      typeof rec.currency === "string" && rec.currency.trim()
        ? rec.currency.trim().toUpperCase().slice(0, 6)
        : rootCurrency;

    const rawPriceSource =
      rec.priceMillimes !== undefined
        ? rec.priceMillimes
        : rec.price !== undefined
          ? rec.price
          : priceText;
    const normalizedPrice = normalizeMillimesValue(
      rawPriceSource,
      itemCurrencyHint,
    );
    const itemCurrency = normalizedPrice.currency || itemCurrencyHint;
    if (itemCurrency) rootCurrency = itemCurrency;

    const variants: MenuVariant[] = [];
    if (Array.isArray(rec.variants)) {
      for (const v of rec.variants) {
        if (!v || typeof v !== "object") continue;
        const vr = v as Record<string, unknown>;
        const label = typeof vr.label === "string" ? vr.label.trim() : "";
        const vPrice = normalizeMillimesValue(
          vr.priceMillimes !== undefined ? vr.priceMillimes : vr.price,
          itemCurrency,
        );
        if (!label || vPrice.priceMillimes === null) continue;
        const parsedVar = MenuVariantSchema.safeParse({
          label,
          priceMillimes: vPrice.priceMillimes,
        });
        if (parsedVar.success) variants.push(parsedVar.data);
      }
    }

    const finalPriceMillimes =
      normalizedPrice.priceMillimes ??
      (variants.length
        ? Math.min(...variants.map((v) => v.priceMillimes))
        : null);

    const confidence = parseConfidenceValue(rec.confidence);
    if (confidence < minConfidence) continue;

    const imageIndex =
      typeof rec.imageIndex === "number" &&
      Number.isInteger(rec.imageIndex) &&
      rec.imageIndex >= 0 &&
      rec.imageIndex < images.length
        ? rec.imageIndex
        : -1;
    const attributedUrl =
      (imageIndex >= 0 ? images[imageIndex]?.url : undefined) ?? fallbackImageUrl;

    const language = resolveItemLanguage(
      rec.language,
      [name, details].filter(Boolean).join(" "),
      opts?.menuLanguage,
    );

    const candidate = {
      name: name.slice(0, 200),
      category: category.slice(0, 100),
      ...(details ? { details: details.slice(0, 500) } : {}),
      priceMillimes: finalPriceMillimes,
      ...(priceText ? { priceText: priceText.slice(0, 100) } : {}),
      currency: itemCurrency,
      ...(variants.length ? { variants } : {}),
      language,
      ...(attributedUrl
        ? { sourceUrl: attributedUrl, menuImageUrl: attributedUrl }
        : {}),
      confidence,
      scrapedAt,
    };

    const validated = ExtractedMenuItemSchema.safeParse(candidate);
    if (!validated.success) continue;

    const key = `${normalizeMultilingualText(validated.data.name)}:${validated.data.priceMillimes}:${validated.data.priceText ?? ""}`;
    const existingIdx = indexByKey.get(key);
    if (existingIdx !== undefined) {
      const existing = items[existingIdx];
      const existingScore =
        (existing.confidence ?? 0.85) +
        (existing.details ? 0.05 : 0) +
        (existing.variants?.length ? 0.05 : 0);
      const nextScore =
        (validated.data.confidence ?? 0.85) +
        (validated.data.details ? 0.05 : 0) +
        (validated.data.variants?.length ? 0.05 : 0);
      if (nextScore >= existingScore) {
        items[existingIdx] = {
          ...existing,
          ...validated.data,
          details: validated.data.details ?? existing.details,
          variants:
            validated.data.variants?.length
              ? validated.data.variants
              : existing.variants,
        };
      }
      continue;
    }

    indexByKey.set(key, items.length);
    items.push(validated.data);
  }

  return { items, currency: rootCurrency };
}

function buildOpenAiEndpoint(apiBaseUrl?: string): string {
  const base = (apiBaseUrl || "https://api.openai.com").replace(/\/+$/, "");
  if (base.endsWith("/chat/completions")) return base;
  if (base.endsWith("/v1")) return `${base}/chat/completions`;
  return `${base}/v1/chat/completions`;
}

function buildAnthropicEndpoint(apiBaseUrl?: string): string {
  const base = (apiBaseUrl || "https://api.anthropic.com").replace(/\/+$/, "");
  if (base.endsWith("/messages")) return base;
  if (base.endsWith("/v1")) return `${base}/messages`;
  return `${base}/v1/messages`;
}

function buildGeminiEndpoint(model: string, apiBaseUrl?: string): string {
  const base = (
    apiBaseUrl || "https://generativelanguage.googleapis.com"
  ).replace(/\/+$/, "");
  if (base.includes(":generateContent")) return base;
  return `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
}

async function readBoundedBytes(
  res: Response,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const contentLength = Number(res.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  if (res.body) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => {});
          return null;
        }
        chunks.push(value);
      }
    } catch {
      await reader.cancel().catch(() => {});
      return null;
    }
    if (size === 0) return null;
    const out = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }
  const ab = await res.arrayBuffer();
  if (ab.byteLength === 0 || ab.byteLength > maxBytes) return null;
  return new Uint8Array(ab);
}

async function resolveInlineImage(
  img: VisionImageInput,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
  resolveDns: ((host: string) => Promise<string[]>) | undefined,
  diagnostics: ExtractionDiagnostic[],
): Promise<{ base64: string; mimeType: string } | null> {
  if (img.base64) {
    return { base64: img.base64, mimeType: img.mimeType || "image/jpeg" };
  }
  if (!img.url) return null;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(img.url);
  } catch {
    diagnostics.push({
      stage: "vision",
      code: "vision_invalid_image_url",
      message: "Skipped malformed image URL in Vision extraction.",
      recoverable: true,
    });
    return null;
  }

  const cleanHost = parsedUrl.hostname
    .replace(/^\[|\]$/g, "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");

  if (
    parsedUrl.protocol !== "https:" ||
    parsedUrl.username ||
    parsedUrl.password ||
    parsedUrl.port ||
    !cleanHost ||
    isPrivateOrBlockedHost(cleanHost)
  ) {
    diagnostics.push({
      stage: "vision",
      code: "ssrf_blocked",
      message: `Blocked unsafe Vision image URL host: ${cleanHost || "invalid"}.`,
      recoverable: false,
    });
    return null;
  }

  // Reject any literal IP that fails public unicast verification
  if (
    (cleanHost.includes(":") || /^[\d.]+$/.test(cleanHost)) &&
    !isPublicIpAddress(cleanHost)
  ) {
    diagnostics.push({
      stage: "vision",
      code: "ssrf_blocked",
      message: `Blocked non-public IP literal in Vision image URL: ${cleanHost}.`,
      recoverable: false,
    });
    return null;
  }

  if (resolveDns) {
    let records: string[];
    try {
      records = await resolveDns(cleanHost);
    } catch {
      diagnostics.push({
        stage: "vision",
        code: "ssrf_blocked",
        message: `DNS resolution failed for Vision image host ${cleanHost}.`,
        recoverable: false,
      });
      return null;
    }
    if (
      !Array.isArray(records) ||
      records.length === 0 ||
      !records.every((ip) => isPublicIpAddress(ip))
    ) {
      diagnostics.push({
        stage: "vision",
        code: "ssrf_blocked",
        message: `Vision image host ${cleanHost} resolved to non-public or empty IP list.`,
        recoverable: false,
      });
      return null;
    }
  }

  const res = await fetchImpl(parsedUrl.href, { signal, redirect: "error" });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    diagnostics.push({
      stage: "vision",
      code: `vision_image_http_${res.status}`,
      message: `Could not download Vision image (HTTP ${res.status}).`,
      recoverable: true,
    });
    return null;
  }

  const mimeType =
    res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!mimeType.startsWith("image/")) {
    await res.body?.cancel().catch(() => {});
    diagnostics.push({
      stage: "vision",
      code: "vision_invalid_content_type",
      message: `Vision image response had non-image content-type: ${mimeType || "missing"}.`,
      recoverable: true,
    });
    return null;
  }

  const buf = await readBoundedBytes(res, MAX_INLINE_IMAGE_BYTES);
  if (!buf) {
    diagnostics.push({
      stage: "vision",
      code: "vision_image_too_large",
      message: `Vision image was empty or exceeded ${MAX_INLINE_IMAGE_BYTES} byte cap.`,
      recoverable: true,
    });
    return null;
  }

  return { base64: bytesToBase64(buf), mimeType };
}

function buildOpenAiContentParts(
  images: readonly VisionImageInput[],
  imageDetail: "low" | "high" | "auto",
  inlinedMap?: Map<number, { base64: string; mimeType: string }>,
): Array<Record<string, unknown>> {
  const parts: Array<Record<string, unknown>> = [
    {
      type: "text",
      text: `Extract all visible restaurant/cafe menu items from these ${images.length} photo(s) as JSON. Set imageIndex (0..${Math.max(0, images.length - 1)}) for each item.`,
    },
  ];
  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    const inlined = inlinedMap?.get(i);
    const dataUrl = inlined
      ? `data:${inlined.mimeType};base64,${inlined.base64}`
      : img.base64
        ? `data:${img.mimeType || "image/jpeg"};base64,${img.base64}`
        : img.url;
    if (!dataUrl) continue;
    parts.push({
      type: "image_url",
      image_url: {
        url: dataUrl,
        detail: imageDetail,
      },
    });
  }
  return parts;
}

const USES_MAX_COMPLETION_TOKENS_RE = /^(?:gpt-[5-9]|o[1-9])/i;
const OMIT_TEMPERATURE_RE = /^o[1-9]/i;

export function buildOpenAiChatBody(
  model: string,
  messages: Array<Record<string, unknown>>,
  opts?: {
    maxTokens?: number;
    useJsonFormat?: boolean;
    omitTemperature?: boolean;
    forceMaxCompletionTokens?: boolean;
    extra?: Record<string, unknown>;
  },
): Record<string, unknown> {
  const maxTokens = opts?.maxTokens ?? 4096;
  const useCompletionTokens =
    opts?.forceMaxCompletionTokens ?? USES_MAX_COMPLETION_TOKENS_RE.test(model.trim());
  const body: Record<string, unknown> = {
    model,
    messages,
    ...(opts?.extra ?? {}),
  };
  if (useCompletionTokens) {
    body.max_completion_tokens = maxTokens;
  } else {
    body.max_tokens = maxTokens;
  }
  if (!opts?.omitTemperature && !OMIT_TEMPERATURE_RE.test(model.trim())) {
    body.temperature = 0;
  }
  if (opts?.useJsonFormat) {
    body.response_format = { type: "json_object" };
  }
  return body;
}

export async function extractMenuWithVision(
  images: readonly (string | VisionImageInput)[],
  opts?: VisionMenuOptions,
): Promise<VisionMenuResult> {
  const defaultCurrency = (opts?.defaultCurrency || "TND").toUpperCase();
  const diagnostics: ExtractionDiagnostic[] = [];

  const config = resolveVisionConfig(opts);
  if (!config) {
    diagnostics.push({
      stage: "vision",
      code: "vision_no_api_key",
      message: "Vision extraction skipped: no API key configured.",
      recoverable: true,
    });
    return {
      ok: false,
      skipped: true,
      items: [],
      currency: defaultCurrency,
      diagnostics,
    };
  }

  const maxImages = Math.max(1, Math.min(opts?.maxImages ?? DEFAULT_MAX_IMAGES, 8));
  const normalizedImages = images
    .map(normalizeImageInput)
    .filter((img): img is VisionImageInput => img !== null)
    .slice(0, maxImages);

  if (normalizedImages.length === 0) {
    diagnostics.push({
      stage: "vision",
      code: "vision_no_images",
      message: "Vision extraction skipped: no images provided.",
      recoverable: true,
    });
    return {
      ok: false,
      skipped: true,
      provider: config.provider,
      model: config.model,
      photosAnalyzed: 0,
      items: [],
      currency: defaultCurrency,
      diagnostics,
    };
  }

  const fetchImpl = opts?.fetch ?? globalThis.fetch;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const signal = AbortSignal.timeout(timeoutMs);
  const systemPrompt = buildVisionSystemPrompt(defaultCurrency, opts?.menuLanguage);
  let photosAnalyzed = normalizedImages.length;

  let rawModelText = "";
  try {
    if (config.provider === "openai") {
      const endpoint = buildOpenAiEndpoint(config.apiBaseUrl);
      const imageDetail = opts?.imageDetail ?? "high";
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (config.apiKey) {
        headers.Authorization = `Bearer ${config.apiKey}`;
      }

      let inlinedMap: Map<number, { base64: string; mimeType: string }> | undefined;
      if (opts?.inlineImages) {
        inlinedMap = new Map();
        for (let i = 0; i < normalizedImages.length; i++) {
          const resolved = await resolveInlineImage(
            normalizedImages[i],
            fetchImpl,
            signal,
            opts?.resolveDns,
            diagnostics,
          );
          if (resolved) inlinedMap.set(i, resolved);
        }
        photosAnalyzed = inlinedMap.size;
        if (inlinedMap.size === 0) {
          diagnostics.push({
            stage: "vision",
            code: "vision_no_valid_images",
            message: "OpenAI Vision aborted: no valid images could be resolved.",
            recoverable: true,
          });
          return {
            ok: false,
            skipped: false,
            provider: config.provider,
            model: config.model,
            photosAnalyzed: 0,
            items: [],
            currency: defaultCurrency,
            diagnostics,
          };
        }
      }

      const sendOpenAiRequest = async (
        useJsonFormat: boolean,
        inlineOverride?: Map<number, { base64: string; mimeType: string }>,
        compat?: { omitTemperature?: boolean; forceMaxCompletionTokens?: boolean },
      ) => {
        const content = buildOpenAiContentParts(
          normalizedImages,
          imageDetail,
          inlineOverride ?? inlinedMap,
        );
        const body = buildOpenAiChatBody(
          config.model,
          [
            { role: "system", content: systemPrompt },
            { role: "user", content },
          ],
          {
            maxTokens: 4096,
            useJsonFormat,
            omitTemperature: compat?.omitTemperature,
            forceMaxCompletionTokens: compat?.forceMaxCompletionTokens,
          },
        );
        return fetchImpl(endpoint, {
          method: "POST",
          signal,
          headers,
          body: JSON.stringify(body),
        });
      };

      let response = await sendOpenAiRequest(true);

      // Graceful recovery on HTTP 400:
      // 1) Inline remote image URLs if upstream OpenAI couldn't download them.
      // 2) Drop response_format, temperature, or switch max_completion_tokens if rejected by model/endpoint.
      if (response.status === 400) {
        const errBody = await response.text().catch(() => "");
        const needsInlineRetry =
          !opts?.inlineImages &&
          normalizedImages.some((img) => Boolean(img.url) && !img.base64) &&
          /image|download|url|fetch|invalid_image/i.test(errBody);
        const needsNoJsonFormatRetry =
          /response_format|json_object/i.test(errBody);
        const needsNoTempRetry = /temperature/i.test(errBody);
        const needsMaxCompletionRetry =
          /max_tokens|max_completion_tokens/i.test(errBody);

        const compat = {
          omitTemperature: needsNoTempRetry,
          forceMaxCompletionTokens: needsMaxCompletionRetry
            ? !USES_MAX_COMPLETION_TOKENS_RE.test(config.model.trim())
            : undefined,
        };

        if (needsInlineRetry) {
          const fallbackInlined = new Map<
            number,
            { base64: string; mimeType: string }
          >();
          for (let i = 0; i < normalizedImages.length; i++) {
            const resolved = await resolveInlineImage(
              normalizedImages[i],
              fetchImpl,
              signal,
              opts?.resolveDns,
              diagnostics,
            );
            if (resolved) fallbackInlined.set(i, resolved);
          }
          if (fallbackInlined.size > 0) {
            photosAnalyzed = fallbackInlined.size;
            response = await sendOpenAiRequest(
              !needsNoJsonFormatRetry,
              fallbackInlined,
              compat,
            );
          }
        } else if (
          needsNoJsonFormatRetry ||
          needsNoTempRetry ||
          needsMaxCompletionRetry
        ) {
          response = await sendOpenAiRequest(
            !needsNoJsonFormatRetry,
            undefined,
            compat,
          );
        }
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "vision",
          code:
            response.status === 429
              ? "http_429_rate_limited"
              : `vision_http_${response.status}`,
          message: `OpenAI Vision returned HTTP ${response.status}.`,
          recoverable: response.status === 429 || response.status >= 500,
        });
        return {
          ok: false,
          skipped: false,
          provider: config.provider,
          model: config.model,
          photosAnalyzed,
          items: [],
          currency: defaultCurrency,
          diagnostics,
        };
      }
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
      };
      const rawChoice = data.choices?.[0]?.message?.content;
      rawModelText = Array.isArray(rawChoice)
        ? rawChoice.map((part) => part.text ?? "").join("\n")
        : rawChoice ?? "";
    } else if (config.provider === "gemini") {
      const endpoint = buildGeminiEndpoint(config.model, config.apiBaseUrl);
      const parts: Array<Record<string, unknown>> = [{ text: systemPrompt }];
      for (const img of normalizedImages) {
        const inline = await resolveInlineImage(
          img,
          fetchImpl,
          signal,
          opts?.resolveDns,
          diagnostics,
        );
        if (inline) {
          parts.push({
            inlineData: { mimeType: inline.mimeType, data: inline.base64 },
          });
        }
      }
      photosAnalyzed = Math.max(0, parts.length - 1);
      if (parts.length <= 1) {
        diagnostics.push({
          stage: "vision",
          code: "vision_no_valid_images",
          message: "Gemini Vision aborted: no valid images could be resolved.",
          recoverable: true,
        });
        return {
          ok: false,
          skipped: false,
          provider: config.provider,
          model: config.model,
          photosAnalyzed: 0,
          items: [],
          currency: defaultCurrency,
          diagnostics,
        };
      }
      const response = await fetchImpl(endpoint, {
        method: "POST",
        signal,
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": config.apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: { responseMimeType: "application/json" },
        }),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "vision",
          code:
            response.status === 429
              ? "http_429_rate_limited"
              : `vision_http_${response.status}`,
          message: `Gemini Vision returned HTTP ${response.status}.`,
          recoverable: response.status === 429 || response.status >= 500,
        });
        return {
          ok: false,
          skipped: false,
          provider: config.provider,
          model: config.model,
          photosAnalyzed,
          items: [],
          currency: defaultCurrency,
          diagnostics,
        };
      }
      const data = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      rawModelText =
        data.candidates?.[0]?.content?.parts
          ?.map((p) => p.text ?? "")
          .join("\n") ?? "";
    } else {
      // Anthropic
      const endpoint = buildAnthropicEndpoint(config.apiBaseUrl);
      const content: Array<Record<string, unknown>> = [
        ...normalizedImages.map((img) => ({
          type: "image",
          source: img.base64
            ? {
                type: "base64",
                media_type: img.mimeType || "image/jpeg",
                data: img.base64,
              }
            : {
                type: "url",
                url: img.url,
              },
        })),
        {
          type: "text",
          text: "Extract all menu items from these images as JSON.",
        },
      ];
      const response = await fetchImpl(endpoint, {
        method: "POST",
        signal,
        headers: {
          "Content-Type": "application/json",
          "x-api-key": config.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: config.model,
          max_tokens: 4096,
          system: systemPrompt,
          messages: [{ role: "user", content }],
        }),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "vision",
          code:
            response.status === 429
              ? "http_429_rate_limited"
              : `vision_http_${response.status}`,
          message: `Anthropic Vision returned HTTP ${response.status}.`,
          recoverable: response.status === 429 || response.status >= 500,
        });
        return {
          ok: false,
          skipped: false,
          provider: config.provider,
          model: config.model,
          photosAnalyzed,
          items: [],
          currency: defaultCurrency,
          diagnostics,
        };
      }
      const data = (await response.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      rawModelText =
        data.content
          ?.filter((block) => block.type === "text")
          .map((block) => block.text ?? "")
          .join("\n") ?? "";
    }
  } catch (error) {
    const isTimeout =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    const rawMsg =
      error instanceof Error ? error.message : "Vision API request failed.";
    diagnostics.push({
      stage: "vision",
      code: isTimeout ? "vision_timeout" : "vision_network_error",
      message: redactSecret(rawMsg, config.apiKey),
      recoverable: true,
    });
    return {
      ok: false,
      skipped: false,
      provider: config.provider,
      model: config.model,
      photosAnalyzed,
      items: [],
      currency: defaultCurrency,
      diagnostics,
    };
  }

  const parsed = parseVisionPayload(rawModelText, defaultCurrency, normalizedImages, {
    menuLanguage: opts?.menuLanguage,
    minConfidence: opts?.minConfidence,
  });
  if (parsed.items.length === 0) {
    diagnostics.push({
      stage: "vision",
      code: "vision_empty_result",
      message: "Vision API returned no menu items.",
      recoverable: true,
    });
  }

  return {
    ok: parsed.items.length > 0,
    skipped: false,
    provider: config.provider,
    model: config.model,
    photosAnalyzed,
    items: parsed.items,
    currency: parsed.currency,
    diagnostics,
  };
}

export interface TextMenuLlmOptions extends VisionMenuOptions {
  sourceUrl?: string;
  sourceLabel?: string;
}

export interface TextMenuLlmResult {
  ok: boolean;
  skipped: boolean;
  provider?: VisionProvider;
  model?: string;
  items: ExtractedMenuItem[];
  currency: string;
  diagnostics: ExtractionDiagnostic[];
}

export async function structureMenuTextWithLlm(
  rawText: string,
  opts?: TextMenuLlmOptions,
): Promise<TextMenuLlmResult> {
  const defaultCurrency = (opts?.defaultCurrency || "TND").toUpperCase();
  const diagnostics: ExtractionDiagnostic[] = [];
  const trimmed = rawText.trim();

  if (trimmed.length < 10) {
    return {
      ok: false,
      skipped: true,
      items: [],
      currency: defaultCurrency,
      diagnostics,
    };
  }

  const config = resolveVisionConfig(opts);
  if (!config) {
    diagnostics.push({
      stage: "text_llm",
      code: "vision_no_api_key",
      message: "Text LLM menu structuring skipped: no API key configured.",
      recoverable: true,
    });
    return {
      ok: false,
      skipped: true,
      items: [],
      currency: defaultCurrency,
      diagnostics,
    };
  }

  const fetchImpl = opts?.fetch ?? globalThis.fetch;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const signal = AbortSignal.timeout(timeoutMs);
  const systemPrompt = buildVisionSystemPrompt(defaultCurrency, opts?.menuLanguage);
  const clippedText = trimmed.slice(0, 18_000);
  const userMessage = `Extract and structure all restaurant/cafe menu items from this raw OCR / webpage text as JSON. Fix obvious OCR spacing/column breaks without inventing dishes or prices.\n\nSource: ${opts?.sourceLabel || opts?.sourceUrl || "menu text"}\n\n---\n${clippedText}`;

  let rawModelText = "";
  try {
    if (config.provider === "openai") {
      const endpoint = buildOpenAiEndpoint(config.apiBaseUrl);
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (config.apiKey) {
        headers.Authorization = `Bearer ${config.apiKey}`;
      }

      const sendRequest = (
        useJsonFormat: boolean,
        compat?: { omitTemperature?: boolean; forceMaxCompletionTokens?: boolean },
      ) => {
        const body = buildOpenAiChatBody(
          config.model,
          [
            { role: "system", content: systemPrompt },
            { role: "user", content: userMessage },
          ],
          {
            maxTokens: 4096,
            useJsonFormat,
            omitTemperature: compat?.omitTemperature,
            forceMaxCompletionTokens: compat?.forceMaxCompletionTokens,
          },
        );
        return fetchImpl(endpoint, {
          method: "POST",
          signal,
          headers,
          body: JSON.stringify(body),
        });
      };

      let response = await sendRequest(true);
      if (response.status === 400) {
        const errBody = await response.text().catch(() => "");
        const dropJson = /response_format|json_object/i.test(errBody);
        const dropTemp = /temperature/i.test(errBody);
        const flipTokens = /max_tokens|max_completion_tokens/i.test(errBody);
        if (dropJson || dropTemp || flipTokens) {
          response = await sendRequest(!dropJson, {
            omitTemperature: dropTemp,
            forceMaxCompletionTokens: flipTokens
              ? !USES_MAX_COMPLETION_TOKENS_RE.test(config.model.trim())
              : undefined,
          });
        }
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "text_llm",
          code:
            response.status === 429
              ? "http_429_rate_limited"
              : `text_llm_http_${response.status}`,
          message: `OpenAI text structuring returned HTTP ${response.status}.`,
          recoverable: response.status === 429 || response.status >= 500,
        });
        return {
          ok: false,
          skipped: false,
          provider: config.provider,
          model: config.model,
          items: [],
          currency: defaultCurrency,
          diagnostics,
        };
      }
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
      };
      const rawChoice = data.choices?.[0]?.message?.content;
      rawModelText = Array.isArray(rawChoice)
        ? rawChoice.map((part) => part.text ?? "").join("\n")
        : rawChoice ?? "";
    } else if (config.provider === "gemini") {
      const endpoint = buildGeminiEndpoint(config.model, config.apiBaseUrl);
      const response = await fetchImpl(endpoint, {
        method: "POST",
        signal,
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": config.apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: `${systemPrompt}\n\n${userMessage}` }],
            },
          ],
          generationConfig: { responseMimeType: "application/json" },
        }),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "text_llm",
          code:
            response.status === 429
              ? "http_429_rate_limited"
              : `text_llm_http_${response.status}`,
          message: `Gemini text structuring returned HTTP ${response.status}.`,
          recoverable: response.status === 429 || response.status >= 500,
        });
        return {
          ok: false,
          skipped: false,
          provider: config.provider,
          model: config.model,
          items: [],
          currency: defaultCurrency,
          diagnostics,
        };
      }
      const data = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      rawModelText =
        data.candidates?.[0]?.content?.parts
          ?.map((p) => p.text ?? "")
          .join("\n") ?? "";
    } else {
      const endpoint = buildAnthropicEndpoint(config.apiBaseUrl);
      const response = await fetchImpl(endpoint, {
        method: "POST",
        signal,
        headers: {
          "Content-Type": "application/json",
          "x-api-key": config.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: config.model,
          max_tokens: 4096,
          system: systemPrompt,
          messages: [{ role: "user", content: userMessage }],
        }),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "text_llm",
          code:
            response.status === 429
              ? "http_429_rate_limited"
              : `text_llm_http_${response.status}`,
          message: `Anthropic text structuring returned HTTP ${response.status}.`,
          recoverable: response.status === 429 || response.status >= 500,
        });
        return {
          ok: false,
          skipped: false,
          provider: config.provider,
          model: config.model,
          items: [],
          currency: defaultCurrency,
          diagnostics,
        };
      }
      const data = (await response.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      rawModelText =
        data.content
          ?.filter((b) => b.type === "text")
          .map((b) => b.text ?? "")
          .join("\n") ?? "";
    }
  } catch (error) {
    const isTimeout =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    const rawMsg =
      error instanceof Error ? error.message : "Text LLM structuring failed.";
    diagnostics.push({
      stage: "text_llm",
      code: isTimeout ? "text_llm_timeout" : "text_llm_network_error",
      message: redactSecret(rawMsg, config.apiKey),
      recoverable: true,
    });
    return {
      ok: false,
      skipped: false,
      provider: config.provider,
      model: config.model,
      items: [],
      currency: defaultCurrency,
      diagnostics,
    };
  }

  const fakeImages: VisionImageInput[] = opts?.sourceUrl
    ? [{ url: opts.sourceUrl }]
    : [];
  const parsed = parseVisionPayload(rawModelText, defaultCurrency, fakeImages, {
    menuLanguage: opts?.menuLanguage,
    minConfidence: opts?.minConfidence,
  });

  return {
    ok: parsed.items.length > 0,
    skipped: false,
    provider: config.provider,
    model: config.model,
    items: parsed.items,
    currency: parsed.currency,
    diagnostics,
  };
}

export interface HybridMenuOptions extends VisionMenuOptions {
  ocrRunner?: (imageUrl: string) => Promise<string>;
  escalateBelowConfidence?: number;
  minOcrItemsBeforeSkipVision?: number;
  skipVision?: boolean;
}

export type HybridStrategyUsed =
  | "ocr_only"
  | "ocr_plus_text_llm"
  | "hybrid_escalated_vision"
  | "vision_only"
  | "none";

export interface HybridMenuResult {
  ok: boolean;
  items: ExtractedMenuItem[];
  currency: string;
  provider?: VisionProvider;
  model?: string;
  strategyUsed: HybridStrategyUsed;
  ocrPhotosProcessed: number;
  textLlmCalls: number;
  visionPhotosAnalyzed: number;
  diagnostics: ExtractionDiagnostic[];
}

function mergeDedupedMenuItems(
  lists: readonly (readonly ExtractedMenuItem[])[],
): ExtractedMenuItem[] {
  const out: ExtractedMenuItem[] = [];
  const idxByKey = new Map<string, number>();

  for (const list of lists) {
    for (const item of list) {
      if (out.length >= MAX_MENU_DRAFT_ROWS) break;
      const priceKey =
        item.priceMillimes !== null && item.priceMillimes !== undefined
          ? String(item.priceMillimes)
          : `text:${normalizeMultilingualText(item.priceText ?? "")}`;
      const key = `${normalizeMultilingualText(item.name)}:${priceKey}`;
      const existingIdx = idxByKey.get(key);
      if (existingIdx !== undefined) {
        const existing = out[existingIdx];
        const existingScore =
          (existing.confidence ?? 0.75) +
          (existing.details ? 0.05 : 0) +
          (existing.variants?.length ? 0.05 : 0);
        const nextScore =
          (item.confidence ?? 0.75) +
          (item.details ? 0.05 : 0) +
          (item.variants?.length ? 0.05 : 0);
        if (nextScore >= existingScore) {
          out[existingIdx] = {
            ...existing,
            ...item,
            details: item.details ?? existing.details,
            menuImageUrl: item.menuImageUrl ?? existing.menuImageUrl,
            variants: item.variants?.length ? item.variants : existing.variants,
          };
        }
        continue;
      }
      idxByKey.set(key, out.length);
      out.push(item);
    }
  }
  return out;
}

export async function extractMenuHybrid(
  images: readonly (string | VisionImageInput)[],
  opts?: HybridMenuOptions,
): Promise<HybridMenuResult> {
  const defaultCurrency = (opts?.defaultCurrency || "TND").toUpperCase();
  const maxImages = Math.max(1, Math.min(opts?.maxImages ?? DEFAULT_MAX_IMAGES, 8));
  const normalizedImages = images
    .map(normalizeImageInput)
    .filter((img): img is VisionImageInput => img !== null)
    .slice(0, maxImages);

  const diagnostics: ExtractionDiagnostic[] = [];
  let currency = defaultCurrency;
  let ocrPhotosProcessed = 0;
  let textLlmCalls = 0;
  let visionPhotosAnalyzed = 0;

  if (normalizedImages.length === 0) {
    return {
      ok: false,
      items: [],
      currency,
      strategyUsed: "none",
      ocrPhotosProcessed: 0,
      textLlmCalls: 0,
      visionPhotosAnalyzed: 0,
      diagnostics,
    };
  }

  const config = resolveVisionConfig(opts);
  const escalateBelowConfidence = opts?.escalateBelowConfidence ?? 0.75;
  const minOcrItems = opts?.minOcrItemsBeforeSkipVision ?? 2;

  const ocrDeterministicItems: ExtractedMenuItem[] = [];
  const textLlmItems: ExtractedMenuItem[] = [];
  const imagesNeedingVision: VisionImageInput[] = [];
  const scrapedAt = new Date().toISOString();

  // Stage 1: Free internal OCR (local Node / Sidecar / injected runner)
  if (opts?.ocrRunner) {
    const rawOcrBlocks: Array<{ image: VisionImageInput; text: string }> = [];

    for (const img of normalizedImages) {
      const target = img.base64
        ? `data:${img.mimeType || "image/jpeg"};base64,${img.base64}`
        : img.url || "";
      if (!target) continue;

      let ocrText = "";
      try {
        ocrText = (await opts.ocrRunner(target))?.trim() || "";
        ocrPhotosProcessed += 1;
      } catch (err) {
        diagnostics.push({
          stage: "ocr",
          code: "ocr_runner_failed",
          message:
            err instanceof Error
              ? err.message.slice(0, 300)
              : "Internal OCR runner failed.",
          recoverable: true,
        });
      }

      if (ocrText.length >= 20) {
        rawOcrBlocks.push({ image: img, text: ocrText });
        const detItems = parseMenuTextToItems(ocrText, {
          defaultCurrency: currency,
          allowBare: currency === "TND",
        });
        for (const item of detItems) {
          ocrDeterministicItems.push({
            ...item,
            ...(img.url ? { sourceUrl: img.url, menuImageUrl: img.url } : {}),
            confidence: 0.72,
            scrapedAt,
          });
        }
      } else {
        // OCR couldn't read enough text -> candidate for Vision escalation
        imagesNeedingVision.push(img);
      }
    }

    // Stage 2: Cheap text-only LLM structuring on raw OCR text (10x cheaper than Vision!)
    if (rawOcrBlocks.length > 0 && config) {
      const combinedText = rawOcrBlocks
        .map(
          (block, idx) =>
            `[Photo ${idx}${block.image.url ? ` (${block.image.url})` : ""}]\n${block.text}`,
        )
        .join("\n\n");
      textLlmCalls += 1;
      const textRes = await structureMenuTextWithLlm(combinedText, {
        ...opts,
        defaultCurrency: currency,
        sourceUrl: rawOcrBlocks[0]?.image.url,
        sourceLabel: `${rawOcrBlocks.length} OCR menu photo(s)`,
      });
      diagnostics.push(...textRes.diagnostics);
      if (textRes.ok && textRes.items.length > 0) {
        currency = textRes.currency || currency;
        textLlmItems.push(...textRes.items);
      } else if (ocrDeterministicItems.length < minOcrItems) {
        // Text LLM couldn't salvage messy OCR -> escalate those photos to Vision
        for (const block of rawOcrBlocks) {
          imagesNeedingVision.push(block.image);
        }
      }
    } else if (rawOcrBlocks.length > 0 && ocrDeterministicItems.length < minOcrItems) {
      for (const block of rawOcrBlocks) {
        imagesNeedingVision.push(block.image);
      }
    }
  } else {
    // No internal OCR runner available -> all images go to Vision
    imagesNeedingVision.push(...normalizedImages);
  }

  const preVisionItems = mergeDedupedMenuItems([
    textLlmItems,
    ocrDeterministicItems,
  ]);
  const preVisionAvgConf =
    preVisionItems.length > 0
      ? preVisionItems.reduce((sum, i) => sum + (i.confidence ?? 0.75), 0) /
        preVisionItems.length
      : 0;

  const shouldEscalateToVision =
    !opts?.skipVision &&
    Boolean(config) &&
    (imagesNeedingVision.length > 0 ||
      preVisionItems.length < minOcrItems ||
      preVisionAvgConf < escalateBelowConfidence);

  const visionItems: ExtractedMenuItem[] = [];
  let visionProvider = config?.provider;
  let visionModel = config?.model;

  // Stage 3: Selective Vision LLM escalation (only when OCR + Text LLM wasn't enough)
  if (shouldEscalateToVision) {
    const escalationImages =
      imagesNeedingVision.length > 0 ? imagesNeedingVision : normalizedImages;
    const visionRes = await extractMenuWithVision(escalationImages, {
      ...opts,
      defaultCurrency: currency,
      maxImages,
    });
    diagnostics.push(...visionRes.diagnostics);
    visionPhotosAnalyzed = visionRes.photosAnalyzed ?? 0;
    visionProvider = visionRes.provider ?? visionProvider;
    visionModel = visionRes.model ?? visionModel;
    if (visionRes.ok && visionRes.items.length > 0) {
      currency = visionRes.currency || currency;
      visionItems.push(...visionRes.items);
    }
  }

  const finalItems = mergeDedupedMenuItems([
    visionItems,
    textLlmItems,
    ocrDeterministicItems,
  ]);

  let strategyUsed: HybridStrategyUsed = "none";
  if (visionPhotosAnalyzed > 0 && ocrPhotosProcessed > 0) {
    strategyUsed = "hybrid_escalated_vision";
  } else if (visionPhotosAnalyzed > 0) {
    strategyUsed = "vision_only";
  } else if (textLlmCalls > 0 && textLlmItems.length > 0) {
    strategyUsed = "ocr_plus_text_llm";
  } else if (ocrDeterministicItems.length > 0) {
    strategyUsed = "ocr_only";
  }

  return {
    ok: finalItems.length > 0,
    items: finalItems,
    currency,
    provider: visionProvider,
    model: visionModel,
    strategyUsed,
    ocrPhotosProcessed,
    textLlmCalls,
    visionPhotosAnalyzed,
    diagnostics,
  };
}

export interface OpenAiConnectionTestResult {
  ok: boolean;
  provider: VisionProvider | null;
  model: string;
  endpoint: string;
  httpStatus?: number;
  message: string;
  latencyMs: number;
}

export async function testOpenAiConnection(
  opts?: VisionMenuOptions,
): Promise<OpenAiConnectionTestResult> {
  const startedAt = Date.now();
  const config = resolveVisionConfig(opts);
  if (!config) {
    return {
      ok: false,
      provider: null,
      model: opts?.model || DEFAULT_MODELS.openai,
      endpoint: "https://api.openai.com/v1/chat/completions",
      message:
        "No API key configured. Paste your OpenAI API key (sk-...) or set OPENAI_API_KEY in server secrets.",
      latencyMs: 0,
    };
  }

  const fetchImpl = opts?.fetch ?? globalThis.fetch;
  const endpoint = buildOpenAiEndpoint(config.apiBaseUrl);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }

  try {
    const sendPing = (compat?: {
      omitTemperature?: boolean;
      forceMaxCompletionTokens?: boolean;
    }) =>
      fetchImpl(endpoint, {
        method: "POST",
        signal: AbortSignal.timeout(opts?.timeoutMs ?? 15_000),
        headers,
        body: JSON.stringify(
          buildOpenAiChatBody(
            config.model,
            [{ role: "user", content: 'Reply with JSON: {"ok":true}' }],
            {
              maxTokens: 32,
              useJsonFormat: false,
              omitTemperature: compat?.omitTemperature,
              forceMaxCompletionTokens: compat?.forceMaxCompletionTokens,
            },
          ),
        ),
      });

    let res = await sendPing();
    if (res.status === 400) {
      const errBody = await res.text().catch(() => "");
      const dropTemp = /temperature/i.test(errBody);
      const flipTokens = /max_tokens|max_completion_tokens/i.test(errBody);
      if (dropTemp || flipTokens) {
        res = await sendPing({
          omitTemperature: dropTemp,
          forceMaxCompletionTokens: flipTokens
            ? !USES_MAX_COMPLETION_TOKENS_RE.test(config.model.trim())
            : undefined,
        });
      } else {
        return {
          ok: false,
          provider: config.provider,
          model: config.model,
          endpoint,
          httpStatus: 400,
          message: redactSecret(
            `OpenAI returned HTTP 400: ${errBody.slice(0, 240)}`,
            config.apiKey,
          ),
          latencyMs: Math.max(0, Date.now() - startedAt),
        };
      }
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      return {
        ok: false,
        provider: config.provider,
        model: config.model,
        endpoint,
        httpStatus: res.status,
        message: redactSecret(
          `OpenAI returned HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 240)}` : "."}`,
          config.apiKey,
        ),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    await res.body?.cancel().catch(() => {});
    return {
      ok: true,
      provider: config.provider,
      model: config.model,
      endpoint,
      httpStatus: res.status,
      message: `Connected to ${config.model} successfully.`,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  } catch (err) {
    return {
      ok: false,
      provider: config.provider,
      model: config.model,
      endpoint,
      message: redactSecret(
        err instanceof Error ? err.message : "Connection test failed.",
        config.apiKey,
      ),
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  }
}
