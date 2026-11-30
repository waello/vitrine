"use client";

import { useEffect, useRef, useState } from "react";
import type {
  ExtractionDiagnostic,
  MenuVariant,
} from "../lib/schema/venue-ingestion";
import { galleryMenuPage } from "../lib/vitrine-gallery-menu";
import { enhanceMenuPhoto, hasMenuPriceTags } from "../lib/vitrine-menu-contrast";
import {
  MAX_MENU_DRAFT_ROWS,
  formatMenuRows,
  menuRowsFromPhotoText,
  parseMenuRows,
  type MenuDraftRow,
} from "../lib/vitrine-menu-import";
import { Icon } from "./vitrine-ui";

const MAX_DRAFT_TEXT_CHARS = 120_000;

export function menuVariantRowKey(name: string, category: string): string {
  return `${name.trim()}\t${category.trim()}`;
}

function formatVariantPrice(priceMillimes: number, currency: string): string {
  const decimals = priceMillimes % 10 ? 3 : 2;
  return `${(priceMillimes / 1000).toFixed(decimals)} ${currency}`;
}

// General listing photos may contain scenery, phone numbers or signs. Require a
// group of confident dish/price lines before treating a photo as a menu.
export async function scanMapsGallery(
  urls: string[],
  signal: AbortSignal,
  tnd: boolean,
  onPage: (rows: MenuDraftRow[], url: string, currency: string) => void,
  onProgress: (index: number) => void,
) {
  const { createWorker, PSM } = await import("tesseract.js");
  let worker: Awaited<ReturnType<typeof createWorker>> | undefined;
  const cache = await window.caches?.open("vitrine-menu-ocr-v2").catch(() => undefined);
  let readable = 0;
  try {
    for (const [index, url] of urls.entries()) {
      signal.throwIfAborted();
      onProgress(index + 1);
      try {
        const key = "/_menu-photo-result?" + new URLSearchParams({ url, locale: tnd ? "TN" : "other" });
        const cached = await cache?.match(key).catch(() => undefined);
        if (cached) {
          const result = (await cached.json()) as { time: number; rows: MenuDraftRow[]; currency: string };
          if (Date.now() - result.time < 86400000) {
            if (result.rows.length && !signal.aborted) onPage(result.rows, url, result.currency);
            readable++;
            continue;
          }
        }
        if (!worker) {
          worker = await createWorker(["eng", "fra"], 1, {
            workerPath: "/ocr/worker.min.js",
            workerBlobURL: false,
            corePath: "/ocr/tesseract-core-lstm.wasm.js",
            langPath: "/ocr",
          });
          await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
        }
        let res = await fetch(url, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]),
          credentials: "omit",
          referrerPolicy: "no-referrer",
        }).catch(() => null);
        if (!res?.ok) {
          signal.throwIfAborted();
          res = await fetch("/api/maps-photo?url=" + encodeURIComponent(url), {
            signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]),
          });
        }
        if (!res.ok || Number(res.headers.get("content-length")) > 4000000) continue;
        const blob = await res.blob();
        if (blob.size > 4000000 || !blob.type.startsWith("image/")) continue;
        const { data } = await worker.recognize(blob, {}, { blocks: true });
        readable++;
        let page = galleryMenuPage(data, tnd);
        const priceTokens = (data.text.match(/\b\d+[.,]\d{2,3}\b/g) ?? []).length;
        if (priceTokens >= 2 && page.rows.length < priceTokens) {
          await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
          try {
            const enhanced = await enhanceMenuPhoto(blob);
            const retry = await worker.recognize(enhanced, {}, { blocks: true });
            const alternative = galleryMenuPage(retry.data, tnd);
            if (
              alternative.rows.length > page.rows.length ||
              (alternative.rows.length === page.rows.length && alternative.menuHeading)
            ) {
              page = alternative;
            }
          } finally {
            await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
          }
        }
        const { rows, currency } = page;
        const accepted = rows.length >= 2 || (rows.length === 1 && page.menuHeading && priceTokens >= 2);
        if (accepted && !signal.aborted) onPage(rows, url, currency);
        else if (!signal.aborted && (await hasMenuPriceTags(blob, data.text))) onPage([], url, "");
        if (accepted) await cache?.put(key, Response.json({ time: Date.now(), rows, currency })).catch(() => {});
      } catch {
        signal.throwIfAborted();
      }
    }
    return readable;
  } finally {
    await worker?.terminate();
  }
}

export async function recognizeMenu(file: File, onProgress: (message: string) => void) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 12_000_000) {
    throw new Error("Choose a JPG, PNG, or WebP menu photo under 12 MB.");
  }
  const { createWorker } = await import("tesseract.js");
  const image = await createImageBitmap(file);
  let worker: Awaited<ReturnType<typeof createWorker>> | undefined;
  try {
    worker = await createWorker(["eng", "fra"], 1, {
      workerPath: "/ocr/worker.min.js",
      workerBlobURL: false,
      corePath: "/ocr/tesseract-core-lstm.wasm.js",
      langPath: "/ocr",
      logger: (update) => {
        if (update.status === "recognizing text") {
          onProgress(`Reading photo · ${Math.round(update.progress * 100)}%`);
        }
      },
    });
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1850 / Math.max(image.width, image.height));
    const width = Math.round(image.width * scale);
    const height = Math.round(image.height * scale);
    let best = { text: "", rows: [] as MenuDraftRow[], confidence: -1 };
    for (const angle of [0, 90, -90]) {
      canvas.width = angle ? height : width;
      canvas.height = angle ? width : height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("This browser cannot read the image.");
      context.fillStyle = "white";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.translate(canvas.width / 2, canvas.height / 2);
      context.rotate((angle * Math.PI) / 180);
      context.drawImage(image, -width / 2, -height / 2, width, height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      let dark = 0;
      const values = pixels.data;
      for (let i = 0; i < values.length; i += 64) {
        if (values[i] * 0.2126 + values[i + 1] * 0.7152 + values[i + 2] * 0.0722 < 100) dark++;
      }
      if (dark > values.length / 128) {
        for (let i = 0; i < values.length; i += 4) {
          const light = values[i] * 0.2126 + values[i + 1] * 0.7152 + values[i + 2] * 0.0722;
          const value = 255 - light;
          values[i] = values[i + 1] = values[i + 2] = value;
        }
        context.putImageData(pixels, 0, 0);
      }
      const {
        data: { text, confidence },
      } = await worker.recognize(canvas);
      const rows = menuRowsFromPhotoText(text);
      if (
        rows.length > best.rows.length ||
        (rows.length === best.rows.length && confidence > best.confidence)
      ) {
        best = { rows, text, confidence };
      }
      if (best.rows.length >= 3) break;
    }
    return best;
  } finally {
    image.close();
    await worker?.terminate();
  }
}

type EditableVariant = { label: string; amount: string };

type EditingState = {
  index: number;
  originalKey: string;
  name: string;
  amount: string;
  category: string;
  details: string;
  variants: EditableVariant[];
};

export function MenuDraftEditor({
  text,
  setText,
  reference,
  busy,
  setBusy,
  onBusinessFile,
  notice,
  currency,
  variantsByRow,
  onVariantsChange,
  diagnostics,
}: {
  text: string;
  setText: (value: string) => void;
  reference?: MenuDraftRow[];
  currency: string;
  onBusinessFile: (file: File) => Promise<void>;
  notice: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  variantsByRow?: Record<string, MenuVariant[]>;
  onVariantsChange?: (next: Record<string, MenuVariant[]>) => void;
  diagnostics?: ExtractionDiagnostic[];
}) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [recognized, setRecognized] = useState("");
  const { rows, skipped } = parseMenuRows(text);
  const [editing, setEditing] = useState<EditingState | null>(null);
  const [rowError, setRowError] = useState("");
  const selected = editing?.index;
  const nameField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selected !== undefined) nameField.current?.focus();
  }, [selected]);
  const showingSource = Boolean(reference && text === formatMenuRows(reference));

  const menuDiagnostics = (diagnostics ?? []).filter((d) =>
    [
      "pdf_parse_failed",
      "ocr_unavailable_in_worker",
      "robots_disallowed",
      "menu_empty",
    ].includes(d.code),
  );

  function edit(item?: MenuDraftRow, index = rows.length) {
    setRowError("");
    const origKey = item ? menuVariantRowKey(item.name, item.category) : "";
    const existingVariants =
      (origKey && variantsByRow?.[origKey]) || item?.variants || [];
    setEditing({
      index,
      originalKey: origKey,
      name: item?.name ?? "",
      amount: item ? String(item.price / 1000) : "",
      category: item?.category ?? rows.at(-1)?.category ?? "Menu",
      details: item?.details ?? "",
      variants: existingVariants.map((v) => ({
        label: v.label,
        amount: String(v.priceMillimes / 1000),
      })),
    });
  }

  function saveRow() {
    if (!editing) return;
    const values = [editing.name, editing.amount, editing.category, editing.details].map((value) =>
      value.replace(/[\t\r\n]/g, " ").trim(),
    );
    const [dish] = parseMenuRows(values.join("\t")).rows;
    if (!dish || !editing.category.trim()) {
      setRowError("Enter a dish name, a section, and a valid price.");
      return;
    }

    const parsedVariants: MenuVariant[] = [];
    for (const v of editing.variants) {
      const label = v.label.trim();
      const rawAmt = v.amount.trim().replace(",", ".");
      if (!label && !rawAmt) continue;
      if (!label) {
        setRowError("Each size/price variant needs a label.");
        return;
      }
      const numeric = Number(rawAmt);
      if (!Number.isFinite(numeric) || numeric < 0) {
        setRowError(`Enter a valid price for variant "${label}".`);
        return;
      }
      parsedVariants.push({
        label: label.slice(0, 80),
        priceMillimes: Math.round(numeric * 1000),
      });
    }

    const updated = rows.slice();
    updated[editing.index] = dish;
    setText(formatMenuRows(updated));

    if (onVariantsChange) {
      const nextMap: Record<string, MenuVariant[]> = { ...(variantsByRow ?? {}) };
      if (editing.originalKey) {
        delete nextMap[editing.originalKey];
      }
      const nextKey = menuVariantRowKey(dish.name, dish.category);
      if (parsedVariants.length > 0) {
        nextMap[nextKey] = parsedVariants;
      } else {
        delete nextMap[nextKey];
      }
      onVariantsChange(nextMap);
    }

    setEditing(null);
  }

  async function scan(file: File) {
    setBusy(true);
    setError("");
    setMessage("Preparing menu scan…");
    setRecognized("");
    try {
      const result = await recognizeMenu(file, setMessage);
      setRecognized(result.text.trim());
      if (result.rows.length) {
        const existing = parseMenuRows(text).rows;
        const found = new Set(existing.map((row) => `${row.name.toLowerCase()}\n${row.price}`));
        const fresh = result.rows.filter((row) => {
          const key = `${row.name.toLowerCase()}\n${row.price}`;
          if (found.has(key)) return false;
          found.add(key);
          return true;
        });
        if (fresh.length) {
          setText(
            [text.trimEnd(), formatMenuRows(fresh)]
              .filter(Boolean)
              .join("\n")
              .slice(0, MAX_DRAFT_TEXT_CHARS),
          );
        }
        setMessage(
          fresh.length
            ? `${fresh.length} new price lines found. Review them before saving.`
            : "These dishes are already in your draft.",
        );
      } else {
        setError("No dish and price pairs found. Check the extracted text or try a clearer photo.");
        setMessage("");
      }
    } catch (problem) {
      setMessage("");
      setError((problem as Error).message || "The photo could not be read.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="draft-editor" aria-labelledby="draft-editor-title">
      <div className="draft-menu-editor-title">
        <div>
          <h2 id="draft-editor-title">Menu</h2>
          <p>
            {rows.length} / {MAX_MENU_DRAFT_ROWS}{" "}
            {rows.length === 1 ? "item" : "items"}
          </p>
        </div>
        <button
          type="button"
          className="button button-neutral"
          disabled={busy || Boolean(skipped.length) || rows.length >= MAX_MENU_DRAFT_ROWS}
          onClick={() => edit()}
        >
          Add dish
        </button>
      </div>
      {showingSource && (
        <p className="form-help">
          Imported from an earlier menu. Check prices before publishing.
        </p>
      )}
      {rows.length > 0 && (
        <ul className="draft-menu-items" aria-label="Menu items">
          {rows.map((item, index) => {
            const rowKey = menuVariantRowKey(item.name, item.category);
            const itemVariants = variantsByRow?.[rowKey] ?? item.variants;
            return (
              <li key={index}>
                <button
                  type="button"
                  disabled={busy || Boolean(skipped.length)}
                  onClick={() => edit(item, index)}
                  aria-label={`Edit ${item.name}`}
                >
                  <span>
                    <b>{item.name}</b>
                    <small>{item.category}</small>
                    {itemVariants && itemVariants.length > 0 && (
                      <small style={{ display: "block" }}>
                        {itemVariants
                          .map(
                            (v) =>
                              `${v.label} ${formatVariantPrice(v.priceMillimes, currency)}`,
                          )
                          .join(" · ")}
                      </small>
                    )}
                  </span>
                  <span>{formatVariantPrice(item.price, currency)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {editing && (
        <fieldset
          className="draft-menu-fields"
          disabled={busy}
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
              event.preventDefault();
              saveRow();
            }
          }}
        >
          <legend>{editing.index < rows.length ? "Edit dish" : "New dish"}</legend>
          <label>
            Dish name
            <input
              ref={nameField}
              value={editing.name}
              maxLength={200}
              onChange={(event) => setEditing({ ...editing, name: event.target.value })}
            />
          </label>
          <div className="form-row">
            <label>
              Price ({currency})
              <input
                inputMode="decimal"
                maxLength={12}
                value={editing.amount}
                onChange={(event) => setEditing({ ...editing, amount: event.target.value })}
              />
            </label>
            <label>
              Section
              <input
                value={editing.category}
                maxLength={100}
                onChange={(event) => setEditing({ ...editing, category: event.target.value })}
              />
            </label>
          </div>
          <label>
            Description <small>Optional</small>
            <textarea
              rows={2}
              value={editing.details}
              maxLength={500}
              onChange={(event) => setEditing({ ...editing, details: event.target.value })}
            />
          </label>
          {onVariantsChange && (
            <div style={{ display: "grid", gap: "8px", marginTop: "8px" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px",
                }}
              >
                <small>
                  <strong>Size / price variants</strong> (optional)
                </small>
                <button
                  type="button"
                  className="text-button"
                  disabled={editing.variants.length >= 20}
                  onClick={() =>
                    setEditing({
                      ...editing,
                      variants: [...editing.variants, { label: "", amount: "" }],
                    })
                  }
                >
                  + Add variant
                </button>
              </div>
              {editing.variants.map((variant, vIdx) => (
                <div
                  key={vIdx}
                  className="form-row"
                  style={{ alignItems: "end" }}
                >
                  <label>
                    Label
                    <input
                      value={variant.label}
                      maxLength={80}
                      placeholder="e.g. 26cm / Large"
                      onChange={(event) => {
                        const nextVars = editing.variants.slice();
                        nextVars[vIdx] = { ...variant, label: event.target.value };
                        setEditing({ ...editing, variants: nextVars });
                      }}
                    />
                  </label>
                  <label>
                    Price ({currency})
                    <input
                      inputMode="decimal"
                      maxLength={12}
                      value={variant.amount}
                      placeholder="14.5"
                      onChange={(event) => {
                        const nextVars = editing.variants.slice();
                        nextVars[vIdx] = { ...variant, amount: event.target.value };
                        setEditing({ ...editing, variants: nextVars });
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="text-button"
                    aria-label="Remove variant"
                    onClick={() =>
                      setEditing({
                        ...editing,
                        variants: editing.variants.filter((_, i) => i !== vIdx),
                      })
                    }
                  >
                    <Icon name="close" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {rowError && (
            <p className="form-error" role="alert">
              {rowError}
            </p>
          )}
          <div className="draft-menu-actions">
            <button type="button" className="button button-primary" onClick={saveRow}>
              Save dish
            </button>
            <button
              type="button"
              className="button button-neutral"
              onClick={() => setEditing(null)}
            >
              Cancel
            </button>
            {editing.index < rows.length && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setText(formatMenuRows(rows.filter((_, index) => index !== editing.index)));
                  if (onVariantsChange && editing.originalKey) {
                    const nextMap = { ...(variantsByRow ?? {}) };
                    delete nextMap[editing.originalKey];
                    onVariantsChange(nextMap);
                  }
                  setEditing(null);
                }}
              >
                Remove
              </button>
            )}
          </div>
        </fieldset>
      )}
      <details
        className="draft-menu-import-tools"
        open={(!rows.length || skipped.length > 0) || undefined}
      >
        <summary>Import menu or business details</summary>
        {reference && !showingSource && (
          <button
            type="button"
            className="button button-neutral"
            disabled={busy}
            onClick={() => {
              if (
                text.trim() &&
                !window.confirm("Replace the current draft menu with the source menu?")
              ) {
                return;
              }
              setEditing(null);
              setText(formatMenuRows(reference));
              setMessage("Source menu loaded. Review prices before saving.");
              setError("");
            }}
          >
            Reload {reference.length} items from the source
          </button>
        )}
        <label>
          Read a menu photo
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) {
                setEditing(null);
                void scan(file);
              }
            }}
          />
        </label>
        <label>
          Upload a business or menu file <small>JSON or JSON-LD</small>
          <input
            type="file"
            accept=".json,.jsonld,application/json,application/ld+json"
            disabled={busy}
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              setEditing(null);
              setError("");
              setMessage("");
              setBusy(true);
              try {
                await onBusinessFile(file);
              } catch (problem) {
                setError((problem as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          />
        </label>
        <label>
          Paste spreadsheet rows
          <textarea
            aria-describedby="draft-menu-format"
            rows={5}
            value={text}
            disabled={busy}
            maxLength={MAX_DRAFT_TEXT_CHARS}
            onChange={(event) => {
              setEditing(null);
              setText(event.target.value);
            }}
            placeholder={"Dish | Price | Section\nMargherita | 15 | Pizzas"}
          />
        </label>
        <p className="form-help" id="draft-menu-format">
          Separate the dish, price, section, and optional description with tabs or |. Prices use{" "}
          {currency}.
        </p>
        {skipped.length > 0 && (
          <p className="form-error" role="alert">
            Check {skipped.length === 1 ? "row" : "rows"} {skipped.slice(0, 8).join(", ")}
            {skipped.length > 8 ? ", and others" : ""}.
          </p>
        )}
      </details>
      {menuDiagnostics.length > 0 && (
        <div className="form-help" role="status">
          {menuDiagnostics.map((d, i) => (
            <p key={`${d.code}-${i}`} style={{ margin: "4px 0" }}>
              {d.hint || d.message}
            </p>
          ))}
        </div>
      )}
      {notice && (
        <p className="form-help" role="status">
          {notice}
        </p>
      )}
      {message && (
        <p className="form-help" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {recognized && (
        <details className="draft-text">
          <summary>Text read from photo</summary>
          <pre>{recognized}</pre>
        </details>
      )}
    </section>
  );
}
