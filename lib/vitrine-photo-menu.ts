import { parseHTML } from "linkedom";
import type { TransportOptions } from "./schema/venue-ingestion";
import { normalizeTunisianPhone } from "./tunisia/normalize";
import type { MapsEvidence } from "./vitrine-maps-data";
import type { WebsiteImport } from "./vitrine-website-data";

const DIRECTORY_ORIGIN = "https://restaurantguru.com";
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

type PhotoSource = Pick<
  WebsiteImport,
  "menuUrl" | "menuPages" | "menu" | "currency" | "menuImage"
>;

const slug = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "");
const digits = (s: string) => s.replace(/\D/g, "");

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function isAllowedDirectoryHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "restaurantguru.com" ||
    host.endsWith(".restaurantguru.com")
  );
}

async function fetchBoundedBytes(
  initialUrl: string,
  maxBytes: number,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
): Promise<Uint8Array | null> {
  let currentUrl: URL;
  try {
    currentUrl = new URL(initialUrl);
  } catch {
    return null;
  }

  for (let hop = 0; hop < 3; hop++) {
    if (
      currentUrl.protocol !== "https:" ||
      !isAllowedDirectoryHost(currentUrl.hostname)
    ) {
      return null;
    }

    let response: Response;
    try {
      response = await fetchImpl(currentUrl.href, {
        redirect: "manual",
        signal,
      });
    } catch {
      return null;
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location) return null;
      try {
        currentUrl = new URL(location, currentUrl);
        continue;
      } catch {
        return null;
      }
    }

    const contentLength = Number(response.headers.get("content-length"));
    if (
      !response.ok ||
      !response.body ||
      (Number.isFinite(contentLength) && contentLength > maxBytes)
    ) {
      await response.body?.cancel().catch(() => {});
      return null;
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) {
          const out = new Uint8Array(size);
          let offset = 0;
          for (const part of chunks) {
            out.set(part, offset);
            offset += part.byteLength;
          }
          return out;
        }
        size += chunk.value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => {});
          return null;
        }
        chunks.push(chunk.value);
      }
    } catch {
      await reader.cancel().catch(() => {});
      return null;
    }
  }
  return null;
}

function phonesMatch(rawA: string, rawB: string): boolean {
  const tnA = normalizeTunisianPhone(rawA);
  const tnB = normalizeTunisianPhone(rawB);
  if (tnA && tnB) return tnA === tnB;
  const dA = digits(rawA);
  const dB = digits(rawB);
  if (dA.length < 8 || dB.length < 8) return false;
  return dA === dB || dA.slice(-8) === dB.slice(-8);
}

export async function findPhotoMenu(
  maps: MapsEvidence,
  requestSignal: AbortSignal,
  opts?: TransportOptions,
): Promise<PhotoSource | null> {
  const phoneDigits = digits(maps.phone || "");
  if (phoneDigits.length < 8) return null;

  const name = slug(maps.name || "");
  const town = slug(
    ((maps.address || "").split(",").at(-2) || "").replace(/\b\d{4,6}\b/g, ""),
  );
  if (!name || !town) return null;

  const fetchImpl = opts?.fetch ?? globalThis.fetch;
  const timeoutMs = opts?.timeoutMs ?? 12_000;
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(timeoutMs)]);

  for (const path of [`${name}-${town}`, name]) {
    if (signal.aborted) return null;
    const menuUrl = `${DIRECTORY_ORIGIN}/${path}/menu`;
    const htmlBytes = await fetchBoundedBytes(menuUrl, 900_000, signal, fetchImpl);
    if (!htmlBytes) continue;

    const htmlText = new TextDecoder().decode(htmlBytes);
    const { document } = parseHTML(htmlText);
    const hasPhoneMatch = [...document.querySelectorAll('a[href^="tel:"]')].some(
      (anchor) => phonesMatch(anchor.getAttribute("href") || "", maps.phone),
    );
    if (!hasPhoneMatch) continue;

    const menuPages = [
      ...new Set(
        [...document.querySelectorAll("img[data-href],img[data-src]")].flatMap(
          (img) => {
            const href =
              img.getAttribute("data-href") || img.getAttribute("data-src") || "";
            const altSlug = slug(img.getAttribute("alt") || "").toLowerCase();
            return altSlug.includes(name.toLowerCase()) &&
              altSlug.includes("menu") &&
              /^https:\/\/menu\d+\.restaurantguru\.com\/m\d+\/[\w.%+-]+\.jpg$/i.test(
                href,
              )
              ? [href]
              : [];
          },
        ),
      ),
    ].slice(0, 8);

    if (!menuPages.length) continue;

    const image = await fetchBoundedBytes(
      menuPages[0],
      1_500_000,
      signal,
      fetchImpl,
    ).catch(() => null);

    return {
      menuUrl,
      menuPages,
      menu: [],
      currency: /tunisia|tunisie|تونس/i.test(maps.address || "") ? "TND" : "",
      menuImage:
        image && image.length >= 2 && image[0] === 255 && image[1] === 216
          ? {
              url: menuPages[0],
              type: "image/jpeg",
              data: bytesToBase64(image),
            }
          : undefined,
    };
  }
  return null;
}
