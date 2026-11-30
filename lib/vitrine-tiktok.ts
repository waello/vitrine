import { inspectSource, type SourcePreview } from "./vitrine-source";
import type { ProfilePreview } from "./vitrine-listing-data";

export interface TikTokOEmbedPayload {
  title?: string;
  author_name?: string;
  author_unique_id?: string;
  author_url?: string;
  provider_name?: string;
  thumbnail_url?: string;
  html?: string;
}

// ES2017-safe control & invisible format character stripping (no \p{...} escapes)
const CONTROL_AND_FORMAT_RE =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

export function sanitizeTikTokLabel(raw: string, maxLength = 75): string {
  return raw.replace(CONTROL_AND_FORMAT_RE, "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

export function parseTikTokOEmbedPayload(
  raw: unknown,
): TikTokOEmbedPayload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const payload: TikTokOEmbedPayload = {
    ...(typeof rec.title === "string" ? { title: rec.title } : {}),
    ...(typeof rec.author_name === "string" ? { author_name: rec.author_name } : {}),
    ...(typeof rec.author_unique_id === "string"
      ? { author_unique_id: rec.author_unique_id }
      : {}),
    ...(typeof rec.author_url === "string" ? { author_url: rec.author_url } : {}),
    ...(typeof rec.provider_name === "string"
      ? { provider_name: rec.provider_name }
      : {}),
    ...(typeof rec.thumbnail_url === "string"
      ? { thumbnail_url: rec.thumbnail_url }
      : {}),
    ...(typeof rec.html === "string" ? { html: rec.html } : {}),
  };
  if (
    !payload.author_name &&
    !payload.title &&
    !payload.author_url &&
    !payload.author_unique_id
  ) {
    return null;
  }
  return payload;
}

export async function readTikTokProfile(
  source: SourcePreview,
  signal?: AbortSignal,
): Promise<ProfilePreview | null> {
  if (source.platform !== "TikTok" || source.short || !source.handle) return null;
  const endpoint = new URL("https://www.tiktok.com/oembed");
  endpoint.searchParams.set("url", source.url);
  const timeout = AbortSignal.timeout(5000);
  const response = await fetch(endpoint, {
    redirect: "error",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  if (!response.ok || Number(response.headers.get("content-length")) > 100_000) {
    await response.body?.cancel();
    return null;
  }
  const payload = parseTikTokOEmbedPayload(await response.json());
  if (
    !payload ||
    payload.provider_name !== "TikTok" ||
    typeof payload.author_url !== "string" ||
    typeof payload.author_name !== "string" ||
    typeof payload.html !== "string" ||
    !payload.html.includes('data-embed-type="creator"')
  ) {
    return null;
  }
  const author = inspectSource(payload.author_url);
  if (
    author.platform !== "TikTok" ||
    author.handle?.toLowerCase() !== source.handle.toLowerCase()
  ) {
    return null;
  }
  const name = sanitizeTikTokLabel(payload.author_name, 75);
  return name ? { name, handle: source.handle, url: source.url } : null;
}
