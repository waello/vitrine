"use client";

import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import type {
  MapsMenuScraperAgentRunTrace,
  MapsMenuScraperStats,
  MenuScraperDatasetRow,
  MenuScraperMode,
} from "../lib/extractors/maps-menu-scraper";
import type { VisionRuntimeStatus } from "../lib/extractors/vision-menu";
import type {
  ExtractedVenue,
  ExtractionDiagnostic,
} from "../lib/schema/venue-ingestion";
import { submitJson } from "./vitrine-forms";
import { Icon } from "./vitrine-ui";

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_UPLOAD_FILES = 4;

interface UploadedPhoto {
  name: string;
  mimeType: string;
  base64: string;
  sizeBytes: number;
}

interface ScraperStatusResponse {
  vision: VisionRuntimeStatus;
  availableModels: string[];
  googlePlacesConfigured: boolean;
  sidecarConfigured: boolean;
  internalOcrAvailable?: boolean;
}

interface SavedVenueSummary {
  slug: string;
  name: string;
  action: string;
  menuCount: number;
}

interface ScraperRunResponse {
  ok: boolean;
  items: MenuScraperDatasetRow[];
  venues?: ExtractedVenue[];
  agentTrace?: MapsMenuScraperAgentRunTrace[];
  savedVenues?: SavedVenueSummary[];
  stats: MapsMenuScraperStats;
  diagnostics: ExtractionDiagnostic[];
  vision: VisionRuntimeStatus;
}

const CSV_COLUMNS = [
  "placeId",
  "placeName",
  "placeUrl",
  "category",
  "name",
  "description",
  "price",
  "currency",
  "priceText",
  "language",
  "confidence",
  "menuImageUrl",
  "scrapedAt",
] as const;

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildClientCsv(rows: readonly MenuScraperDatasetRow[]): string {
  const lines: string[] = [CSV_COLUMNS.join(",")];
  for (const row of rows) {
    lines.push(CSV_COLUMNS.map((col) => escapeCsvCell(row[col])).join(","));
  }
  return lines.join("\n") + "\n";
}

function triggerDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function confidencePillClass(confidence: number): string {
  if (confidence >= 0.85) return "status-pill status-confirmed";
  if (confidence >= 0.6) return "status-pill status-seated";
  return "status-pill status-cancelled";
}

function splitLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function VitrineMenuScraperAdmin({
  initialStatus,
}: {
  initialStatus: ScraperStatusResponse;
}) {
  const [status, setStatus] = useState<ScraperStatusResponse>(initialStatus);

  // Inputs
  const [startUrlsText, setStartUrlsText] = useState("");
  const [placeIdsText, setPlaceIdsText] = useState("");
  const [textQueriesText, setTextQueriesText] = useState("");
  const [imageUrlsText, setImageUrlsText] = useState("");
  const [directPlaceName, setDirectPlaceName] = useState("");
  const [uploadedPhotos, setUploadedPhotos] = useState<UploadedPhoto[]>([]);

  // OpenAI & extraction controls
  const [mode, setMode] = useState<MenuScraperMode>("hybrid");
  const [agentMaxSteps, setAgentMaxSteps] = useState(6);
  const [selectedModel, setSelectedModel] = useState(
    initialStatus.vision.model || "gpt-6-luna",
  );
  const [customModel, setCustomModel] = useState("");
  const [openaiApiKey, setOpenaiApiKey] = useState("");
  const [testingKey, setTestingKey] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    latencyMs?: number;
  } | null>(null);
  const [menuLanguage, setMenuLanguage] = useState("");
  const [defaultCurrency, setDefaultCurrency] = useState("TND");
  const [maxMenuImages, setMaxMenuImages] = useState(4);
  const [maxItems, setMaxItems] = useState(100);
  const [maxPlacesPerQuery, setMaxPlacesPerQuery] = useState(5);
  const [minConfidence, setMinConfidence] = useState(0);
  const [preferVision, setPreferVision] = useState(true);
  const [saveToCatalog, setSaveToCatalog] = useState(false);

  // Execution state
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<ScraperRunResponse | null>(null);

  // QA filter state
  const [searchFilter, setSearchFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [qaConfidenceFloor, setQaConfidenceFloor] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function refreshStatus() {
      try {
        const res = await fetch("/api/admin/menu-scraper", {
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const next = (await res.json()) as ScraperStatusResponse;
        if (!cancelled) setStatus(next);
      } catch {
        // Keep initial SSR status
      }
    }
    void refreshStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handlePhotoUpload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;
    setError("");

    const remainingSlots = MAX_UPLOAD_FILES - uploadedPhotos.length;
    if (remainingSlots <= 0) {
      setError(`Maximum ${MAX_UPLOAD_FILES} uploaded menu photos per run.`);
      return;
    }

    const added: UploadedPhoto[] = [];
    for (const file of files.slice(0, remainingSlots)) {
      if (!file.type.startsWith("image/")) {
        setError(`Skipped non-image file: ${file.name}`);
        continue;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        setError(`${file.name} exceeds the 5 MB per-photo limit.`);
        continue;
      }
      try {
        const base64 = await fileToBase64(file);
        added.push({
          name: file.name,
          mimeType: file.type || "image/jpeg",
          base64,
          sizeBytes: file.size,
        });
      } catch {
        setError(`Could not read image file: ${file.name}`);
      }
    }
    if (added.length > 0) {
      setUploadedPhotos((prev) => [...prev, ...added]);
    }
  }

  const hasInputs = Boolean(
    startUrlsText.trim() ||
      placeIdsText.trim() ||
      textQueriesText.trim() ||
      imageUrlsText.trim() ||
      uploadedPhotos.length > 0,
  );

  async function handleRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running || !hasInputs) return;

    setRunning(true);
    setError("");
    setNotice("");
    setCopied(false);

    const effectiveModel =
      selectedModel === "__custom__"
        ? customModel.trim() || undefined
        : selectedModel.trim() || undefined;

    try {
      const data = await submitJson<ScraperRunResponse>(
        "/api/admin/menu-scraper",
        {
          startUrls: splitLines(startUrlsText),
          placeIds: splitLines(placeIdsText),
          textQueries: splitLines(textQueriesText),
          imageUrls: splitLines(imageUrlsText),
          inlineImages: uploadedPhotos.map((p) => ({
            base64: p.base64,
            mimeType: p.mimeType,
            label: p.name,
          })),
          placeName: directPlaceName.trim() || undefined,
          mode,
          agentMaxSteps,
          maxPlacesPerQuery,
          maxMenuImages,
          maxItems,
          menuLanguage: menuLanguage || undefined,
          defaultCurrency,
          minConfidence,
          preferVision,
          visionModel: effectiveModel,
          openaiApiKey: openaiApiKey.trim() || undefined,
          saveToCatalog,
        },
      );
      setResult(data);
      setStatus((prev) => ({ ...prev, vision: data.vision }));
      setQaConfidenceFloor(0);
      setCategoryFilter("");
      setSearchFilter("");
      setNotice(
        `Extracted ${data.stats.itemsExtracted} unique menu ${
          data.stats.itemsExtracted === 1 ? "item" : "items"
        } via ${data.stats.mode} (OCR: ${data.stats.ocrPhotosProcessed}, Text LLM: ${data.stats.textLlmCalls}, Vision: ${data.stats.visionPhotosAnalyzed}${
          data.stats.agentSteps > 0 ? `, Agent steps: ${data.stats.agentSteps}` : ""
        } in ${(data.stats.durationMs / 1000).toFixed(1)}s).`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Menu scraper request failed.",
      );
    } finally {
      setRunning(false);
    }
  }

  async function handleTestConnection() {
    if (testingKey) return;
    setTestingKey(true);
    setTestResult(null);
    const effectiveModel =
      selectedModel === "__custom__"
        ? customModel.trim() || undefined
        : selectedModel.trim() || undefined;
    try {
      const res = await submitJson<{
        ok: boolean;
        message: string;
        latencyMs?: number;
      }>("/api/admin/menu-scraper", {
        action: "test-connection",
        visionModel: effectiveModel,
        openaiApiKey: openaiApiKey.trim() || undefined,
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        message:
          err instanceof Error ? err.message : "Connection test failed.",
      });
    } finally {
      setTestingKey(false);
    }
  }

  const categories = useMemo(() => {
    if (!result) return [];
    const set = new Set<string>();
    for (const row of result.items) {
      if (row.category) set.add(row.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [result]);

  const filteredItems = useMemo(() => {
    if (!result) return [];
    const q = searchFilter.trim().toLowerCase();
    return result.items.filter((row) => {
      if (row.confidence < qaConfidenceFloor) return false;
      if (categoryFilter && (row.category || "") !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        (row.description?.toLowerCase().includes(q) ?? false) ||
        (row.category?.toLowerCase().includes(q) ?? false) ||
        row.placeName.toLowerCase().includes(q)
      );
    });
  }, [result, searchFilter, categoryFilter, qaConfidenceFloor]);

  async function handleCopyJson() {
    if (!filteredItems.length) return;
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(filteredItems, null, 2),
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy JSON to clipboard.");
    }
  }

  return (
    <div style={{ display: "grid", gap: "24px" }}>
      <section className="panel admin-directory">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "12px",
            marginBottom: "12px",
          }}
        >
          <div>
            <h2 style={{ margin: "0 0 4px" }}>
              OpenAI LLM, Internal OCR &amp; Agent status
            </h2>
            <p className="form-help" style={{ margin: 0 }}>
              Uses the official OpenAI API (
              <code>https://api.openai.com/v1</code>) with{" "}
              <code>gpt-6-luna</code> by default. Set{" "}
              <code>OPENAI_API_KEY</code> in <code>.dev.vars</code> /{" "}
              <code>.env.local</code> or Cloudflare secrets, or paste a session
              key below.
            </p>
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <span
              className={
                status.vision.configured || Boolean(openaiApiKey.trim())
                  ? "status-pill status-confirmed"
                  : "status-pill status-cancelled"
              }
            >
              {openaiApiKey.trim()
                ? `Session OpenAI Key · ${selectedModel === "__custom__" ? customModel || "custom" : selectedModel}`
                : status.vision.configured
                  ? `Server LLM Ready · ${status.vision.provider ?? "openai"} (${status.vision.model})`
                  : "LLM Not Configured"}
            </span>
            <span
              className={
                status.internalOcrAvailable
                  ? "status-pill status-confirmed"
                  : "status-pill status-completed"
              }
            >
              {status.internalOcrAvailable
                ? "Internal OCR: Ready (Free)"
                : "Internal OCR: Sidecar Required"}
            </span>
            {status.vision.customBaseUrl && status.vision.baseUrlHost && (
              <span className="status-pill status-seated">
                Endpoint: {status.vision.baseUrlHost}
              </span>
            )}
            <span
              className={
                status.googlePlacesConfigured
                  ? "status-pill status-confirmed"
                  : "status-pill status-completed"
              }
            >
              {status.googlePlacesConfigured
                ? "Google Places API: Active"
                : "Google Places API: Local/Direct Fallback"}
            </span>
            <span
              className={
                status.sidecarConfigured
                  ? "status-pill status-confirmed"
                  : "status-pill status-completed"
              }
            >
              {status.sidecarConfigured
                ? "Maps Sidecar: Active"
                : "Maps Sidecar: Direct HTTP"}
            </span>
          </div>
        </div>

        <div
          className="form-row"
          style={{ alignItems: "flex-end", marginTop: "12px" }}
        >
          <label style={{ flex: 1 }}>
            OpenAI API Key{" "}
            <small>
              {status.vision.configured
                ? "Optional override — leave blank to use server OPENAI_API_KEY"
                : "Paste your official OpenAI sk-... key (memory-only, never stored in DB)"}
            </small>
            <input
              type="password"
              autoComplete="off"
              value={openaiApiKey}
              placeholder="sk-proj-..."
              onChange={(e) => setOpenaiApiKey(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="button button-neutral"
            disabled={
              testingKey ||
              (!status.vision.configured && !openaiApiKey.trim())
            }
            onClick={() => void handleTestConnection()}
          >
            {testingKey ? "Testing…" : "Test OpenAI connection"}
          </button>
        </div>

        {testResult && (
          <p
            className={testResult.ok ? "form-success" : "form-error"}
            role="status"
            style={{ margin: "10px 0 0" }}
          >
            {testResult.message}
            {testResult.latencyMs ? ` (${testResult.latencyMs} ms)` : ""}
          </p>
        )}
      </section>

      <section className="panel admin-directory">
        <h2>Scrape Google Maps venues &amp; menus</h2>
        <form
          className="setup-form"
          style={{ padding: 0 }}
          onSubmit={handleRun}
        >
          <div className="form-row">
            <label>
              Extraction engine{" "}
              <small>Choose cost vs. autonomous depth</small>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as MenuScraperMode)}
              >
                <option value="hybrid">
                  Hybrid: Internal OCR → Text LLM → Vision fallback (Lowest
                  cost)
                </option>
                <option value="ai_agent">
                  Deep AI Agent: Autonomous Multi-URL Crawler + OCR + Vision
                </option>
                <option value="vision_only">
                  Direct Vision Only (Skip OCR)
                </option>
              </select>
            </label>

            {mode === "ai_agent" && (
              <label>
                Agent max tool steps <small>(2–10)</small>
                <input
                  type="number"
                  min={2}
                  max={10}
                  value={agentMaxSteps}
                  onChange={(e) =>
                    setAgentMaxSteps(
                      Math.max(2, Math.min(10, Number(e.target.value) || 6)),
                    )
                  }
                />
              </label>
            )}
          </div>

          <div className="form-row">
            <label>
              OpenAI model
              <select
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
              >
                {Array.from(
                  new Set([
                    ...status.availableModels,
                    ...(status.vision.model ? [status.vision.model] : []),
                  ]),
                ).map((modelId) => (
                  <option key={modelId} value={modelId}>
                    {modelId}
                  </option>
                ))}
                <option value="__custom__">Custom model ID…</option>
              </select>
            </label>

            {selectedModel === "__custom__" ? (
              <label>
                Custom model ID
                <input
                  type="text"
                  value={customModel}
                  placeholder="e.g. gpt-4o-2024-08-06 or qwen2.5-vl-72b"
                  onChange={(e) => setCustomModel(e.target.value)}
                />
              </label>
            ) : (
              <label>
                Menu language hint <small>ISO 639-1</small>
                <select
                  value={menuLanguage}
                  onChange={(e) => setMenuLanguage(e.target.value)}
                >
                  <option value="">Auto-detect (multilingual)</option>
                  <option value="fr">French (fr)</option>
                  <option value="ar">Arabic (ar)</option>
                  <option value="en">English (en)</option>
                  <option value="it">Italian (it)</option>
                  <option value="es">Spanish (es)</option>
                  <option value="de">German (de)</option>
                </select>
              </label>
            )}

            <label>
              Default currency
              <select
                value={defaultCurrency}
                onChange={(e) => setDefaultCurrency(e.target.value)}
              >
                <option value="TND">TND (Tunisian Dinar)</option>
                <option value="EUR">EUR (€)</option>
                <option value="USD">USD ($)</option>
                <option value="GBP">GBP (£)</option>
              </select>
            </label>
          </div>

          <div className="form-row">
            <label>
              Max menu photos / place <small>(1–8)</small>
              <input
                type="number"
                min={1}
                max={8}
                value={maxMenuImages}
                onChange={(e) =>
                  setMaxMenuImages(
                    Math.max(1, Math.min(8, Number(e.target.value) || 1)),
                  )
                }
              />
            </label>
            <label>
              Max items / place <small>(1–250)</small>
              <input
                type="number"
                min={1}
                max={250}
                value={maxItems}
                onChange={(e) =>
                  setMaxItems(
                    Math.max(1, Math.min(250, Number(e.target.value) || 100)),
                  )
                }
              />
            </label>
            <label>
              Max places / text query <small>(1–60)</small>
              <input
                type="number"
                min={1}
                max={60}
                value={maxPlacesPerQuery}
                onChange={(e) =>
                  setMaxPlacesPerQuery(
                    Math.max(1, Math.min(60, Number(e.target.value) || 5)),
                  )
                }
              />
            </label>
            <label>
              Min confidence <small>({minConfidence.toFixed(2)})</small>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={minConfidence}
                onChange={(e) => setMinConfidence(Number(e.target.value))}
              />
            </label>
          </div>

          <div className="form-row">
            <label>
              Google Maps URLs <small>startUrls — one per line</small>
              <textarea
                rows={4}
                value={startUrlsText}
                placeholder={
                  "https://www.google.com/maps/place/...\nhttps://maps.app.goo.gl/..."
                }
                onChange={(e) => setStartUrlsText(e.target.value)}
              />
            </label>

            <label>
              Google Maps Place IDs <small>placeIds — ChIJ… one per line</small>
              <textarea
                rows={4}
                value={placeIdsText}
                placeholder={"ChIJZ2rw6ac5qBQRKgoWMAqIY3E"}
                onChange={(e) => setPlaceIdsText(e.target.value)}
              />
            </label>
          </div>

          <div className="form-row">
            <label>
              Search queries <small>textQueries — one per line</small>
              <textarea
                rows={3}
                value={textQueriesText}
                placeholder={"brunch la marsa\npizza tunis"}
                onChange={(e) => setTextQueriesText(e.target.value)}
              />
            </label>

            <label>
              Direct menu photo URLs{" "}
              <small>Optional lh3.googleusercontent.com or HTTPS images</small>
              <textarea
                rows={3}
                value={imageUrlsText}
                placeholder={"https://lh3.googleusercontent.com/gps-cs-s/..."}
                onChange={(e) => setImageUrlsText(e.target.value)}
              />
            </label>
          </div>

          <div className="form-row">
            <label>
              Or upload menu photo(s){" "}
              <small>Up to {MAX_UPLOAD_FILES} images, 5 MB each</small>
              <input
                type="file"
                accept="image/*"
                multiple
                disabled={running}
                onChange={handlePhotoUpload}
              />
            </label>

            <label>
              Place name for direct photos <small>Optional label</small>
              <input
                type="text"
                value={directPlaceName}
                maxLength={120}
                placeholder="e.g. Café des Délices"
                onChange={(e) => setDirectPlaceName(e.target.value)}
              />
            </label>
          </div>

          {uploadedPhotos.length > 0 && (
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {uploadedPhotos.map((photo, idx) => (
                <span
                  key={`${photo.name}-${idx}`}
                  className="status-pill status-seated"
                >
                  {photo.name} ({Math.round(photo.sizeBytes / 1024)} KB){" "}
                  <button
                    type="button"
                    className="text-button"
                    style={{ marginLeft: "6px" }}
                    onClick={() =>
                      setUploadedPhotos((prev) =>
                        prev.filter((_, i) => i !== idx),
                      )
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          <div style={{ display: "flex", gap: "20px", flexWrap: "wrap" }}>
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                flexDirection: "row",
              }}
            >
              <input
                type="checkbox"
                checked={preferVision}
                onChange={(e) => setPreferVision(e.target.checked)}
                style={{ width: "auto" }}
              />
              <span>Run OpenAI Vision on menu photos even if text items exist</span>
            </label>
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                flexDirection: "row",
              }}
            >
              <input
                type="checkbox"
                checked={saveToCatalog}
                onChange={(e) => setSaveToCatalog(e.target.checked)}
                style={{ width: "auto" }}
              />
              <span>Save scraped places &amp; menus into Vitrine catalog</span>
            </label>
          </div>

          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="form-success" role="status">
              {notice}
            </p>
          )}

          <div className="form-buttons">
            <button
              type="submit"
              className="button button-primary"
              disabled={running || !hasInputs}
            >
              {running
                ? "Extracting menus with OpenAI Vision…"
                : "Extract menus"}
            </button>
          </div>
        </form>
      </section>

      {result && (
        <section className="panel admin-directory">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "12px",
              marginBottom: "16px",
            }}
          >
            <div>
              <h2 style={{ margin: "0 0 4px" }}>Extracted menu dataset</h2>
              <p className="form-help" style={{ margin: 0 }}>
                Review confidence scores and verify prices before shipping to
                production.
              </p>
            </div>
            <div className="form-buttons">
              <button
                type="button"
                className="button button-neutral"
                disabled={filteredItems.length === 0}
                onClick={() =>
                  triggerDownload(
                    buildClientCsv(filteredItems),
                    "google-maps-menus.csv",
                    "text/csv; charset=utf-8",
                  )
                }
              >
                <Icon name="download" /> Export CSV
              </button>
              <button
                type="button"
                className="button button-neutral"
                disabled={filteredItems.length === 0}
                onClick={() =>
                  triggerDownload(
                    JSON.stringify(filteredItems, null, 2) + "\n",
                    "google-maps-menus.json",
                    "application/json; charset=utf-8",
                  )
                }
              >
                <Icon name="download" /> Export JSON
              </button>
              <button
                type="button"
                className="button button-neutral"
                disabled={filteredItems.length === 0}
                onClick={() =>
                  triggerDownload(
                    filteredItems.map((r) => JSON.stringify(r)).join("\n") +
                      "\n",
                    "google-maps-menus.jsonl",
                    "application/x-ndjson; charset=utf-8",
                  )
                }
              >
                <Icon name="download" /> Export JSONL
              </button>
              <button
                type="button"
                className="button button-neutral"
                disabled={filteredItems.length === 0}
                onClick={() => void handleCopyJson()}
              >
                {copied ? "Copied!" : "Copy JSON"}
              </button>
            </div>
          </div>

          <dl className="admin-metrics" style={{ marginBottom: "18px" }}>
            <div className="panel">
              <dt>Places scraped</dt>
              <dd>{result.stats.placesScraped}</dd>
            </div>
            <div className="panel">
              <dt>OCR photos (free)</dt>
              <dd>{result.stats.ocrPhotosProcessed}</dd>
            </div>
            <div className="panel">
              <dt>Text LLM / Vision</dt>
              <dd>
                {result.stats.textLlmCalls} / {result.stats.visionPhotosAnalyzed}
              </dd>
            </div>
            <div className="panel">
              <dt>Unique items</dt>
              <dd>{result.stats.itemsExtracted}</dd>
            </div>
            <div className="panel">
              <dt>Avg confidence</dt>
              <dd>{Math.round(result.stats.averageConfidence * 100)}%</dd>
            </div>
            <div className="panel">
              <dt>Mode · Duration</dt>
              <dd style={{ fontSize: "1rem" }}>
                {result.stats.mode} ·{" "}
                {(result.stats.durationMs / 1000).toFixed(1)}s
              </dd>
            </div>
          </dl>

          {result.venues && result.venues.length > 0 && (
            <details style={{ marginBottom: "16px" }} open>
              <summary style={{ cursor: "pointer", fontWeight: 600 }}>
                Recovered venue profiles ({result.venues.length})
              </summary>
              <div
                className="admin-table-scroll"
                style={{ marginTop: "10px" }}
              >
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Venue</th>
                      <th scope="col">Address / City</th>
                      <th scope="col">Phone</th>
                      <th scope="col">Links</th>
                      <th scope="col">Menu items</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.venues.map((v, idx) => (
                      <tr key={`${v.canonicalUrl}-${idx}`}>
                        <th scope="row">
                          {v.name}
                          <small>
                            {v.kind}
                            {v.placeId ? ` · ${v.placeId}` : ""}
                          </small>
                        </th>
                        <td>
                          {v.address || v.city || v.governorate || "—"}
                        </td>
                        <td>{v.phone || "—"}</td>
                        <td>
                          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                            {v.socialLinks?.website && (
                              <a
                                href={v.socialLinks.website}
                                target="_blank"
                                rel="noreferrer"
                              >
                                Website
                              </a>
                            )}
                            {v.menuUrl && (
                              <a
                                href={v.menuUrl}
                                target="_blank"
                                rel="noreferrer"
                              >
                                Menu
                              </a>
                            )}
                            {v.socialLinks?.instagram && (
                              <a
                                href={v.socialLinks.instagram}
                                target="_blank"
                                rel="noreferrer"
                              >
                                Instagram
                              </a>
                            )}
                            {v.socialLinks?.linkinbio && (
                              <a
                                href={v.socialLinks.linkinbio}
                                target="_blank"
                                rel="noreferrer"
                              >
                                Link-in-Bio
                              </a>
                            )}
                            {!v.socialLinks?.website &&
                              !v.menuUrl &&
                              !v.socialLinks?.instagram &&
                              !v.socialLinks?.linkinbio &&
                              "—"}
                          </div>
                        </td>
                        <td>{v.menu.length}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}

          {result.agentTrace && result.agentTrace.length > 0 && (
            <details style={{ marginBottom: "16px" }} open>
              <summary style={{ cursor: "pointer", fontWeight: 600 }}>
                AI Agent execution trace ({result.stats.agentSteps} step
                {result.stats.agentSteps === 1 ? "" : "s"})
              </summary>
              <div style={{ display: "grid", gap: "12px", marginTop: "10px" }}>
                {result.agentTrace.map((run, rIdx) => (
                  <div
                    key={`${run.target}-${rIdx}`}
                    className="panel"
                    style={{ padding: "12px" }}
                  >
                    <p style={{ margin: "0 0 8px", fontWeight: 600 }}>
                      {run.target}
                    </p>
                    <p className="form-help" style={{ margin: "0 0 8px" }}>
                      {run.summary}
                    </p>
                    <ol style={{ margin: 0, paddingLeft: "20px", display: "grid", gap: "4px" }}>
                      {run.steps.map((s, sIdx) => (
                        <li key={`${s.tool}-${sIdx}`}>
                          <code>{s.tool}</code>{" "}
                          <span
                            className={
                              s.ok
                                ? "status-pill status-confirmed"
                                : "status-pill status-cancelled"
                            }
                            style={{ fontSize: "0.75rem" }}
                          >
                            {s.ok ? "ok" : "fallback"}
                          </span>{" "}
                          — {s.summary}{" "}
                          <small>({(s.durationMs / 1000).toFixed(2)}s)</small>
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            </details>
          )}

          {result.savedVenues && result.savedVenues.length > 0 && (
            <div style={{ marginBottom: "16px" }}>
              <p className="form-success" style={{ margin: 0 }}>
                Saved to catalog:{" "}
                {result.savedVenues.map((v, i) => (
                  <span key={v.slug}>
                    {i > 0 ? ", " : ""}
                    <strong>{v.name}</strong> ({v.action}, {v.menuCount} items)
                  </span>
                ))}
              </p>
            </div>
          )}

          {result.items.length > 0 && (
            <div className="form-row" style={{ marginBottom: "16px" }}>
              <label>
                Filter items
                <input
                  type="search"
                  value={searchFilter}
                  placeholder="Search dish, description, or place…"
                  onChange={(e) => setSearchFilter(e.target.value)}
                />
              </label>
              <label>
                Category
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                >
                  <option value="">All categories ({categories.length})</option>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                QA min confidence ({Math.round(qaConfidenceFloor * 100)}%)
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={qaConfidenceFloor}
                  onChange={(e) =>
                    setQaConfidenceFloor(Number(e.target.value))
                  }
                />
              </label>
            </div>
          )}

          {filteredItems.length > 0 ? (
            <div className="admin-table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Place</th>
                    <th scope="col">Category</th>
                    <th scope="col">Item &amp; description</th>
                    <th scope="col">Price</th>
                    <th scope="col">Lang</th>
                    <th scope="col">Confidence</th>
                    <th scope="col">Source photo</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredItems.map((row, idx) => (
                    <tr key={`${row.placeUrl}-${row.name}-${idx}`}>
                      <th scope="row">
                        {row.placeName}
                        {row.placeId && <small>{row.placeId}</small>}
                      </th>
                      <td>{row.category || "—"}</td>
                      <td>
                        <strong>{row.name}</strong>
                        {row.description && (
                          <small style={{ display: "block" }}>
                            {row.description}
                          </small>
                        )}
                        {row.variants && row.variants.length > 0 && (
                          <small style={{ display: "block" }}>
                            Variants:{" "}
                            {row.variants
                              .map(
                                (v) =>
                                  `${v.label}: ${(v.priceMillimes / 1000).toFixed(row.currency === "TND" ? 3 : 2)}`,
                              )
                              .join(" · ")}
                          </small>
                        )}
                      </td>
                      <td>
                        {row.priceText ||
                          (row.price !== null
                            ? `${row.price} ${row.currency ?? ""}`
                            : "—")}
                        {row.price !== null && row.currency && (
                          <small style={{ display: "block" }}>
                            {row.price} {row.currency}
                          </small>
                        )}
                      </td>
                      <td>
                        <code>{row.language}</code>
                      </td>
                      <td>
                        <span className={confidencePillClass(row.confidence)}>
                          {Math.round(row.confidence * 100)}%
                        </span>
                      </td>
                      <td>
                        {row.menuImageUrl &&
                        row.menuImageUrl.startsWith("https://") ? (
                          <a
                            href={row.menuImageUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            View photo
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="form-help">
              No menu items match the current run or QA filter.
            </p>
          )}

          {result.diagnostics.length > 0 && (
            <details style={{ marginTop: "16px" }}>
              <summary style={{ cursor: "pointer" }}>
                Diagnostics ({result.diagnostics.length})
              </summary>
              <div style={{ display: "grid", gap: "6px", marginTop: "10px" }}>
                {result.diagnostics.slice(0, 25).map((diag, i) => (
                  <small key={`${diag.code}-${i}`}>
                    <code>
                      {diag.stage}/{diag.code}
                    </code>{" "}
                    — {diag.message}
                  </small>
                ))}
              </div>
            </details>
          )}
        </section>
      )}
    </div>
  );
}
