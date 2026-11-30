"use client";

import { useEffect, useRef, useState } from "react";
import { requestLabels, type ServiceBoard, type Venue } from "../lib/vitrine";
import { Icon } from "./vitrine-ui";
import { WaitlistForm } from "./vitrine-guest";
import { submitJson } from "./vitrine-forms";

const sample: ServiceBoard = {
  requests: [{ id: "sample-server", kind: "server", table_name: "Table 01", created_at: 0 }, { id: "sample-bill", kind: "bill", table_name: "Table 04", created_at: 0 }],
  waiting: [{ id: "sample-walk-in", name: "Maya B.", phone: "", party: 3, status: "waiting", created_at: 0 }],
};

export function ServiceDesk({ venue, demo, pending, onSave }: {
  venue: Venue; demo: boolean; pending: boolean; onSave: (values: { qrService: boolean; waitlist: boolean }) => void;
}) {
  const [board, setBoard] = useState<ServiceBoard>(demo ? sample : { requests: [], waiting: [] });
  const [loading, setLoading] = useState(!demo);
  const [working, setWorking] = useState("");
  const [addParty, setAddParty] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const reading = useRef<AbortController | null>(null);
  const localTime = new Intl.DateTimeFormat("en-GB", { timeZone: venue.timezone, hour: "2-digit", minute: "2-digit" });

  async function refresh() {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    try {
      const response = await fetch(`/api/service?slug=${encodeURIComponent(venue.slug)}`, { signal: controller.signal, cache: "no-store" });
      const result = await response.json() as ServiceBoard & { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not load services.");
      if (!controller.signal.aborted) { setBoard(result); setError(""); }
    } catch (problem) {
      if (!controller.signal.aborted) setError((problem as Error).message);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    if (demo) return;
    void refresh();
    const interval = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 15000);
    return () => { window.clearInterval(interval); reading.current?.abort(); };
  }, [demo, venue.slug]);

  async function update(action: string, id: string, status?: string) {
    if (demo) {
      setBoard(previous => action === "handle-request"
        ? { ...previous, requests: previous.requests.filter(request => request.id !== id) }
        : { ...previous, waiting: status === "closed" ? previous.waiting.filter(entry => entry.id !== id) : previous.waiting.map(entry => entry.id === id ? { ...entry, status: "contacted" } : entry) });
      return;
    }
    setWorking(id);
    setNotice("");
    setError("");
    try {
      await submitJson("/api/service", { action, id, status, slug: venue.slug });
      await refresh();
      setNotice(action === "handle-request" ? "Request marked handled." : "Waitlist updated.");
    } catch (problem) { setError((problem as Error).message); }
    finally { setWorking(""); }
  }

  return <div className="service-desk">
    <form key={`${venue.qr_service}-${venue.waitlist}`} className="panel service-settings" onSubmit={event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      onSave({ qrService: values.has("qr-service"), waitlist: values.has("waitlist") });
    }}>
      <h2>Guest service settings</h2>
      <div><label><input name="qr-service" type="checkbox" defaultChecked={!!venue.qr_service} disabled={demo || pending}/><span><b>Table service requests</b><small>Guests can call a server or ask for the bill from a seated table’s QR menu.</small></span></label><label><input name="waitlist" type="checkbox" defaultChecked={!!venue.waitlist} disabled={demo || pending}/><span><b>Guest walk-in waitlist</b><small>Accept same-day waitlist entries from the website during opening hours.</small></span></label></div>
      {!demo && <button className="button button-primary" disabled={pending}>{pending ? "Saving…" : "Save service settings"}</button>}
    </form>
    {error && <p className="form-error" role="alert">{error}</p>}
    {notice && <p className="form-success" role="status">{notice}</p>}
    <div className="service-queues">
      <section className="panel service-queue">
        <header><div><Icon name="bell"/><h2>Table requests</h2></div>{!demo && <button type="button" className="text-button" onClick={() => void refresh()}>Refresh</button>}</header>
        {board.requests.map(request => <article key={request.id}><div><b>{request.table_name}</b><p>{requestLabels[request.kind]}{!!request.created_at && ` · ${localTime.format(request.created_at)}`}</p></div><button type="button" className="button button-neutral" disabled={!!working} onClick={() => void update("handle-request", request.id)}>Mark handled</button></article>)}
        {!board.requests.length && <p className="queue-empty" role="status">{loading ? "Loading requests…" : "No open requests."}</p>}
      </section>
      <section className="panel service-queue">
        <header><div><Icon name="people"/><h2>Today’s waitlist</h2></div>{!demo && <button type="button" className="text-button" onClick={() => setAddParty(!addParty)}>{addParty ? "Close form" : "Add party"}</button>}</header>
        {addParty && <WaitlistForm slug={venue.slug} staff onSaved={() => { setAddParty(false); setNotice("Party added."); void refresh(); }}/>}
        {board.waiting.map(entry => <article key={entry.id}><div><b>{entry.name}</b><p>{entry.party} {entry.party === 1 ? "guest" : "guests"} · {entry.status === "contacted" ? "Contacted" : "Waiting"}{!!entry.created_at && ` · ${localTime.format(entry.created_at)}`}</p>{entry.phone && <a href={`tel:${entry.phone}`}>{entry.phone}</a>}</div>
          <div className="queue-actions">{entry.status === "waiting" && <button type="button" className="button button-neutral" disabled={!!working} onClick={() => void update("waitlist-status", entry.id, "contacted")}>Mark contacted</button>}<button type="button" className="text-button" disabled={!!working} onClick={() => void update("waitlist-status", entry.id, "closed")}>Close entry</button></div></article>)}
        {!board.waiting.length && <p className="queue-empty" role="status">{loading ? "Loading waitlist…" : "Nobody is waiting."}</p>}
      </section>
    </div>
  </div>;
}
