"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "./vitrine-ui";
import { clock, type Slot } from "../lib/vitrine";

export async function submitJson<Result = { ok: true }>(path: string, data: unknown): Promise<Result> {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  const result = await response.json().catch(() => null) as (Result & { error?: string }) | null;
  if (!response.ok || !result) throw new Error(result?.error ?? "Something went wrong. Try again.");
  return result;
}

export function BookingForm({ slug, today, selectedDate = today, demo = false, staff = false, onSaved }: {
  slug: string; today: string; selectedDate?: string; demo?: boolean; staff?: boolean; onSaved?: (date: string) => void;
}) {
  const [date, setDate] = useState(selectedDate >= today ? selectedDate : today);
  const [party, setParty] = useState("2");
  const [time, setTime] = useState("");
  const [table, setTable] = useState("");
  const [channel, setChannel] = useState(staff ? "phone" : "website");
  const [slots, setSlots] = useState<Slot[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [checkError, setCheckError] = useState("");
  const [message, setMessage] = useState("");
  const [confirmation, setConfirmation] = useState<null | { name: string; date: string; time: string; party: string; reference: string }>(null);
  const [busy, setBusy] = useState(false);
  const requestId = useRef<string | null>(null);
  const maxDate = new Date(Date.parse(today) + 90 * 86400000).toISOString().slice(0, 10);
  const tables = slots.find(slot => String(slot.start) === time)?.tables ?? [];

  useEffect(() => {
    const controller = new AbortController();
    async function checkAvailability() {
      setLoading(true);
      setTime("");
      setTable("");
      setSlots([]);
      setCheckError("");
      if (!date) { setLoading(false); return; }
      const fields = new URLSearchParams({ slug, date, party, channel });
      try {
        const response = await fetch(`/api/reservations?${fields}`, { signal: controller.signal, cache: "no-store" });
        const result = await response.json() as { slots: Slot[]; error?: string };
        if (!response.ok) throw new Error(result.error);
        if (!controller.signal.aborted) setSlots(result.slots);
      } catch (error) {
        if (!controller.signal.aborted) setCheckError((error as Error).message || "Could not load available times.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void checkAvailability();
    return () => controller.abort();
  }, [slug, date, party, channel, refresh]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (time === "") return;
    setBusy(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "");
    const contact = String(form.get("contact") ?? "");
    if (!requestId.current) requestId.current = crypto.randomUUID();
    try {
      const result = await submitJson<{ id: string }>("/api/reservations", { slug, date, party: Number(party), start: Number(time), channel, name, contact, id: requestId.current, ...(table && { table }) });
      if (onSaved) onSaved(date);
      else setConfirmation({ name, date, time: clock(Number(time)), party, reference: result.id.slice(0,8).toUpperCase() });
      requestId.current = null;
    } catch (error) {
      setMessage((error as Error).message);
      setRefresh(previous => previous + 1);
    } finally { setBusy(false); }
  }

  if (confirmation) return <div className="booking-success" role="status">
    <Icon name="check"/><h3>{demo ? "Sample reservation complete" : "Your table is booked"}</h3>
    <p>{confirmation.name} · {confirmation.date} at {confirmation.time} · {confirmation.party} guests</p>
    <p>Reference {confirmation.reference}</p>{demo && <p>This is a demonstration. No real table was reserved.</p>}
    <button className="button button-neutral" type="button" onClick={() => { setConfirmation(null); setRefresh(previous => previous + 1); }}>Make another reservation</button>
  </div>;

  return <form className="booking-form" onSubmit={submit} onChange={() => { requestId.current = null; setMessage(""); }}>
    {staff && <label>Booking source<select value={channel} onChange={event => setChannel(event.target.value)}><option value="phone">Phone</option><option value="walk-in">Walk-in</option></select></label>}
    <div className="form-row">
      <label>Date<input type="date" value={date} min={today} max={maxDate} onChange={event => setDate(event.target.value)} required/></label>
      <label>Party size<select value={party} onChange={event => setParty(event.target.value)}>{Array.from({ length: staff ? 24 : 12 }, (_, i) => <option value={i + 1} key={i}>{i + 1} {i === 0 ? "guest" : "guests"}</option>)}</select></label>
    </div>
    <label>Time<select required value={time} disabled={loading || !slots.length} onChange={event => { setTime(event.target.value); setTable(""); }}>
      <option value="">{loading ? "Checking availability…" : slots.length ? "Select a time" : "No times available"}</option>
      {slots.map(slot => <option key={slot.start} value={slot.start}>{slot.immediate ? `Now (${clock(slot.start)})` : clock(slot.start)}</option>)}
    </select></label>
    {staff && !!tables.length && <label>Table<select value={table} onChange={event => setTable(event.target.value)}><option value="">Assign automatically</option>{tables.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
    {!loading && date && !slots.length && !checkError && <p className="form-help" role="status">Try another date or party size.</p>}
    {checkError && <p className="form-error" role="alert">{checkError} <button type="button" className="text-button" onClick={() => setRefresh(previous => previous + 1)}>Retry</button></p>}
    <div className="form-row">
      <label>{staff ? "Guest name" : "Your name"}<input name="name" autoComplete="name" required maxLength={85}/></label>
      <label>Phone {staff && <small>Optional</small>}<input name="contact" type="tel" autoComplete="tel" required={!staff} maxLength={36} placeholder={demo ? "Use a fictional number" : undefined}/></label>
    </div>
    {demo && <p className="form-help">Example only. Please use fictional booking details.</p>}
    {message && <p className="form-error" role="alert">{message}</p>}
    <button className="button button-primary" disabled={busy || loading || time === ""}>{busy ? "Saving…" : staff ? "Add reservation" : "Confirm reservation"}</button>
  </form>;
}

export async function preparePhoto(file: File, mode: "cover" | "logo" | "menu" = "cover") {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 15_000_000) {
    throw new Error("Choose a JPEG, PNG, or WebP photo under 15 MB.");
  }
  const logo = mode === "logo";
  const maxSide = mode === "menu" ? 720 : logo ? 384 : 1440;
  const maxLength = mode === "menu" ? 185000 : logo ? 150000 : 480000;
  const photograph = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  const proportion = Math.min(1, maxSide / Math.max(photograph.width, photograph.height));
  canvas.width = Math.max(1, Math.round(photograph.width * proportion));
  canvas.height = Math.max(1, Math.round(photograph.height * proportion));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not prepare this photo.");
  if (!logo) {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(photograph, 0, 0, canvas.width, canvas.height);
  photograph.close();
  for (const quality of [0.82, 0.68, 0.54, 0.4]) {
    const data = canvas.toDataURL(logo ? "image/webp" : "image/jpeg", quality);
    if (data.length <= maxLength) return data;
  }
  throw new Error("Choose a smaller photo.");
}
