import {
  ExtractedMenuItemSchema,
  MenuVariantSchema,
  type ExtractedMenuItem,
  type ExtractionDiagnostic,
  type MenuVariant,
} from "../schema/venue-ingestion";
import { normalizeMultilingualText, parseTunisianPrice } from "../tunisia/normalize";
import { MAX_MENU_DRAFT_ROWS } from "../vitrine-menu-import";
import {
  isPrivateOrBlockedHost,
  isPublicIpAddress,
} from "../vitrine-website-url";

export type VisionProvider = "gemini" | "openai" | "anthropic";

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
  env?: Record<string, string | undefined>;
}

export interface VisionMenuResult {
  ok: boolean;
  skipped: boolean;
  provider?: VisionProvider;
  items: ExtractedMenuItem[];
  currency: string;
  diagnostics: ExtractionDiagnostic[];
}

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_IMAGES = 4;
const MAX_INLINE_IMAGE_BYTES = 10_000_000;

const DEFAULT_MODELS: Record<VisionProvider, string> = {
  gemini: "gemini-2.0-flash",
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-sonnet-latest",
};

const VISION_SYSTEM_PROMPT = `You extract restaurant and cafe menu items from photos (French, Arabic, Tunisian Darija, English).
Return ONLY valid JSON with shape:
{"currency":"TND","items":[{"name":"string","category":"string","details":"string?","priceMillimes":12500,"priceText":"string?","variants":[{"label":"26cm","priceMillimes":14000}]}]}
Rules:
- Convert prices to integer millimes (1 TND = 1000 millimes, e.g. 12.5 DT -> 12500, 4 DT -> 4000).
- For market/variable prices ("selon arrivage", "au poids", "حسب السوق"), set priceMillimes to null and put the label in priceText.
- Include variants when multiple sizes/portions appear (e.g. 26cm/33cm, S/M/L, Simple/Double).
- Do NOT invent items not visible in the image. If no menu items exist, return {"currency":"TND","items":[]}.`;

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

export function resolveVisionConfig(
  opts?: VisionMenuOptions,
): { provider: VisionProvider; apiKey: string; model: string } | null {
  const directKey = (opts?.apiKey ?? opts?.visionApiKey ?? "").trim();
  if (directKey) {
    const provider: VisionProvider =
      opts?.provider ??
      (opts?.apiBaseUrl ? "openai" : detectProviderFromKey(directKey));
    return {
      provider,
      apiKey: directKey,
      model: opts?.model?.trim() || DEFAULT_MODELS[provider],
    };
  }

  const env = readEnv(opts);
  if (!env) return null;

  const envCandidates: Array<{ provider: VisionProvider; key?: string }> = [
    { provider: "gemini", key: env.GEMINI_API_KEY },
    { provider: "openai", key: env.OPENAI_API_KEY },
    { provider: "anthropic", key: env.ANTHROPIC_API_KEY },
  ];

  if (opts?.provider) {
    const match = envCandidates.find(
      (c) => c.provider === opts.provider && c.key?.trim(),
    );
    if (!match?.key?.trim()) return null;
    return {
      provider: match.provider,
      apiKey: match.key.trim(),
      model: opts.model?.trim() || DEFAULT_MODELS[match.provider],
    };
  }

  for (const candidate of envCandidates) {
    if (candidate.key?.trim()) {
      return {
        provider: candidate.provider,
        apiKey: candidate.key.trim(),
        model: opts?.model?.trim() || DEFAULT_MODELS[candidate.provider],
      };
    }
  }

  return null;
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

function parseVisionPayload(
  rawText: string,
  defaultCurrency: string,
  sourceUrl?: string,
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
  let currency =
    typeof root.currency === "string" && root.currency.trim()
      ? root.currency.trim().toUpperCase()
      : defaultCurrency;

  const items: ExtractedMenuItem[] = [];
  const seen = new Set<string>();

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

    const rawPriceSource =
      rec.priceMillimes !== undefined
        ? rec.priceMillimes
        : rec.price !== undefined
          ? rec.price
          : priceText;
    const normalizedPrice = normalizeMillimesValue(rawPriceSource, currency);
    if (normalizedPrice.currency) currency = normalizedPrice.currency;

    const variants: MenuVariant[] = [];
    if (Array.isArray(rec.variants)) {
      for (const v of rec.variants) {
        if (!v || typeof v !== "object") continue;
        const vr = v as Record<string, unknown>;
        const label = typeof vr.label === "string" ? vr.label.trim() : "";
        const vPrice = normalizeMillimesValue(
          vr.priceMillimes !== undefined ? vr.priceMillimes : vr.price,
          currency,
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

    const candidate = {
      name: name.slice(0, 200),
      category: category.slice(0, 100),
      ...(details ? { details: details.slice(0, 500) } : {}),
      priceMillimes: finalPriceMillimes,
      ...(priceText ? { priceText: priceText.slice(0, 100) } : {}),
      currency,
      ...(variants.length ? { variants } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
      confidence: 0.85,
    };

    const validated = ExtractedMenuItemSchema.safeParse(candidate);
    if (!validated.success) continue;
    const key = `${normalizeMultilingualText(validated.data.name)}:${validated.data.priceMillimes}:${validated.data.priceText ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(validated.data);
  }

  return { items, currency };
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
      items: [],
      currency: defaultCurrency,
      diagnostics,
    };
  }

  const fetchImpl = opts?.fetch ?? globalThis.fetch;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const signal = AbortSignal.timeout(timeoutMs);

  let rawModelText = "";
  try {
    if (config.provider === "openai") {
      const endpoint = buildOpenAiEndpoint(opts?.apiBaseUrl);
      const content: Array<Record<string, unknown>> = [
        { type: "text", text: "Extract all menu items from these images as JSON." },
        ...normalizedImages.map((img) => ({
          type: "image_url",
          image_url: {
            url: img.base64
              ? `data:${img.mimeType || "image/jpeg"};base64,${img.base64}`
              : img.url,
          },
        })),
      ];
      const response = await fetchImpl(endpoint, {
        method: "POST",
        signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: VISION_SYSTEM_PROMPT },
            { role: "user", content },
          ],
        }),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "vision",
          code: response.status === 429 ? "http_429_rate_limited" : `vision_http_${response.status}`,
          message: `OpenAI Vision returned HTTP ${response.status}.`,
          recoverable: response.status === 429 || response.status >= 500,
        });
        return {
          ok: false,
          skipped: false,
          provider: config.provider,
          items: [],
          currency: defaultCurrency,
          diagnostics,
        };
      }
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      rawModelText = data.choices?.[0]?.message?.content ?? "";
    } else if (config.provider === "gemini") {
      const endpoint = buildGeminiEndpoint(config.model, opts?.apiBaseUrl);
      const parts: Array<Record<string, unknown>> = [
        { text: VISION_SYSTEM_PROMPT },
      ];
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
          code: response.status === 429 ? "http_429_rate_limited" : `vision_http_${response.status}`,
          message: `Gemini Vision returned HTTP ${response.status}.`,
          recoverable: response.status === 429 || response.status >= 500,
        });
        return {
          ok: false,
          skipped: false,
          provider: config.provider,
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
      const endpoint = buildAnthropicEndpoint(opts?.apiBaseUrl);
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
          system: VISION_SYSTEM_PROMPT,
          messages: [{ role: "user", content }],
        }),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "vision",
          code: response.status === 429 ? "http_429_rate_limited" : `vision_http_${response.status}`,
          message: `Anthropic Vision returned HTTP ${response.status}.`,
          recoverable: response.status === 429 || response.status >= 500,
        });
        return {
          ok: false,
          skipped: false,
          provider: config.provider,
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
      items: [],
      currency: defaultCurrency,
      diagnostics,
    };
  }

  const parsed = parseVisionPayload(
    rawModelText,
    defaultCurrency,
    normalizedImages[0]?.url,
  );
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
    items: parsed.items,
    currency: parsed.currency,
    diagnostics,
  };
}
