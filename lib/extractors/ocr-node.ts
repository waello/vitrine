import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "tesseract.js";
import {
  ExtractedMenuItemSchema,
  type ExtractedMenuItem,
  type ExtractionDiagnostic,
  type TransportOptions,
} from "../schema/venue-ingestion";
import { normalizeMultilingualText } from "../tunisia/normalize";
import { galleryMenuPage } from "../vitrine-gallery-menu";
import {
  MAX_MENU_DRAFT_ROWS,
  menuRowsFromPhotoText,
  parseMenuTextToItems,
  toExtractedMenuItem,
  type MenuDraftRow,
} from "../vitrine-menu-import";
import { assertSafePublicUrl } from "../vitrine-source-resolve";

export interface NodeOcrOptions {
  langs?: string[];
  ocrRunner?: (imageUrl: string) => Promise<string>;
  fetch?: typeof fetch;
  resolveDns?: (host: string) => Promise<string[]>;
  langPath?: string;
  timeoutMs?: number;
  tnd?: boolean;
  maxBytes?: number;
}

export interface NodeOcrResult {
  ok: boolean;
  text: string;
  rows: MenuDraftRow[];
  items: ExtractedMenuItem[];
  currency: string;
  diagnostics: ExtractionDiagnostic[];
}

const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_MAX_BYTES = 12_000_000;

function isNodeRuntime(): boolean {
  return (
    typeof process !== "undefined" &&
    Boolean(process.versions?.node)
  );
}

function resolveLocalOcrConfig(opts?: NodeOcrOptions): {
  langPath: string | undefined;
  langs: string[];
} {
  const defaultDir = resolve(process.cwd(), "public/ocr");
  const candidateDir = opts?.langPath || (existsSync(defaultDir) ? defaultDir : undefined);

  const requested = opts?.langs && opts.langs.length > 0 ? opts.langs : ["eng", "fra", "ara"];
  if (!candidateDir) {
    return {
      langPath: undefined,
      langs: requested.length ? requested : ["eng", "fra"],
    };
  }

  const available = requested.filter(
    (lang) =>
      existsSync(resolve(candidateDir, `${lang}.traineddata.gz`)) ||
      existsSync(resolve(candidateDir, `${lang}.traineddata`)),
  );

  return {
    langPath: candidateDir,
    langs: available.length ? available : ["eng", "fra"],
  };
}

function decodeDataImageUrl(dataUrl: string): Uint8Array | null {
  const match = dataUrl.match(/^data:image\/(?:jpeg|jpg|png|webp|bmp|gif);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  try {
    return new Uint8Array(Buffer.from(match[1].replace(/\s+/g, ""), "base64"));
  } catch {
    return null;
  }
}

export function hasValidImageMagicBytes(bytes: Uint8Array): boolean {
  if (!bytes || bytes.byteLength < 12) return false;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return true;
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return true;
  }
  // GIF: GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return true;
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return true;
  }
  // BMP: BM
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return true;
  }
  return false;
}

async function fetchImageBufferSafe(
  imageUrl: string,
  opts?: NodeOcrOptions,
): Promise<{ bytes: Uint8Array | null; diagnostic?: ExtractionDiagnostic }> {
  if (imageUrl.startsWith("data:")) {
    const decoded = decodeDataImageUrl(imageUrl);
    if (!decoded || decoded.byteLength === 0) {
      return {
        bytes: null,
        diagnostic: {
          stage: "ocr",
          code: "ocr_invalid_data_url",
          message: "Invalid base64 image data URL.",
          recoverable: false,
        },
      };
    }
    return { bytes: decoded };
  }

  let parsed: URL;
  try {
    parsed = new URL(imageUrl);
  } catch {
    return {
      bytes: null,
      diagnostic: {
        stage: "ocr",
        code: "ocr_invalid_url",
        message: "Invalid image URL for OCR.",
        recoverable: false,
      },
    };
  }

  const safety = await assertSafePublicUrl(parsed, {
    resolveDns: opts?.resolveDns,
    fetch: opts?.fetch,
  });
  if (!safety.ok) {
    return {
      bytes: null,
      diagnostic: {
        stage: "ocr",
        code: "ssrf_blocked",
        message: safety.reason || "Blocked non-public image URL for OCR.",
        recoverable: false,
      },
    };
  }

  const fetchImpl = opts?.fetch ?? globalThis.fetch;
  const maxBytes = opts?.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  try {
    const response = await fetchImpl(parsed.href, {
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: "image/jpeg,image/png,image/webp,*/*;q=0.5" },
    });
    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    const contentLength = Number(response.headers.get("content-length"));
    if (
      !response.ok ||
      !response.body ||
      (contentType && !contentType.startsWith("image/")) ||
      (Number.isFinite(contentLength) && contentLength > maxBytes)
    ) {
      await response.body?.cancel().catch(() => {});
      return {
        bytes: null,
        diagnostic: {
          stage: "ocr",
          code: `ocr_image_http_${response.status}`,
          message: `Could not download OCR image (HTTP ${response.status}).`,
          recoverable: true,
        },
      };
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        return {
          bytes: null,
          diagnostic: {
            stage: "ocr",
            code: "ocr_image_too_large",
            message: `OCR image exceeded ${maxBytes} byte limit.`,
            recoverable: true,
          },
        };
      }
      chunks.push(value);
    }

    const combined = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bytes: combined };
  } catch (error) {
    const isTimeout =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      bytes: null,
      diagnostic: {
        stage: "ocr",
        code: isTimeout ? "ocr_timeout" : "ocr_fetch_failed",
        message:
          error instanceof Error ? error.message : "Failed to fetch image for OCR.",
        recoverable: true,
      },
    };
  }
}

function mergeRowsAndItems(
  rowsList: MenuDraftRow[],
  currency: string,
  sourceUrl?: string,
): { rows: MenuDraftRow[]; items: ExtractedMenuItem[] } {
  const rows: MenuDraftRow[] = [];
  const items: ExtractedMenuItem[] = [];
  const seen = new Set<string>();

  for (const row of rowsList) {
    if (rows.length >= MAX_MENU_DRAFT_ROWS) break;
    const item = toExtractedMenuItem(row, {
      currency: currency || "TND",
      sourceUrl,
      confidence: 0.72,
    });
    const validated = ExtractedMenuItemSchema.safeParse(item);
    if (!validated.success) continue;
    const key = `${normalizeMultilingualText(validated.data.name)}:${validated.data.priceMillimes}:${validated.data.priceText ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
    items.push(validated.data);
  }
  return { rows, items };
}

export function extractMenuFromOcrText(
  text: string,
  opts?: {
    defaultCurrency?: string;
    allowBare?: boolean;
    sourceUrl?: string;
    confidence?: number;
  },
): ExtractedMenuItem[] {
  if (!text || !text.trim()) return [];
  const rawItems = parseMenuTextToItems(text, {
    defaultCurrency: opts?.defaultCurrency || "TND",
    allowBare: opts?.allowBare ?? true,
    sourceUrl: opts?.sourceUrl,
    confidence: opts?.confidence ?? 0.72,
  });
  const out: ExtractedMenuItem[] = [];
  const seen = new Set<string>();
  for (const candidate of rawItems) {
    if (out.length >= MAX_MENU_DRAFT_ROWS) break;
    const validated = ExtractedMenuItemSchema.safeParse(candidate);
    if (!validated.success) continue;
    const key = `${normalizeMultilingualText(validated.data.name)}:${validated.data.priceMillimes}:${validated.data.priceText ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(validated.data);
  }
  return out;
}

async function runTesseractOnBuffers(
  inputs: Array<{ bytes: Uint8Array; sourceUrl?: string }>,
  opts?: NodeOcrOptions,
): Promise<{
  pages: Array<{ text: string; data: Page; sourceUrl?: string }>;
  diagnostics: ExtractionDiagnostic[];
}> {
  const diagnostics: ExtractionDiagnostic[] = [];
  if (!isNodeRuntime()) {
    diagnostics.push({
      stage: "ocr",
      code: "ocr_runtime_unsupported",
      message: "Node OCR requires a Node.js runtime or an injected ocrRunner.",
      recoverable: true,
    });
    return { pages: [], diagnostics };
  }

  const validInputs: Array<{ bytes: Uint8Array; sourceUrl?: string }> = [];
  for (const input of inputs) {
    if (!hasValidImageMagicBytes(input.bytes)) {
      diagnostics.push({
        stage: "ocr",
        code: "ocr_invalid_image",
        message: "Skipped corrupted or non-image buffer before OCR.",
        recoverable: true,
      });
      continue;
    }
    validInputs.push(input);
  }
  if (!validInputs.length) {
    return { pages: [], diagnostics };
  }

  const { langPath, langs } = resolveLocalOcrConfig(opts);
  const { createWorker, PSM } = await import("tesseract.js");
  const workerErrors: string[] = [];
  const workerOptions = {
    ...(langPath ? { langPath } : {}),
    cacheMethod: "none",
    errorHandler: (err: unknown) => {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === "string"
            ? err
            : "Tesseract worker error.";
      workerErrors.push(msg);
    },
  };
  const worker = await createWorker(langs.join("+"), 1, workerOptions);

  try {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
    });
    const pages: Array<{ text: string; data: Page; sourceUrl?: string }> = [];
    for (const input of validInputs) {
      try {
        const result = await worker.recognize(Buffer.from(input.bytes), {}, { blocks: true });
        pages.push({
          text: result.data.text ?? "",
          data: result.data,
          sourceUrl: input.sourceUrl,
        });
      } catch (error) {
        const rawMsg =
          error instanceof Error
            ? error.message.trim()
            : typeof error === "string"
              ? error.trim()
              : workerErrors.at(-1) || "";
        diagnostics.push({
          stage: "ocr",
          code: "ocr_failed",
          message: (rawMsg || "Tesseract recognition failed.").slice(0, 1000),
          recoverable: true,
        });
      }
    }
    return { pages, diagnostics };
  } finally {
    await worker.terminate().catch(() => {});
  }
}

export async function extractMenuFromImageBuffer(
  buffer: Uint8Array,
  opts?: NodeOcrOptions & { sourceUrl?: string },
): Promise<NodeOcrResult> {
  const tnd = opts?.tnd ?? true;
  const diagnostics: ExtractionDiagnostic[] = [];

  if (!buffer || buffer.byteLength === 0) {
    diagnostics.push({
      stage: "ocr",
      code: "ocr_empty",
      message: "Empty image buffer provided to OCR.",
      recoverable: true,
    });
    return { ok: false, text: "", rows: [], items: [], currency: "TND", diagnostics };
  }

  if (!hasValidImageMagicBytes(buffer)) {
    diagnostics.push({
      stage: "ocr",
      code: "ocr_invalid_image",
      message: "Invalid or corrupted image bytes provided to OCR.",
      recoverable: true,
    });
    return { ok: false, text: "", rows: [], items: [], currency: "TND", diagnostics };
  }

  try {
    const { pages, diagnostics: tessDiag } = await runTesseractOnBuffers(
      [{ bytes: buffer, sourceUrl: opts?.sourceUrl }],
      opts,
    );
    diagnostics.push(...tessDiag);
    const page = pages[0];
    if (!page) {
      return { ok: false, text: "", rows: [], items: [], currency: "TND", diagnostics };
    }

    const layout = galleryMenuPage(page.data, tnd);
    const textRows = menuRowsFromPhotoText(page.text, {
      defaultCurrency: layout.currency || "TND",
      allowBare: tnd,
    });
    const currency = layout.currency || "TND";
    const merged = mergeRowsAndItems(
      [...layout.rows, ...textRows],
      currency,
      opts?.sourceUrl,
    );

    if (merged.items.length === 0) {
      diagnostics.push({
        stage: "ocr",
        code: "ocr_empty",
        message: "OCR completed but found no menu items.",
        recoverable: true,
      });
    }

    return {
      ok: merged.items.length > 0,
      text: page.text,
      rows: merged.rows,
      items: merged.items,
      currency,
      diagnostics,
    };
  } catch (error) {
    diagnostics.push({
      stage: "ocr",
      code: "ocr_failed",
      message: error instanceof Error ? error.message : "Node OCR failed.",
      recoverable: true,
    });
    return { ok: false, text: "", rows: [], items: [], currency: "TND", diagnostics };
  }
}

export async function extractMenuFromImageUrl(
  imageUrl: string,
  opts?: NodeOcrOptions,
): Promise<NodeOcrResult> {
  const tnd = opts?.tnd ?? true;
  const diagnostics: ExtractionDiagnostic[] = [];

  // Injectable ocrRunner fast path (100% deterministic offline testing)
  if (opts?.ocrRunner) {
    try {
      const text = await opts.ocrRunner(imageUrl);
      const rows = menuRowsFromPhotoText(text, {
        defaultCurrency: "TND",
        allowBare: tnd,
      });
      const merged = mergeRowsAndItems(rows, "TND", imageUrl);
      if (merged.items.length === 0) {
        diagnostics.push({
          stage: "ocr",
          code: "ocr_empty",
          message: "OCR runner returned no recognizable menu items.",
          recoverable: true,
        });
      }
      return {
        ok: merged.items.length > 0,
        text,
        rows: merged.rows,
        items: merged.items,
        currency: "TND",
        diagnostics,
      };
    } catch (error) {
      const isTimeout =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      diagnostics.push({
        stage: "ocr",
        code: isTimeout ? "ocr_timeout" : "ocr_failed",
        message: error instanceof Error ? error.message : "OCR runner failed.",
        recoverable: true,
      });
      return { ok: false, text: "", rows: [], items: [], currency: "TND", diagnostics };
    }
  }

  const fetched = await fetchImageBufferSafe(imageUrl, opts);
  if (!fetched.bytes) {
    if (fetched.diagnostic) diagnostics.push(fetched.diagnostic);
    return { ok: false, text: "", rows: [], items: [], currency: "TND", diagnostics };
  }

  return extractMenuFromImageBuffer(fetched.bytes, {
    ...opts,
    sourceUrl: imageUrl,
  });
}

export async function extractMenuFromImages(
  imageUrls: string[],
  opts?: NodeOcrOptions,
): Promise<NodeOcrResult> {
  const tnd = opts?.tnd ?? true;
  const diagnostics: ExtractionDiagnostic[] = [];
  if (!imageUrls.length) {
    diagnostics.push({
      stage: "ocr",
      code: "ocr_empty",
      message: "No images provided for OCR.",
      recoverable: true,
    });
    return { ok: false, text: "", rows: [], items: [], currency: "TND", diagnostics };
  }

  // Injectable ocrRunner path
  if (opts?.ocrRunner) {
    const texts: string[] = [];
    const allRows: MenuDraftRow[] = [];
    for (const url of imageUrls) {
      const res = await extractMenuFromImageUrl(url, opts);
      if (res.text) texts.push(res.text);
      allRows.push(...res.rows);
      diagnostics.push(...res.diagnostics);
    }
    const merged = mergeRowsAndItems(allRows, "TND", imageUrls[0]);
    return {
      ok: merged.items.length > 0,
      text: texts.join("\n\n"),
      rows: merged.rows,
      items: merged.items,
      currency: "TND",
      diagnostics,
    };
  }

  // Real Node tesseract.js path — download all buffers then reuse single worker
  const downloaded: Array<{ bytes: Uint8Array; sourceUrl: string }> = [];
  for (const url of imageUrls) {
    const fetched = await fetchImageBufferSafe(url, opts);
    if (fetched.bytes) {
      downloaded.push({ bytes: fetched.bytes, sourceUrl: url });
    } else if (fetched.diagnostic) {
      diagnostics.push(fetched.diagnostic);
    }
  }

  if (!downloaded.length) {
    return { ok: false, text: "", rows: [], items: [], currency: "TND", diagnostics };
  }

  try {
    const { pages, diagnostics: tessDiag } = await runTesseractOnBuffers(
      downloaded,
      opts,
    );
    diagnostics.push(...tessDiag);
    const texts: string[] = [];
    const allRows: MenuDraftRow[] = [];
    let currency = "TND";
    for (const page of pages) {
      if (page.text) texts.push(page.text);
      const layout = galleryMenuPage(page.data, tnd);
      if (layout.currency) currency = layout.currency;
      const textRows = menuRowsFromPhotoText(page.text, {
        defaultCurrency: currency,
        allowBare: tnd,
      });
      allRows.push(...layout.rows, ...textRows);
    }
    const merged = mergeRowsAndItems(allRows, currency, imageUrls[0]);
    return {
      ok: merged.items.length > 0,
      text: texts.join("\n\n"),
      rows: merged.rows,
      items: merged.items,
      currency,
      diagnostics,
    };
  } catch (error) {
    diagnostics.push({
      stage: "ocr",
      code: "ocr_failed",
      message: error instanceof Error ? error.message : "Node OCR batch failed.",
      recoverable: true,
    });
    return { ok: false, text: "", rows: [], items: [], currency: "TND", diagnostics };
  }
}

export async function recognizeMenuImageNode(
  imageUrl: string,
  opts?: NodeOcrOptions | TransportOptions,
): Promise<string> {
  const result = await extractMenuFromImageUrl(imageUrl, opts as NodeOcrOptions);
  return result.text;
}

export function createNodeOcrRunner(
  opts?: NodeOcrOptions,
): (imageUrl: string) => Promise<string> {
  return (imageUrl: string) => recognizeMenuImageNode(imageUrl, opts);
}

export function createSidecarOcrRunner(
  opts?: Pick<
    TransportOptions,
    "sidecarFetcher" | "sidecarUrl" | "sidecarUrls" | "sidecarToken" | "fetch" | "timeoutMs"
  >,
): ((imageUrl: string) => Promise<string>) | undefined {
  const fetcher = opts?.sidecarFetcher;
  const directBase =
    opts?.sidecarUrl?.trim() || opts?.sidecarUrls?.[0]?.trim() || "";
  if (!fetcher && !directBase) return undefined;

  const fetchImpl = fetcher ? fetcher.fetch : opts?.fetch ?? globalThis.fetch;
  const endpoint = fetcher
    ? "https://maps-import.invalid/ocr"
    : `${directBase.replace(/\/+$/, "")}/ocr`;
  const timeoutMs = Math.min(opts?.timeoutMs ?? 20_000, 25_000);

  return async (imageUrl: string): Promise<string> => {
    const trimmed = imageUrl.trim();
    if (!trimmed) return "";
    const payload = trimmed.startsWith("data:")
      ? { base64: trimmed }
      : { url: trimmed };
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (opts?.sidecarToken?.trim()) {
      headers.Authorization = `Bearer ${opts.sidecarToken.trim()}`;
    }
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return "";
    }
    const data = (await res.json()) as { text?: unknown };
    return typeof data.text === "string" ? data.text : "";
  };
}

export function resolveInternalOcrRunner(
  opts?: TransportOptions,
): ((imageUrl: string) => Promise<string>) | undefined {
  if (opts?.ocrRunner) return opts.ocrRunner;
  const sidecarRunner = createSidecarOcrRunner(opts);
  if (sidecarRunner) return sidecarRunner;
  if (isNodeRuntime()) {
    return createNodeOcrRunner({
      fetch: opts?.fetch,
      resolveDns: opts?.resolveDns,
      timeoutMs: opts?.timeoutMs,
    });
  }
  return undefined;
}
