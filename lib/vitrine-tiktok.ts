import { inspectSource, type SourcePreview } from "./vitrine-source";
import type { ProfilePreview } from "./vitrine-listing-data";

export async function readTikTokProfile(source: SourcePreview, signal?: AbortSignal): Promise<ProfilePreview | null> {
  if (source.platform !== "TikTok" || source.short || !source.handle) return null;
  const endpoint = new URL("https://www.tiktok.com/oembed");
  endpoint.searchParams.set("url", source.url);
  const timeout = AbortSignal.timeout(5000);
  const response = await fetch(endpoint, {
    redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  if (!response.ok || Number(response.headers.get("content-length")) > 100_000) {
    await response.body?.cancel();
    return null;
  }
  const payload = await response.json() as { author_url?: string; author_name?: string; provider_name?: string; html?: string };
  if (payload.provider_name !== "TikTok" || typeof payload.author_url !== "string" || typeof payload.author_name !== "string" ||
      typeof payload.html !== "string" || !payload.html.includes('data-embed-type="creator"')) return null;
  const author = inspectSource(payload.author_url);
  if (author.platform !== "TikTok" || author.handle?.toLowerCase() !== source.handle.toLowerCase()) return null;
  const name = payload.author_name.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 75);
  return name ? { name, handle: source.handle, url: source.url } : null;
}
