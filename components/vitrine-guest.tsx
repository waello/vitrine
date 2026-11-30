"use client";

import { useState, type FormEvent } from "react";
import { dietaryTags, matchesMenuItem, money, requestLabels, type MenuItem, type RequestKind } from "../lib/vitrine";
import { Icon } from "./vitrine-ui";
import { submitJson } from "./vitrine-forms";

function DishPrice({ item, currency, french }: { item: MenuItem; currency: string; french: boolean }) {
  const price = french && currency === "TND"
    ? new Intl.NumberFormat("fr-TN", { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(item.price / 1000) + " DT"
    : money(item.price, currency);
  return <div className="dish-price"><span>{price}</span>{!item.available && <small>{french ? "Épuisé" : "Sold out"}</small>}</div>;
}

function DishTags({ item }: { item: MenuItem }) {
  const tags = dietaryTags.filter(tag => item.tags.split(",").includes(tag.id));
  return tags.length ? <ul className="dish-tags">{tags.map(tag => <li key={tag.id}>{tag.label}</li>)}</ul> : null;
}

export function GuestMenu({ items, currency, french = false }: { items: MenuItem[]; currency: string; french?: boolean }) {
  const categories = [...new Set(items.map(item => item.category))];
  const diets = dietaryTags.filter(tag => items.some(item => item.tags.split(",").includes(tag.id)));
  const [category, setCategory] = useState("");
  const [diet, setDiet] = useState("");
  const [query, setQuery] = useState("");
  const filtersActive = Boolean(category || diet || query.trim());
  const dish = !filtersActive ? items.find(item => item.featured && item.available && item.photo) : undefined;
  const visible = items.filter(item => item !== dish && (!category || item.category === category) &&
    (!diet || item.tags.split(",").includes(diet)) && matchesMenuItem(item, query));
  const choices = [{ value: "", label: french ? "Toute la carte" : "Full menu" }, ...categories.map(value => ({ value, label: value }))];
  return <div className="dish-book menu-directory">
    <div className="dish-controls menu-directory-controls">
      <div className="dish-filter-row">
        <label className="dish-search"><Icon name="search"/><span className="sr-only">{french ? "Rechercher dans la carte" : "Search menu"}</span><input type="search" placeholder={french ? "Rechercher un plat" : "Find a dish"} value={query} onChange={event => setQuery(event.target.value)}/></label>
        {!!diets.length && <label className="dish-filter"><span className="sr-only">{french ? "Préférences alimentaires" : "Dietary preference"}</span><select value={diet} onChange={event => setDiet(event.target.value)}><option value="">{french ? "Régime" : "Dietary"}</option>{diets.map(tag => <option key={tag.id} value={tag.id}>{tag.label}</option>)}</select></label>}
      </div>
      {categories.length > 1 && <nav className="dish-categories" aria-label={french ? "Catégories de la carte" : "Menu sections"}>
        {choices.map(({ value, label }) => <button type="button" key={value} aria-pressed={category === value} onClick={() => setCategory(value)}>
          {label}<small aria-hidden="true">{value ? items.filter(item => item.category === value).length : items.length}</small>
        </button>)}
      </nav>}
    </div>
    <div className="menu-directory-results">
      {dish && <article className="dish-feature">
        <img src={dish.photo} alt="" width="520" height="350" loading="lazy"/>
        <div><h3>{dish.name}</h3>{dish.details && <p className="dish-details">{dish.details}</p>}<DishTags item={dish}/><DishPrice item={dish} currency={currency} french={french}/></div>
      </article>}
      {filtersActive && visible.length > 0 && <p className="menu-result-count" role="status">{visible.length} {french ? (visible.length === 1 ? "résultat" : "résultats") : (visible.length === 1 ? "result" : "results")}</p>}
      {!visible.length && !dish && <div className="menu-empty"><p role="status">{french ? "Aucun plat trouvé." : "No dishes match."}</p><button type="button" className="button venue-outline" onClick={() => { setQuery(""); setDiet(""); setCategory(""); }}>{french ? "Effacer les filtres" : "Clear filters"}</button></div>}
      <div className="dish-sections">
        {categories.map(value => {
          const entries = visible.filter(item => item.category === value);
          if (!entries.length) return null;
          return <section className="dish-section" key={value} aria-label={value}>
            <h3>{value}</h3>
            <div className={entries.length > 7 ? "menu-directory-entries menu-directory-columns" : "menu-directory-entries"}>
              {entries.map(item => <article className="dish-entry" key={item.id}>
                {item.photo && <img className="menu-item-photo" src={item.photo} width="84" height="76" loading="lazy" alt=""/>}
                <div><h4>{item.name}</h4>{item.details && <p className="dish-details">{item.details}</p>}<DishTags item={item}/></div>
                <DishPrice item={item} currency={currency} french={french}/>
              </article>)}
            </div>
          </section>;
        })}
      </div>
    </div>
  </div>;
}

export function GuestTableService({ slug, code, initialActive, demo }: { slug: string; code: string; initialActive: boolean; demo: boolean }) {
  const [active, setActive] = useState(initialActive);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<RequestKind[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function check() {
    setBusy(true);
    setError("");
    try {
      const params = new URLSearchParams({ slug, table: code });
      const response = await fetch(`/api/service?${params}`, { cache: "no-store" });
      if (!response.ok) throw new Error("Could not check table service. Please try again.");
      const data = await response.json() as { active: boolean };
      setActive(data.active);
      if (!data.active) setMessage("Service is available after staff seat your party.");
    } catch (problem) {
      setError((problem as Error).message);
    } finally { setBusy(false); }
  }

  async function send(kind: RequestKind) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await submitJson("/api/service", { action: "request-table", slug, table: code, kind });
      setSent(previous => [...previous, kind]);
      setMessage(demo ? "Sample request sent." : kind === "server" ? "Your server has been called." : "Your bill request was sent.");
    } catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  }
  return <section className={`guest-table-service${active ? " table-service-open" : ""}`} id="table-actions" aria-labelledby="table-actions-title">
    <div className="table-service-heading"><h2 id="table-actions-title">At your table</h2></div>
    {active ? <div className="guest-table-buttons">
      {(["server", "bill"] as const).map(kind => <button type="button" key={kind} className="button venue-outline" disabled={busy || sent.includes(kind)} onClick={() => void send(kind)}><Icon name={sent.includes(kind) ? "check" : kind === "server" ? "bell" : "receipt"}/>{sent.includes(kind) ? (kind === "server" ? "Server called" : "Bill requested") : requestLabels[kind]}</button>)}
    </div> : <p>Table service opens when staff seat your party. <button type="button" className="text-button" disabled={busy} onClick={() => void check()}>{busy ? "Checking…" : "Check again"}</button></p>}
    {message && <p role="status">{message}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}

export function WaitlistForm({ slug, staff = false, demo = false, onSaved }: {
  slug: string; staff?: boolean; demo?: boolean; onSaved?: () => void;
}) {
  const [status, setStatus] = useState<"ready" | "sending" | "done">("ready");
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("sending");
    setError("");
    const form = event.currentTarget;
    const values = new FormData(form);
    try {
      await submitJson("/api/service", { ...Object.fromEntries(values), slug, action: staff ? "add-waitlist" : "join-waitlist", party: Number(values.get("party")) });
      form.reset();
      setStatus(staff ? "ready" : "done");
      onSaved?.();
    } catch (problem) { setError((problem as Error).message); setStatus("ready"); }
  }
  if (status === "done") return <p role="status" className="form-success">{demo ? "Sample waitlist entry complete." : "You’re on the waitlist. The restaurant can call you when a table opens."}</p>;
  return <form className="booking-form wait-form" onSubmit={submit}>
    <div className="form-row"><label>{staff ? "Guest name" : "Your name"}<input name="name" autoComplete={staff ? "off" : "name"} maxLength={85} required/></label>
    <label>Phone<input name="phone" type="tel" autoComplete={staff ? "off" : "tel"} maxLength={36} required/></label></div>
    <label>Party size<input name="party" type="number" min={1} max={24} defaultValue={2} required/></label>
    {demo && <p className="form-help">Example only. Use fictional details.</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="button button-primary" disabled={status === "sending"}>{status === "sending" ? "Saving…" : staff ? "Add to waitlist" : "Join today’s waitlist"}</button>
  </form>;
}
