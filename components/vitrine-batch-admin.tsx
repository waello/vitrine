"use client";

import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import type { ExtractionDiagnostic } from "../lib/schema/venue-ingestion";
import { TUNISIA_GOVERNORATES } from "../lib/tunisia/geography";
import type { ImportJob, ImportJobItem } from "../lib/vitrine";
import { submitJson } from "./vitrine-forms";
import { Icon } from "./vitrine-ui";

const MAX_CSV_BYTES = 2 * 1024 * 1024;

type JobDetailItem = ImportJobItem & {
  diagnostics?: ExtractionDiagnostic[];
};

type BatchCreateResponse = {
  jobId: string;
  status: string;
  total: number;
  processed: number;
  succeeded: number;
  failed: number;
  skippedDuplicates: number;
  mergedCount: number;
  withMenuCount: number;
  pendingCount?: number;
  retried?: number;
  message?: string;
};

type JobDetailResponse = {
  jobId: string;
  status: string;
  total: number;
  job: ImportJob;
  items: JobDetailItem[];
  summary?: Record<string, unknown>;
};

function statusPillClass(status: string): string {
  switch (status) {
    case "completed":
    case "succeeded":
      return "status-pill status-confirmed";
    case "running":
    case "pending":
      return "status-pill status-seated";
    case "failed":
      return "status-pill status-cancelled";
    case "partial":
    case "duplicate":
    case "skipped":
      return "status-pill status-completed";
    default:
      return "status-pill";
  }
}

function parseDiagnostics(item: JobDetailItem): ExtractionDiagnostic[] {
  if (Array.isArray(item.diagnostics) && item.diagnostics.length > 0) {
    return item.diagnostics;
  }
  if (!item.diagnostics_json) return [];
  try {
    const parsed = JSON.parse(item.diagnostics_json) as unknown;
    return Array.isArray(parsed) ? (parsed as ExtractionDiagnostic[]) : [];
  } catch {
    return [];
  }
}

function parseVenueName(resultJson: string | null): string {
  if (!resultJson) return "";
  try {
    const parsed = JSON.parse(resultJson) as { name?: unknown };
    return typeof parsed?.name === "string" ? parsed.name : "";
  } catch {
    return "";
  }
}

function formatTimestamp(ms: number | null | undefined): string {
  if (!ms) return "—";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(ms));
  } catch {
    return String(ms);
  }
}

export function VitrineBatchAdmin({
  initialJobs,
}: {
  initialJobs: ImportJob[];
}) {
  const [jobName, setJobName] = useState("");
  const [governorate, setGovernorate] = useState("");
  const [urlsText, setUrlsText] = useState("");
  const [csvText, setCsvText] = useState("");
  const [csvFileName, setCsvFileName] = useState("");
  const [csvLineCount, setCsvLineCount] = useState(0);
  const [visionModel, setVisionModel] = useState("gpt-6-luna");
  const [openaiApiKey, setOpenaiApiKey] = useState("");
  const [extractionMode, setExtractionMode] = useState<
    "hybrid" | "ai_agent" | "vision_only"
  >("hybrid");
  const [maxMenuImages, setMaxMenuImages] = useState(4);
  const [menuLanguage, setMenuLanguage] = useState("");
  const [preferVision, setPreferVision] = useState(false);
  const [visionStatus, setVisionStatus] = useState<{
    configured: boolean;
    provider: string | null;
    model: string;
  } | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submitNotice, setSubmitNotice] = useState("");

  const [jobs, setJobs] = useState<ImportJob[]>(initialJobs);
  const [selectedJobId, setSelectedJobId] = useState<string>(
    initialJobs[0]?.id ?? "",
  );
  const [activeJob, setActiveJob] = useState<ImportJob | null>(
    initialJobs[0] ?? null,
  );
  const [activeItems, setActiveItems] = useState<JobDetailItem[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [detailError, setDetailError] = useState("");

  const refreshJobs = useCallback(async () => {
    try {
      const response = await fetch("/api/batch-import?limit=50", {
        cache: "no-store",
      });
      if (!response.ok) return;
      const data = (await response.json()) as {
        jobs?: ImportJob[];
        vision?: {
          configured: boolean;
          provider: string | null;
          model: string;
        };
      };
      if (Array.isArray(data.jobs)) {
        setJobs(data.jobs);
      }
      if (data.vision) {
        setVisionStatus(data.vision);
        if (data.vision.model) {
          setVisionModel((prev) => prev || data.vision!.model);
        }
      }
    } catch {
      // Ignore transient refresh failures
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadInitialStatus() {
      try {
        const response = await fetch("/api/batch-import?limit=50", {
          cache: "no-store",
        });
        if (!response.ok || cancelled) return;
        const data = (await response.json()) as {
          vision?: {
            configured: boolean;
            provider: string | null;
            model: string;
          };
        };
        if (!cancelled && data.vision) {
          setVisionStatus(data.vision);
          if (data.vision.model) {
            setVisionModel((prev) => prev || data.vision!.model);
          }
        }
      } catch {
        // Ignore transient status fetch failures
      }
    }
    void loadInitialStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadJobDetail = useCallback(async (jobId: string, silent = false) => {
    if (!jobId) return;
    if (!silent) {
      setLoadingDetail(true);
      setDetailError("");
    }
    try {
      const response = await fetch(
        `/api/batch-import?jobId=${encodeURIComponent(jobId)}`,
        { cache: "no-store" },
      );
      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        if (!silent) {
          setDetailError(errBody.error || "Could not load batch job details.");
        }
        return;
      }
      const data = (await response.json()) as JobDetailResponse;
      setActiveJob(data.job);
      setActiveItems(Array.isArray(data.items) ? data.items : []);
    } catch {
      if (!silent) setDetailError("Could not load batch job details.");
    } finally {
      if (!silent) setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedJobId) return;
    let cancelled = false;
    async function fetchSelected() {
      setLoadingDetail(true);
      setDetailError("");
      try {
        const response = await fetch(
          `/api/batch-import?jobId=${encodeURIComponent(selectedJobId)}`,
          { cache: "no-store" },
        );
        if (cancelled) return;
        if (!response.ok) {
          setDetailError("Could not load batch job details.");
          return;
        }
        const data = (await response.json()) as JobDetailResponse;
        if (cancelled) return;
        setActiveJob(data.job);
        setActiveItems(Array.isArray(data.items) ? data.items : []);
      } catch {
        if (!cancelled) setDetailError("Could not load batch job details.");
      } finally {
        if (!cancelled) setLoadingDetail(false);
      }
    }
    void fetchSelected();
    return () => {
      cancelled = true;
    };
  }, [selectedJobId]);

  const shouldPoll =
    Boolean(selectedJobId) &&
    (activeJob?.status === "running" || activeJob?.status === "pending");

  useEffect(() => {
    if (!shouldPoll || !selectedJobId) return;
    const timer = window.setInterval(() => {
      void loadJobDetail(selectedJobId, true);
      void refreshJobs();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [shouldPoll, selectedJobId, loadJobDetail, refreshJobs]);

  async function handleCsvUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setSubmitError("");
    if (file.size > MAX_CSV_BYTES) {
      setSubmitError("CSV file exceeds the 2 MB upload limit.");
      return;
    }
    try {
      const content = await file.text();
      const lines = content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      setCsvText(content);
      setCsvFileName(file.name);
      setCsvLineCount(lines.length);
    } catch {
      setSubmitError("Could not read the selected CSV file.");
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitError("");
    setSubmitNotice("");

    const parsedUrls = urlsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("#"));

    if (parsedUrls.length === 0 && !csvText.trim() && !governorate) {
      setSubmitError("Paste at least one URL, upload a CSV file, or pick a governorate.");
      return;
    }

    setSubmitting(true);
    try {
      const created = await submitJson<BatchCreateResponse>("/api/batch-import", {
        name: jobName.trim() || undefined,
        governorate: governorate || undefined,
        urls: parsedUrls.length > 0 ? parsedUrls : undefined,
        csv: csvText.trim() || undefined,
        visionModel: visionModel.trim() || undefined,
        openaiApiKey: openaiApiKey.trim() || undefined,
        extractionMode,
        maxMenuImages,
        menuLanguage: menuLanguage || undefined,
        preferVision,
      });
      setSubmitNotice(
        `Batch job started (${created.total} ${created.total === 1 ? "item" : "items"}, status: ${created.status}).`,
      );
      setJobName("");
      setUrlsText("");
      setCsvText("");
      setCsvFileName("");
      setCsvLineCount(0);
      await refreshJobs();
      setSelectedJobId(created.jobId);
      await loadJobDetail(created.jobId);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Batch import request failed.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function runJobAction(action: "retry-failed" | "process-pending") {
    if (!activeJob || actionBusy) return;
    setActionBusy(true);
    setDetailError("");
    setSubmitNotice("");
    try {
      const result = await submitJson<BatchCreateResponse>("/api/batch-import", {
        action,
        jobId: activeJob.id,
      });
      setSubmitNotice(
        result.message ||
          (action === "retry-failed"
            ? `Retried ${result.retried ?? 0} failed items (status: ${result.status}).`
            : `Processed ${result.retried ?? 0} pending items (status: ${result.status}).`),
      );
      await refreshJobs();
      await loadJobDetail(activeJob.id);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : "Could not update batch job.",
      );
    } finally {
      setActionBusy(false);
    }
  }

  const pendingCount = activeItems.filter(
    (item) => item.status === "pending" || item.status === "running",
  ).length;
  const hasInputs = Boolean(
    urlsText.trim() || csvText.trim() || governorate.trim(),
  );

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
          <h2 style={{ margin: 0 }}>New batch import</h2>
          {visionStatus && (
            <span
              className={
                visionStatus.configured
                  ? "status-pill status-confirmed"
                  : "status-pill status-completed"
              }
            >
              {visionStatus.configured
                ? `OpenAI Vision ready (${visionStatus.model})`
                : "Vision LLM unconfigured (set OPENAI_API_KEY)"}
            </span>
          )}
        </div>
        <form
          className="setup-form"
          style={{ padding: 0 }}
          onSubmit={handleSubmit}
        >
          <div className="form-row">
            <label>
              Batch name <small>Optional</small>
              <input
                type="text"
                value={jobName}
                maxLength={120}
                placeholder="e.g. Tunis cafés wave 1"
                onChange={(event) => setJobName(event.target.value)}
              />
            </label>
            <label>
              Governorate <small>Optional filter / discovery seed</small>
              <select
                value={governorate}
                onChange={(event) => setGovernorate(event.target.value)}
              >
                <option value="">All 24 governorates (auto-detect)</option>
                {TUNISIA_GOVERNORATES.map((gov) => (
                  <option key={gov.code} value={gov.name}>
                    {gov.nameFr} — {gov.nameAr}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="form-row">
            <label>
              Extraction engine <small>OCR-first vs. AI Agent</small>
              <select
                value={extractionMode}
                onChange={(event) =>
                  setExtractionMode(
                    event.target.value as "hybrid" | "ai_agent" | "vision_only",
                  )
                }
              >
                <option value="hybrid">
                  Hybrid: Internal OCR → Text LLM → Vision fallback
                </option>
                <option value="ai_agent">
                  Deep AI Agent: Multi-URL Crawler + OCR + Vision
                </option>
                <option value="vision_only">Direct Vision Only</option>
              </select>
            </label>
            <label>
              OpenAI model <small>Official ChatGPT API</small>
              <select
                value={visionModel}
                onChange={(event) => setVisionModel(event.target.value)}
              >
                <option value="gpt-6-luna">gpt-6-luna (default)</option>
                <option value="gpt-4o-mini">gpt-4o-mini</option>
                <option value="gpt-4o">gpt-4o</option>
                <option value="gpt-4.1-mini">gpt-4.1-mini</option>
                <option value="gpt-4.1">gpt-4.1</option>
              </select>
            </label>
            <label>
              OpenAI API key{" "}
              <small>Optional (uses server OPENAI_API_KEY if blank)</small>
              <input
                type="password"
                autoComplete="off"
                value={openaiApiKey}
                placeholder="sk-proj-..."
                onChange={(event) => setOpenaiApiKey(event.target.value)}
              />
            </label>
            <label>
              Max menu photos / place <small>(1–8)</small>
              <input
                type="number"
                min={1}
                max={8}
                value={maxMenuImages}
                onChange={(event) =>
                  setMaxMenuImages(
                    Math.max(1, Math.min(8, Number(event.target.value) || 4)),
                  )
                }
              />
            </label>
            <label>
              Menu language <small>Optional ISO 639-1</small>
              <select
                value={menuLanguage}
                onChange={(event) => setMenuLanguage(event.target.value)}
              >
                <option value="">Auto-detect</option>
                <option value="fr">French (fr)</option>
                <option value="ar">Arabic (ar)</option>
                <option value="en">English (en)</option>
                <option value="it">Italian (it)</option>
              </select>
            </label>
          </div>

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
              onChange={(event) => setPreferVision(event.target.checked)}
              style={{ width: "auto" }}
            />
            <span>
              Prefer OpenAI Vision extraction on Google Maps menu photos
            </span>
          </label>

          <label>
            Venue links or Place IDs{" "}
            <small>
              One URL or ChIJ… Place ID per line (Google Maps, Instagram,
              TikTok, Linktree, Website)
            </small>
            <textarea
              rows={6}
              value={urlsText}
              placeholder={
                "https://maps.app.goo.gl/...\nChIJZ2rw6ac5qBQRKgoWMAqIY3E\nhttps://www.instagram.com/p/..."
              }
              onChange={(event) => setUrlsText(event.target.value)}
            />
          </label>

          <div>
            <label>
              Or upload a CSV file{" "}
              <small>Header column: url (max 2 MB)</small>
              <input
                type="file"
                accept=".csv,text/csv,text/plain"
                disabled={submitting}
                onChange={handleCsvUpload}
              />
            </label>
            {csvFileName && (
              <p className="form-help" style={{ marginTop: "6px" }}>
                Loaded <strong>{csvFileName}</strong> ({csvLineCount}{" "}
                {csvLineCount === 1 ? "line" : "lines"}).{" "}
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setCsvText("");
                    setCsvFileName("");
                    setCsvLineCount(0);
                  }}
                >
                  Clear CSV
                </button>
              </p>
            )}
          </div>

          {submitError && (
            <p className="form-error" role="alert">
              {submitError}
            </p>
          )}
          {submitNotice && (
            <p className="form-success" role="status">
              {submitNotice}
            </p>
          )}

          <div className="form-buttons">
            <button
              type="submit"
              className="button button-primary"
              disabled={submitting || !hasInputs}
            >
              {submitting ? "Running batch import…" : "Start batch import"}
            </button>
          </div>
        </form>
      </section>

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
          <h2 style={{ margin: 0 }}>Recent batch jobs</h2>
          <button
            type="button"
            className="button button-neutral"
            onClick={() => void refreshJobs()}
          >
            Refresh
          </button>
        </div>

        {jobs.length > 0 ? (
          <div className="admin-table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Job</th>
                  <th scope="col">Governorate</th>
                  <th scope="col">Status</th>
                  <th scope="col">Progress</th>
                  <th scope="col">Succeeded</th>
                  <th scope="col">Failed</th>
                  <th scope="col">Duplicates</th>
                  <th scope="col">With menu</th>
                  <th scope="col">Created</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr
                    key={job.id}
                    aria-current={selectedJobId === job.id ? "true" : undefined}
                  >
                    <th scope="row">
                      {job.name || "Tunisia Batch Import"}
                      <small>{job.source_type}</small>
                    </th>
                    <td>{job.governorate || "All Tunisia"}</td>
                    <td>
                      <span className={statusPillClass(job.status)}>
                        {job.status}
                      </span>
                    </td>
                    <td>
                      {job.processed} / {job.total}
                    </td>
                    <td>{job.succeeded}</td>
                    <td>{job.failed}</td>
                    <td>{job.skipped_duplicates}</td>
                    <td>{job.with_menu_count}</td>
                    <td>{formatTimestamp(job.created_at)}</td>
                    <td>
                      <button
                        type="button"
                        className="button button-neutral"
                        onClick={() => setSelectedJobId(job.id)}
                      >
                        {selectedJobId === job.id ? "Viewing" : "View"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="form-help">
            No batch import jobs yet. Submit URLs or upload a CSV above to start.
          </p>
        )}
      </section>

      {activeJob && (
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
              <h2 style={{ margin: "0 0 6px" }}>
                {activeJob.name || "Batch job"}{" "}
                <span className={statusPillClass(activeJob.status)}>
                  {activeJob.status}
                </span>
              </h2>
              <p className="form-help" style={{ margin: 0 }}>
                Job ID: <code>{activeJob.id}</code>
                {activeJob.governorate ? ` · ${activeJob.governorate}` : ""}
              </p>
            </div>
            <div className="form-buttons">
              {activeJob.failed > 0 && (
                <button
                  type="button"
                  className="button button-primary"
                  disabled={actionBusy}
                  onClick={() => void runJobAction("retry-failed")}
                >
                  {actionBusy
                    ? "Retrying…"
                    : `Retry failed (${activeJob.failed})`}
                </button>
              )}
              {pendingCount > 0 && (
                <button
                  type="button"
                  className="button button-primary"
                  disabled={actionBusy}
                  onClick={() => void runJobAction("process-pending")}
                >
                  {actionBusy
                    ? "Processing…"
                    : `Process pending (${pendingCount})`}
                </button>
              )}
              <a
                className="button button-neutral"
                href={`/api/batch-import?jobId=${encodeURIComponent(activeJob.id)}&format=csv`}
                download
              >
                <Icon name="download" /> Export Venues CSV
              </a>
              <a
                className="button button-neutral"
                href={`/api/batch-import?jobId=${encodeURIComponent(activeJob.id)}&format=json`}
                download
              >
                <Icon name="download" /> Export Venues JSON
              </a>
              <a
                className="button button-neutral"
                href={`/api/batch-import?jobId=${encodeURIComponent(activeJob.id)}&dataset=menus&format=csv`}
                download
              >
                <Icon name="download" /> Export Menus CSV
              </a>
              <a
                className="button button-neutral"
                href={`/api/batch-import?jobId=${encodeURIComponent(activeJob.id)}&dataset=menus&format=json`}
                download
              >
                <Icon name="download" /> Export Menus JSON
              </a>
            </div>
          </div>

          <dl className="admin-metrics" style={{ marginBottom: "18px" }}>
            <div className="panel">
              <dt>Total</dt>
              <dd>{activeJob.total}</dd>
            </div>
            <div className="panel">
              <dt>Succeeded</dt>
              <dd>{activeJob.succeeded}</dd>
            </div>
            <div className="panel">
              <dt>Failed</dt>
              <dd>{activeJob.failed}</dd>
            </div>
            <div className="panel">
              <dt>Duplicates</dt>
              <dd>{activeJob.skipped_duplicates}</dd>
            </div>
            <div className="panel">
              <dt>Merged</dt>
              <dd>{activeJob.merged_count}</dd>
            </div>
            <div className="panel">
              <dt>With menu</dt>
              <dd>{activeJob.with_menu_count}</dd>
            </div>
          </dl>

          {detailError && (
            <p className="form-error" role="alert">
              {detailError}
            </p>
          )}

          {loadingDetail && activeItems.length === 0 ? (
            <p className="form-help" role="status">
              Loading batch items…
            </p>
          ) : activeItems.length > 0 ? (
            <div className="admin-table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">URL / Venue</th>
                    <th scope="col">Platform</th>
                    <th scope="col">Governorate</th>
                    <th scope="col">Status</th>
                    <th scope="col">Menu items</th>
                    <th scope="col">Diagnostics / Error</th>
                    <th scope="col">Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {activeItems.map((item) => {
                    const diags = parseDiagnostics(item);
                    const venueName = parseVenueName(item.result_json);
                    return (
                      <tr key={item.id}>
                        <th scope="row">
                          {venueName ? <strong>{venueName}</strong> : null}
                          <small
                            style={{
                              display: "block",
                              wordBreak: "break-all",
                            }}
                          >
                            {item.input_url}
                          </small>
                        </th>
                        <td>{item.platform || "—"}</td>
                        <td>{item.governorate || "—"}</td>
                        <td>
                          <span className={statusPillClass(item.status)}>
                            {item.status}
                          </span>
                        </td>
                        <td>{item.menu_item_count}</td>
                        <td>
                          {item.error && (
                            <div
                              className="form-error"
                              style={{ margin: "0 0 4px" }}
                            >
                              {item.error}
                            </div>
                          )}
                          {diags.length > 0 ? (
                            <div style={{ display: "grid", gap: "4px" }}>
                              {diags.slice(0, 3).map((diag, idx) => (
                                <small key={`${item.id}-d-${idx}`}>
                                  <code>{diag.code}</code>
                                  {diag.hint
                                    ? ` — ${diag.hint}`
                                    : diag.message
                                      ? ` — ${diag.message}`
                                      : ""}
                                </small>
                              ))}
                            </div>
                          ) : !item.error ? (
                            "—"
                          ) : null}
                        </td>
                        <td>
                          {item.duration_ms > 0
                            ? `${(item.duration_ms / 1000).toFixed(1)}s`
                            : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="form-help">No items recorded for this job.</p>
          )}
        </section>
      )}
    </div>
  );
}
