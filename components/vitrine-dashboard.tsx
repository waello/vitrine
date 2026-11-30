"use client";

import { useRef, useState, type FormEvent } from "react";
import { MenuEditor, MenuManager } from "./vitrine-menu-admin";
import { DesignStudio } from "./vitrine-studio";
import { TableQrDialog } from "./vitrine-table-qr";
import { ServiceDesk } from "./vitrine-service-desk";
import { Icon, Brand } from "./vitrine-ui";
import { WorkspaceAccountLinks, type WorkspaceAccount } from "./vitrine-account";
import { BookingForm, preparePhoto, submitJson } from "./vitrine-forms";
import { clock, dayNames, optionsCurrency, optionsTimezone, type MenuItem, type Table, type Venue, type Workspace } from "../lib/vitrine";

const tabs = [
  { key: "reservations", label: "Reservations", icon: "calendar" },
  { key: "tables", label: "Tables", icon: "table" },
  { key: "service", label: "Service", icon: "bell" },
  { key: "menu", label: "Menu", icon: "book" },
  { key: "website", label: "Website", icon: "window" },
] as const;
type Tab = (typeof tabs)[number]["key"];

function FormButtons({ pending, label, cancel }: { pending: boolean; label: string; cancel?: () => void }) {
  return <div className="form-buttons"><button className="button button-primary" disabled={pending}>{pending ? "Saving…" : label}</button>{cancel && <button type="button" onClick={cancel} className="button button-neutral">Cancel</button>}</div>;
}

function WebsiteSettings({ venue, pending, demo, onSave }: {
  venue: Venue; pending: boolean; demo: boolean; onSave: (value: Record<string, unknown>) => void;
}) {
  const [photo, setPhoto] = useState(venue.photo);
  const [photoError, setPhotoError] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const days = form.getAll("days").map(Number);
    onSave({ ...Object.fromEntries(form), action: "settings", days, photo, booking: form.has("booking"), duration: Number(form.get("duration")) });
  }
  return <form onSubmit={submit} className="panel edit-panel settings-form">
    <fieldset disabled={demo || pending}>
      <h2>Business profile</h2>
      <div className="form-row"><label>Business name<input name="name" defaultValue={venue.name} required maxLength={75}/></label><label>Phone<input name="phone" type="tel" defaultValue={venue.phone} maxLength={36}/></label></div>
      <label>Description<textarea name="description" defaultValue={venue.description} placeholder="Tell guests what makes your place special." rows={3} maxLength={600}/></label>
      <label>Address<input name="address" defaultValue={venue.address} maxLength={200}/></label>
      <label>Business profile link<input name="source" type="url" defaultValue={venue.source} placeholder="Google Maps, Instagram, or TikTok" maxLength={2048}/></label>
      <div className="settings-photo"><div>{photo ? <img src={photo} alt="Current website photo"/> : <Icon name="upload"/>}</div><div><label>Cover photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={async event => {
        const file = event.target.files?.[0];
        if (!file) return;
        setPhotoBusy(true);
        setPhotoError("");
        try { setPhoto(await preparePhoto(file)); } catch (error) { setPhotoError((error as Error).message); }
        finally { setPhotoBusy(false); }
      }}/></label>{photo && <button type="button" className="text-button" onClick={() => setPhoto("")}>Remove photo</button>}{photoBusy && <p className="form-help">Preparing photo…</p>}{photoError && <p className="form-error" role="alert">{photoError}</p>}</div></div>
      <div className="form-row"><label>Default venue palette<select name="theme" defaultValue={venue.theme}><option value="olive">Olive</option><option value="clay">Terracotta</option><option value="ink">Indigo</option></select></label><label>Menu currency<select name="currency" defaultValue={venue.currency}>{optionsCurrency.map(currency => <option key={currency}>{currency}</option>)}</select></label></div>
      <hr/><h2>Opening hours and bookings</h2>
      <label>Time zone<select name="timezone" defaultValue={venue.timezone}>{optionsTimezone.map(zone => <option key={zone}>{zone}</option>)}</select></label>
      <div className="day-field"><span>Opening days</span><div className="day-pills">{dayNames.map((day, i) => <label key={day}><input type="checkbox" name="days" value={i} defaultChecked={venue.days.split(",").includes(String(i))}/><span>{day}</span></label>)}</div></div>
      <div className="form-row"><label>Opens<input type="time" name="open" defaultValue={clock(venue.open)} required/></label><label>Closes<input type="time" name="close" defaultValue={clock(venue.close)} required/></label></div>
      <div className="form-row"><label>Table duration<select name="duration" defaultValue={venue.duration}>{[30, 45, 60, 75, 90, 105, 120, 150, 180, 210, 240].map(value => <option key={value} value={value}>{value} minutes</option>)}</select></label><label className="check-inline"><input type="checkbox" name="booking" defaultChecked={!!venue.booking}/> Accept online reservations</label></div>
    </fieldset>
    {!demo && <FormButtons pending={pending || photoBusy} label="Save website settings"/>}
  </form>;
}

export function WorkspacePanel({ initial, date: initialDate, businesses = [], tab, demo = false, account }: {
  initial: Workspace; date: string; businesses?: Pick<Venue, "slug" | "name" | "kind" | "published">[]; tab?: string; demo?: boolean; account?: WorkspaceAccount;
}) {
  const [data, setData] = useState(initial);
  const [date, setDate] = useState(initialDate);
  const [active, setActive] = useState<Tab>(tabs.find(value => value.key === tab)?.key ?? "reservations");
  const [pending, setPending] = useState(false);
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState("");
  const [showBooking, setShowBooking] = useState(false);
  const [editMenu, setEditMenu] = useState<MenuItem | null>();
  const [editTable, setEditTable] = useState<Table | null>();
  const [qrTable, setQrTable] = useState<Table | null>(null);
  const [websitePanel, setWebsitePanel] = useState<"design" | "business">("design");
  const refreshRequest = useRef<AbortController | null>(null);
  const { venue, tables, reservations, items } = data;
  const activeBookings = reservations.filter(reservation => ["confirmed", "seated"].includes(reservation.status));
  const venueUrl = `/s/${venue.slug}`;
  const activeLabel = tabs.find(value => value.key === active)?.label;

  function navigate(next: Tab) {
    setActive(next);
    setMessage("");
    setSuccess("");
    if (!demo) window.history.replaceState({}, "", `/dashboard?site=${venue.slug}&tab=${next}`);
  }

  async function read(nextDate = date) {
    if (!nextDate || demo) return;
    refreshRequest.current?.abort();
    const controller = new AbortController();
    refreshRequest.current = controller;
    setReading(true);
    try {
      const query = new URLSearchParams({ slug: venue.slug, date: nextDate });
      const response = await fetch(`/api/workspace?${query}`, { cache: "no-store", signal: controller.signal });
      const result = await response.json() as Workspace & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not refresh the dashboard.");
      if (!controller.signal.aborted) { setData(result); setDate(nextDate); }
    } catch (error) {
      if (!controller.signal.aborted) setMessage((error as Error).message);
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  }

  async function save(value: Record<string, unknown>, notice = "Saved.") {
    setPending(true);
    setMessage("");
    setSuccess("");
    try {
      await submitJson("/api/workspace", { ...value, slug: venue.slug });
      setEditMenu(undefined);
      setEditTable(undefined);
      setSuccess(notice);
      await read();
    } catch (error) { setMessage((error as Error).message); }
    finally { setPending(false); }
  }

  return <div className="workspace">
    {editMenu !== undefined && <MenuEditor key={editMenu?.id ?? "new-dish"} item={editMenu} categories={[...new Set(items.map(item => item.category))]} currency={venue.currency} pending={pending} error={message} onClose={() => { setEditMenu(undefined); setMessage(""); }} onSave={fields => void save(fields, "Dish saved.")} onRemove={id => void save({ action: "remove-menu", id }, "Dish removed.")}/>}
    {qrTable && <TableQrDialog table={qrTable} slug={venue.slug} business={venue.name} published={!!venue.published} onClose={() => setQrTable(null)}/>}
    <header className="workspace-header"><Brand/><div>{demo ? <><a className="button button-neutral" href="/">Back to Vitrine</a><a className="button button-primary" href="/setup">Create a website</a></> : <><a className="button button-neutral" href={venueUrl} target="_blank" rel="noreferrer"><Icon name="eye"/> Preview website</a>{account && <WorkspaceAccountLinks {...account}/>}</>}</div></header>
    <div className="workspace-body">
      <aside className="workspace-sidebar">
        {demo ? <div className="workspace-picker-static"><span className="venue-avatar">DO</span><div><b>{venue.name}</b><small>Example workspace</small></div></div> : <>
          <label className="workspace-picker-label" htmlFor="site-switcher">Your businesses</label>
          <select id="site-switcher" value={venue.slug} onChange={event => window.location.assign(`/dashboard?site=${encodeURIComponent(event.target.value)}`)}>
            {businesses.map(business => <option key={business.slug} value={business.slug}>{business.name}</option>)}
          </select>
        </>}
        <nav aria-label="Owner dashboard">{tabs.map(value => <button key={value.key} type="button" aria-current={active === value.key ? "page" : undefined} onClick={() => navigate(value.key)}><Icon name={value.icon}/>{value.label}</button>)}</nav>
        {!demo && <a className="new-business" href="/setup"><Icon name="plus"/> New business</a>}
      </aside>
      <main className="workspace-main">
        <div className="workspace-title"><div><p className="eyebrow"><span/> {demo ? "EXAMPLE DASHBOARD" : venue.name}</p><h1>{activeLabel}</h1></div>
          {active === "reservations" && !demo && <button className="button button-primary" type="button" onClick={() => setShowBooking(!showBooking)}><Icon name={showBooking ? "close" : "plus"}/>{showBooking ? "Close form" : "Add booking"}</button>}
          {active === "menu" && <div className="menu-workspace-actions">
            {!!items.length && <a className="button button-neutral" href={tables.length ? `${venueUrl}/table/${tables[0].id}` : `${venueUrl}#menu`} target="_blank" rel="noreferrer"><Icon name="eye"/> Preview menu</a>}
            {!demo && <button className="button button-primary" type="button" onClick={() => { setEditMenu(null); setMessage(""); }}><Icon name="plus"/> Add dish</button>}
          </div>}
          {active === "tables" && !demo && <button className="button button-primary" type="button" onClick={() => { setEditTable(null); setMessage(""); }}><Icon name="plus"/> Add table</button>}
          {active === "website" && <a className="button button-neutral" href={venueUrl} target="_blank" rel="noreferrer"><Icon name="eye"/> {venue.published ? "Open website" : "Preview draft"}</a>}
        </div>
        {message && editMenu === undefined && <p className="form-error notice" role="alert">{message}</p>}
        {success && <p className="form-success notice" role="status">{success}</p>}
        {active === "reservations" && <>
          {showBooking && <div className="panel edit-panel"><h2>Add a phone booking or walk-in</h2><BookingForm slug={venue.slug} today={initialDate} selectedDate={date} staff onSaved={nextDate => { setShowBooking(false); setSuccess("Reservation added."); void read(nextDate); }}/></div>}
          <div className="workspace-toolbar"><label>Service date<input type="date" value={date} onChange={event => void read(event.target.value)} disabled={demo || pending}/></label>{reading && <span role="status">Refreshing…</span>}</div>
          <div className="workspace-metrics">
            <div className="panel"><Icon name="calendar"/><span>Upcoming bookings</span><strong>{activeBookings.filter(r => r.status === "confirmed").length}</strong></div>
            <div className="panel"><Icon name="people"/><span>Guests expected or seated</span><strong>{activeBookings.reduce((sum, reservation) => sum + reservation.party, 0)}</strong></div>
            <div className="panel"><Icon name="table"/><span>Seated parties</span><strong>{activeBookings.filter(r => r.status === "seated").length}</strong></div>
          </div>
          <section className="panel reservation-list"><h2>Bookings for {date}</h2>
            {!reservations.length && <div className="workspace-empty-state"><Icon name="calendar"/><p>No reservations for this date.</p>{tables.length === 0 && <button type="button" className="text-button" onClick={() => navigate("tables")}>Set up your tables</button>}</div>}
            {reservations.map(r => <article key={r.id} className="reservation-row">
              <time>{clock(r.start)}</time><div><b>{r.name}</b><small>{r.party} {r.party === 1 ? "guest" : "guests"} · {r.table_name} · {r.channel === "website" ? "Online" : r.channel === "phone" ? "Phone" : "Walk-in"}</small>{r.contact && <a href={`tel:${r.contact}`}>{r.contact}</a>}</div>
              <span className={`status-pill status-${r.status}`}>{r.status}</span>
              {!demo && ["confirmed", "seated"].includes(r.status) && <div className="row-actions">
                <button className="text-button" type="button" disabled={pending || reading} onClick={() => void save({ action: "reservation-status", id: r.id, status: r.status === "confirmed" ? "seated" : "completed" })}>{r.status === "confirmed" ? "Seat guests" : "Complete"}</button>
                <button className="text-button muted" type="button" disabled={pending || reading} onClick={() => void save({ action: "reservation-status", id: r.id, status: "cancelled" })}>Cancel</button>
              </div>}
            </article>)}
          </section>
        </>}
        {active === "tables" && <>
          {editTable !== undefined && <form className="panel edit-panel" key={editTable?.id ?? "new-table"} onSubmit={event => {
            event.preventDefault(); const fields = new FormData(event.currentTarget);
            void save({ ...Object.fromEntries(fields), action: "table", ...(editTable && { id: editTable.id }), seats: Number(fields.get("seats")), enabled: fields.has("enabled") });
          }}>
            <h2>{editTable ? "Edit table" : "New table"}</h2><div className="form-row"><label>Table name<input name="name" defaultValue={editTable?.name} maxLength={36} required/></label><label>Section<input name="area" defaultValue={editTable?.area ?? "Dining room"} maxLength={50} required/></label></div><div className="form-row"><label>Seats<input name="seats" type="number" min="1" max="24" defaultValue={editTable?.seats ?? 2} required/></label><label className="check-inline"><input name="enabled" type="checkbox" defaultChecked={editTable ? !!editTable.enabled : true}/> Available for bookings</label></div><FormButtons pending={pending} label="Save table" cancel={() => setEditTable(undefined)}/>
          </form>}
          {!!tables.length && <div className="table-grid">{tables.map(table => {
            const busy = activeBookings.filter(r => r.table_id === table.id);
            return <article className="panel table-card" key={table.id}><div><Icon name="table"/><span className={`status-pill status-${table.enabled ? "confirmed" : "cancelled"}`}>{table.enabled ? "Bookable" : "Blocked"}</span></div><h2>{table.name}</h2><p>{table.area} · {table.seats} seats</p><p>{busy.length} {busy.length === 1 ? "booking" : "bookings"} on {date}</p><footer className="table-card-actions"><button type="button" className="button button-neutral" onClick={() => setQrTable(table)}><Icon name="qr"/> QR code</button>{!demo && <button type="button" className="text-button" onClick={() => { setEditTable(table); setMessage(""); }}>Edit table</button>}</footer></article>;
          })}</div>}
          {!tables.length && <div className="panel workspace-empty-state"><Icon name="table"/><p>Add your first table to start taking reservations.</p></div>}
        </>}
        {active === "service" && <ServiceDesk venue={venue} demo={demo} pending={pending} onSave={fields => void save({ action: "service-settings", ...fields }, "Service settings saved.")}/>}
        {active === "menu" && <MenuManager items={items} currency={venue.currency} demo={demo} pending={pending}
          onEdit={item => { setEditMenu(item); setMessage(""); }}
          onAvailability={item => void save({ action: "menu-availability", id: item.id, available: !item.available }, item.available ? "Dish marked sold out." : "Dish marked available.")}/>}
        {active === "website" && <>
          <div className="panel publish-card"><div><span className={`status-pill status-${venue.published ? "confirmed" : "draft"}`}>{venue.published ? "Published" : "Private draft"}</span><h2>{venue.name}</h2><a href={venueUrl} target="_blank" rel="noreferrer">{venueUrl}</a></div>{!demo && <button className={`button ${venue.published ? "button-neutral" : "button-primary"}`} type="button" disabled={pending} onClick={() => {
            if (venue.published && !window.confirm("Unpublish this website? Its guests will lose access, but your menu and bookings will be kept.")) return;
            void save({ action: "publish", published: !venue.published }, venue.published ? "Website unpublished." : "Website published.");
          }}>{venue.published ? "Unpublish website" : "Publish website"}</button>}</div>
          <nav className="website-settings-nav" aria-label="Website settings">
            <button type="button" aria-pressed={websitePanel === "design"} onClick={() => setWebsitePanel("design")}><Icon name="spark"/> Design</button>
            <button type="button" aria-pressed={websitePanel === "business"} onClick={() => setWebsitePanel("business")}><Icon name="settings"/> Business settings</button>
          </nav>
          <div hidden={websitePanel !== "design"}><DesignStudio venue={venue} pending={pending} demo={demo} onSave={design => void save({ action: "design", design }, "Design saved.")}/></div>
          <div hidden={websitePanel !== "business"}><WebsiteSettings venue={venue} pending={pending} demo={demo} onSave={fields => void save(fields)}/></div>
        </>}
      </main>
    </div>
  </div>;
}
