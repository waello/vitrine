"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { inspectSource, type SourcePreview } from "../lib/vitrine-source";
import { MAX_MENU_DRAFT_ROWS, formatMenuRows, parseMenuRows } from "../lib/vitrine-menu-import";
import { reviewedMenuReference } from "../lib/vitrine-menu-references";
import { Brand, Icon } from "./vitrine-ui";
import { layouts, type Layout } from "../lib/vitrine-design";
import { preparePhoto, submitJson } from "./vitrine-forms";
import { DraftWebsitePreview } from "./vitrine-draft-preview";
import { MenuDraftEditor, recognizeMenu, scanMapsGallery } from "./vitrine-menu-draft";
import { optionsCurrency } from "../lib/vitrine";
import type { WebsiteImport } from "../lib/vitrine-website-data";
import type { ProfilePreview, PublicListing } from "../lib/vitrine-listing-data";
import { readTikTokProfile } from "../lib/vitrine-tiktok";
import type { MapsEvidence } from "../lib/vitrine-maps-data";
import { readStructuredBusiness } from "../lib/vitrine-structured-import";

type BusinessType = "restaurant" | "cafe";
const sample = "/setup?source=https%3A%2F%2Fmaps.app.goo.gl%2FfGzBi6KDHVRtqg7e8";

function inspect(input: string) {
  if (!input.trim()) return { preview: null, error: "" };
  try { return { preview: inspectSource(input), error: "" }; }
  catch (error) { return { preview: null, error: (error as Error).message }; }
}

function getSignInUrl(entry: string, values: Record<string, string>) {
  const signIn = new URL(entry, "https://app.local");
  signIn.searchParams.set("return_to", `/setup?${new URLSearchParams(values)}`);
  return signIn.pathname + signIn.search;
}

export function BusinessImport({ initialSource, initialName, initialAddress, initialPhone, initialDescription, initialCurrency, initialWebsite, initialKind, initialView, initialLayout, restore, signedIn, signInPath }: {
  initialSource: string; initialName: string; initialAddress?: string; initialPhone?: string; initialDescription?: string; initialCurrency?: string; initialWebsite?: string; initialKind: BusinessType; initialView: boolean; initialLayout?: Layout; restore: string; signedIn: boolean; signInPath: string;
}) {
  const [websiteInput, setWebsiteInput] = useState(initialWebsite ?? "");
  const [discovered, setDiscovered] = useState<WebsiteImport | null>(null);
  const [liveMaps, setMapsEvidence] = useState<MapsEvidence | null>(null);
  const [listing, setListing] = useState<PublicListing | null>(null);
  const [profile, setProfile] = useState<ProfilePreview | null>(null);
  const [discoveryError, setDiscoveryError] = useState("");
  const [galleryStatus, setGalleryStatus] = useState("");
  const [readingMenu, setReadingMenu] = useState(false);
  const [currency, setCurrency] = useState(initialCurrency ?? "TND");
  const [source, setSource] = useState(initialSource);
  const [result, setResult] = useState(() => inspect(initialSource));
  const initialReference = reviewedMenuReference(result.preview?.url ?? "");
  const [name, setName] = useState(initialName || result.preview?.name || initialReference?.name || "");
  const [address, setAddress] = useState(initialAddress ?? result.preview?.address ?? initialReference?.address ?? "");
  const [kind, setKind] = useState(initialKind);
  const [phone, setPhone] = useState(initialPhone ?? initialReference?.phone ?? "");
  const [description, setDescription] = useState(initialDescription ?? initialReference?.description ?? "");
  const [structuredNotice, showStructuredNotice] = useState("");
  const [photo, setPhoto] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [menuText, setMenuText] = useState(() => initialReference ? formatMenuRows(initialReference.menu) : "");
  const [menuBusy, setMenuBusy] = useState(false);
  const [chosenLayout, setLayout] = useState(initialLayout);
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [full, setFull] = useState(initialView);
  const [resolving, setResolving] = useState(Boolean(result.preview && (initialWebsite || result.preview.platform === "Website" || (result.preview.short && !initialReference))));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const descriptionReviewed = useRef(initialDescription !== undefined);
  const menuEdited = useRef(false);
  const reviewed = useRef(Boolean(initialName));
  const addressReviewed = useRef(initialAddress !== undefined);
  const phoneReviewed = useRef(initialPhone !== undefined);
  const lookup = useRef<AbortController | null>(null);

  function apply(preview: SourcePreview) {
    setResult({ preview, error: "" });
    const reference = reviewedMenuReference(preview.url);
    if (!reviewed.current) setName(reference?.name || preview.name || "");
    if (!addressReviewed.current) setAddress(reference?.address ?? preview.address ?? "");
    if (!phoneReviewed.current) setPhone(reference?.phone ?? "");
    if (!descriptionReviewed.current) setDescription(reference?.description ?? "");
    if (!menuEdited.current) setMenuText(reference ? formatMenuRows(reference.menu) : "");
  }

  async function expand(preview: SourcePreview, businessWebsite = "") {
    lookup.current?.abort();
    const request = new AbortController();
    lookup.current = request;
    setDiscoveryError("");
    setReadingMenu(false);
    setGalleryStatus("");
    setResolving(true);
    try {
      const response = await fetch("/api/source-preview", {
        method: "POST", signal: request.signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: preview.url, website: businessWebsite }),
      });
      const data = await response.json() as { preview?: SourcePreview; website?: WebsiteImport; websiteError?: string; error?: string; listing?: PublicListing; profile?: ProfilePreview; maps?: MapsEvidence };
      if (request.signal.aborted) return;
      if (!response.ok) throw new Error(data.error || "Link lookup failed.");
      const verifiedProfile = data.profile ?? (data.preview?.platform === "TikTok" && !data.websiteError ?
        await readTikTokProfile(data.preview, request.signal).catch(() => null) : null);
      if (request.signal.aborted) return;
      if (data.preview) apply(data.preview);
      setListing(data.listing ?? null);
      setMapsEvidence(data.maps ?? null);
      setProfile(verifiedProfile);
      const sourceName = data.maps?.name || verifiedProfile?.name || data.listing?.name;
      const sourceAddress = data.maps?.address || data.listing?.address;
      const sourcePhone = data.maps?.phone || data.listing?.phone;
      if (!reviewed.current && sourceName) setName(sourceName);
      if (!addressReviewed.current && sourceAddress) setAddress(sourceAddress);
      if (!phoneReviewed.current && sourcePhone) setPhone(sourcePhone);
      setDiscoveryError(data.websiteError ?? "");
      let menuAvailable = Boolean(data.website?.menu.length);
      if (data.website) {
        const record = data.website;
        const { menuImage, ...sourceRecord } = record;
        setDiscovered(sourceRecord);
        if (!reviewed.current && record.name && !data.maps?.name) setName(record.name);
        if (!addressReviewed.current && record.address && !data.maps?.address) setAddress(record.address);
        if (!phoneReviewed.current && record.phone && !data.maps?.phone) setPhone(record.phone);
        if (!descriptionReviewed.current && record.description) setDescription(record.description);
        if (!menuEdited.current && record.menu.length) {
          setMenuText(formatMenuRows(record.menu));
          setCurrency(record.currency);
        } else if (!menuEdited.current && menuImage) {
          setReadingMenu(true);
          try {
            const binary = Uint8Array.from(atob(menuImage.data), character => character.charCodeAt(0));
            const menuFile = new File([binary], "source-menu", { type: menuImage.type });
            const result = await recognizeMenu(menuFile, () => {});
            if (request.signal.aborted || menuEdited.current) return;
            if (result.rows.length) {
              menuAvailable = true;
              setDiscovered({ ...sourceRecord, menu: result.rows });
              setMenuText(formatMenuRows(result.rows));
              const explicit = /£|\bGBP\b/i.test(result.text) ? "GBP"
                : /€|\bEUR\b/i.test(result.text) ? "EUR"
                : /\b(TND|DT)\b/i.test(result.text) ? "TND" : "";
              if (explicit || sourceRecord.currency) setCurrency(explicit || sourceRecord.currency);
              showStructuredNotice("Prices were read from a menu image. Check each row against the source before saving.");
            } else setDiscoveryError("A menu image was found, but the prices could not be read. Open the source menu or upload a clearer image.");
          } catch {
            if (!request.signal.aborted) setDiscoveryError("Could not read the source menu image. Upload a clear photo or add the dishes.");
          } finally {
            if (!request.signal.aborted) setReadingMenu(false);
          }
        }
      }
      const maps = data.maps;
      if (!menuEdited.current && maps?.gallery?.length && !menuAvailable && !data.website?.menuPages?.length &&
          !reviewedMenuReference(maps.source)) {
        setReadingMenu(true);
        const pages: string[] = [];
        let galleryCurrency = "";
        const found = new Map<string, ReturnType<typeof parseMenuRows>["rows"][number]>();
        try {
          const readable = await scanMapsGallery(maps.gallery, request.signal, /tunisia/i.test(maps.address), (rows, url, currency) => {
            if (request.signal.aborted || menuEdited.current) return;
            if (currency && galleryCurrency && galleryCurrency !== currency) return;
            if (currency) galleryCurrency = currency;
            pages.push(url);
            for (const row of rows) {
              const key = row.name.normalize("NFKC").toLowerCase() + "|" + row.price;
              if (!found.has(key) && found.size < MAX_MENU_DRAFT_ROWS) found.set(key, row);
            }
            const menu = [...found.values()];
            setDiscovered({ source: maps.source, name: maps.name, address: maps.address, phone: maps.phone,
              description: "", photos: [], reviews: [], reviewUrl: "", ...data.website,
              menuUrl: pages[0], menuPages: [...pages], currency: galleryCurrency, menu });
            setMenuText(formatMenuRows(menu));
            if (currency) setCurrency(currency);
            setDiscoveryError("");
            showStructuredNotice(menu.length ? "Read from Google Maps photos. Check the dish names and prices against the originals before publishing." : "Menu photo found. Prices need review.");
          }, index => setGalleryStatus(`Checking photo ${index} of ${maps.gallery!.length} available${maps.galleryTotal && maps.galleryTotal > maps.gallery!.length ? ` (${maps.galleryTotal} listed on Maps)` : ""}…`));
          if (!request.signal.aborted && !menuEdited.current && !pages.length) setDiscoveryError(readable ? `Read ${readable} of ${maps.gallery.length} available photos. No dish and price pairs could be confirmed.` : "The menu reader could not open any gallery photos. Retry the import.");
        } catch {
          if (!request.signal.aborted && !found.size) setDiscoveryError("The gallery could not be read. Add a menu link or upload a menu photo.");
        } finally { if (!request.signal.aborted) setReadingMenu(false); }
      }
    } catch (error) {
      if (!request.signal.aborted) {
        apply(preview);
        setDiscoveryError(error instanceof Error ? error.message : "Link lookup failed.");
      }
    } finally {
      if (!request.signal.aborted) setResolving(false);
    }
  }

  useEffect(() => {
    const initial = inspect(initialSource).preview;
    if (initial && (initialWebsite || !reviewedMenuReference(initial.url))) void expand(initial, initialWebsite);
    return () => lookup.current?.abort();
  }, [initialSource, initialWebsite]);

  useEffect(() => {
    if (!restore) return;
    try {
      const draft = JSON.parse(sessionStorage.getItem("vitrine:draft:" + restore) ?? "null") as { photo?: string; menu?: string } | null;
      if (typeof draft?.photo === "string") setPhoto(draft.photo.slice(0, 480000));
      if (typeof draft?.menu === "string") { menuEdited.current = true; setMenuText(draft.menu.slice(0, 24000)); }
    } catch {}
  }, [restore]);

  function useLink() {
    lookup.current?.abort();
    setMessage("");
    setResolving(false);
    const found = inspect(source);
    if (!found.preview) {
      setResult({ preview: null, error: found.error || "Paste a business link first." });
      return;
    }
    apply(found.preview);
    if (!reviewedMenuReference(found.preview.url)) void expand(found.preview);
  }

  const current = result.preview ?? inspect(source).preview;
  const reference = reviewedMenuReference(result.preview?.url ?? "");
  const menuPages = discovered?.menuPages ?? reference?.menuPages;
  const mapsEvidence = liveMaps ?? reference?.maps ?? null;
  const layout = chosenLayout ?? (reference || discovered?.photos.length || mapsEvidence?.photos.length ? "bistro" : "courtyard");
  const parsed = parseMenuRows(menuText);
  const canSave = name.trim().length >= 2 && (!source.trim() || Boolean(current)) && !resolving &&
    !menuBusy && !photoBusy && !parsed.skipped.length && /^[+\d(). -]*$/.test(phone.trim());
  const values = { source: current?.url ?? "", name: name.trim(), address: address.trim(), phone: phone.trim(), description: description.trim(), kind, layout, currency, website: websiteInput.trim() };

  async function importBusinessFile(file: File) {
    if (file.size > 1_000_000) throw new Error("Choose a JSON or JSON-LD file under 1 MB.");
    const imported = readStructuredBusiness(await file.text(), name);
    const received = [];
    if (imported.name && !name.trim()) { setName(imported.name); reviewed.current = true; received.push("name"); }
    if (imported.address && !address.trim()) { setAddress(imported.address); addressReviewed.current = true; received.push("address"); }
    if (imported.phone && !phone.trim()) { setPhone(imported.phone); phoneReviewed.current = true; received.push("phone"); }
    if (imported.description && !description.trim()) { setDescription(imported.description); descriptionReviewed.current = true; received.push("description"); }
    if (imported.kind && !initialSource) setKind(imported.kind);
    if (imported.menu.length) {
      const existing = new Set(parsed.rows.map(row => JSON.stringify([row.category, row.name, row.price])));
      const fresh = imported.menu.filter(row => !existing.has(JSON.stringify([row.category, row.name, row.price]))).slice(0, Math.max(0, MAX_MENU_DRAFT_ROWS - parsed.rows.length));
      const next = [menuText.trimEnd(), formatMenuRows(fresh)].filter(Boolean).join("\n");
      if (next.length > 24000) throw new Error("This menu exceeds the draft limit. Import a smaller menu.");
      if (fresh.length) {
        menuEdited.current = true;
        setMenuText(next);
        received.push(`${fresh.length} menu ${fresh.length === 1 ? "item" : "items"}`);
      }
    }
    const report = received.length ? `Added ${received.join(", ")}. Review the draft before saving.` : "This file did not add any new details.";
    showStructuredNotice(report + (imported.excluded ? ` Skipped ${imported.excluded} menu entries with missing or non-TND prices.` : ""));
  }

  function viewWebsite(next: boolean) {
    setFull(next);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("view", "website");
    else url.searchParams.delete("view");
    if (source.trim()) url.searchParams.set("source", current?.url ?? source.trim());
    else url.searchParams.delete("source");
    if (chosenLayout) url.searchParams.set("look", chosenLayout);
    if (websiteInput.trim()) url.searchParams.set("website", websiteInput.trim());
    else url.searchParams.delete("website");
    url.hash = "";
    window.history.replaceState(window.history.state, "", url);
    window.scrollTo(0, 0);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!signedIn || saving || !canSave) return;
    setSaving(true);
    setMessage("");
    try {
      const created = await submitJson<{ slug: string }>("/api/workspace", { ...values, action: "create", photo, menuItems: parsed.rows });
      if (restore) { try { sessionStorage.removeItem("vitrine:draft:" + restore); } catch {} }
      window.location.assign(`/dashboard?site=${encodeURIComponent(created.slug)}&tab=website`);
    } catch (error) {
      setMessage((error as Error).message);
      setSaving(false);
    }
  }

  const selectLayout = <label className="preview-look"><span>Layout</span><select value={layout} onChange={event => {
    const selected = layouts.find(item => item.id === event.target.value);
    if (!selected) return;
    setLayout(selected.id);
    const url = new URL(window.location.href);
    url.searchParams.set("look", selected.id);
    window.history.replaceState(window.history.state, "", url);
  }}>{layouts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>;
  const imported = result.preview;
  const website = <DraftWebsitePreview
    name={name.trim() || (kind === "restaurant" ? "Your restaurant" : "Your café")}
    address={address.trim()} phone={phone.trim()} description={description.trim()} photo={photo} menu={parsed.rows}
    reference={reference} source={current} sourcedMenu={Boolean(reference && menuText === formatMenuRows(reference.menu))} currency={currency} discovered={discovered} mapsEvidence={mapsEvidence} layout={layout} compact={!full}
  />;

  const showPreview = Boolean(name.trim());
  const missingFields = [!address.trim() && "address", !phone.trim() && "phone", !parsed.rows.length && "menu"].filter(Boolean);
  if (full) return <section className="full-draft" aria-label="Website preview">
    <div className="preview-toolbar">
      <div className="preview-toolbar-leading"><Brand small/><span>{readingMenu ? (galleryStatus || "Reading the menu image…") : resolving ? "Checking the link…" : "Website preview"}</span></div>
      <div className="preview-toolbar-controls">
        {selectLayout}
        <div className="preview-devices" aria-label="Preview size">
          <button type="button" aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")}>Desktop</button>
          <button type="button" aria-pressed={device === "phone"} onClick={() => setDevice("phone")}>Phone</button>
        </div>
        <button type="button" className="button button-primary" onClick={() => viewWebsite(false)}>Edit draft</button>
      </div>
    </div>
    {(result.error || discoveryError) && <p className="form-error" role="alert">{result.error || discoveryError}</p>}
    <div className={`preview-viewport preview-viewport-${device}`}>{showPreview ? website : <div className="import-placeholder">
      <h2>{resolving ? "Opening your business link…" : "Add a business name to start"}</h2>
      {!resolving && <button type="button" className="button button-primary" onClick={() => viewWebsite(false)}>Back to editor</button>}
    </div>}</div>
  </section>;

  return <div className="import-layout">
    <form className="panel setup-form import-form" onSubmit={save}>
      <div className="import-link-block">
        <label htmlFor="profile-link">Business profile link <small>Optional</small></label>
        <div className="import-link-field">
          <input id="profile-link" type="text" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} placeholder="Paste your business link" value={source} maxLength={2048} aria-invalid={Boolean(result.error)} onChange={event => {
            lookup.current?.abort();
            setResolving(false);
            setReadingMenu(false);
            setSource(event.target.value);
            setResult({ preview: null, error: "" });
            setDiscovered(null);
            setMapsEvidence(null);
            setListing(null);
            setProfile(null);
            setDiscoveryError("");
            setWebsiteInput("");
            setMessage("");
            if (!reviewed.current) setName("");
            if (!addressReviewed.current) setAddress("");
            if (!phoneReviewed.current) setPhone("");
            if (!descriptionReviewed.current) setDescription("");
            showStructuredNotice("");
            if (!menuEdited.current) setMenuText("");
          }} onKeyDown={event => {
            if (event.key === "Enter") { event.preventDefault(); useLink(); }
          }}/>
          <button type="button" className="button button-neutral" onClick={useLink} disabled={resolving || saving}>{resolving ? "Checking…" : "Use link"}</button>
        </div>
        {result.error && <p className="form-error" role="alert">{result.error}</p>}
        {resolving && <p className="form-help" role="status">{readingMenu ? (galleryStatus || "Reading the menu image…") : "Checking the business link…"}</p>}
        {imported && !resolving && <div className="import-source-result" role="status">
          <Icon name={imported.platform === "Google Maps" ? "pin" : imported.platform === "Instagram" ? "instagram" : imported.platform === "TikTok" ? "music" : "link"}/>
          <p><strong>{mapsEvidence ? liveMaps ? "Google Maps listing read" : "Verified listing and menu loaded" : discovered ? "Business website read" : reference ? "Listing and menu matched" : profile ? "TikTok profile found" : listing ? "Business listing matched" : imported.short ? "Link saved" : "Business link recognized"}</strong>
            <span>{mapsEvidence ? `${(discovered?.menu.length || reference?.menu.length) ? `${discovered?.menu.length || reference?.menu.length} priced items` : menuPages?.length ? "Photographed menu found" : "No priced menu found"} · ${mapsEvidence.photos.length} Maps photos · ${mapsEvidence.reviews.length} Maps review excerpts` : discovered ? `${discovered.menu.length} priced items · ${discovered.photos.length} photos · ${discovered.reviews.length} review excerpts` : reference ? `${reference.menu.length} priced menu items, contact details and reported hours.` :
              profile ? `${profile.name} · @${profile.handle}` : listing ? [listing.name, listing.address].filter(Boolean).join(" · ") :
              imported.short ? "If the share link does not open, use the full listing URL or enter the business name." :
              missingFields.length ? `Still needed: ${missingFields.join(", ")}. Add them below.` : "Review your details before saving."}</span>
          </p>
          <a href={imported.url} target="_blank" rel="noreferrer" aria-label={`Open ${imported.platform} link (new tab)`}>Open</a>
        </div>}
        {listing && <div className="import-source-links" aria-label="Matched business sources">
          {listing.instagram && imported?.platform !== "Instagram" && <a href={listing.instagram} target="_blank" rel="noreferrer">Instagram</a>}
          {listing.tiktok && imported?.platform !== "TikTok" && <a href={listing.tiktok} target="_blank" rel="noreferrer">TikTok</a>}
          {discovered && <a href={discovered.source} target="_blank" rel="noreferrer">Business website</a>}
          <a href={listing.source} target="_blank" rel="noreferrer">Overture Maps data</a>
        </div>}
        {parsed.rows.length > 0 && <a className="button button-neutral" href="#draft-editor-title">View menu · {parsed.rows.length} items</a>}
        {!!menuPages?.length && <div className="form-help">
          Menu photos from the source. {menuPages.map((url, i) =>
            <a key={url} href={url} target="_blank" rel="noreferrer"> Page {i + 1} </a>)}
        </div>}
        {discoveryError && <p className="form-error" role="alert">{discoveryError}</p>}
        {imported && imported.platform !== "Website" && !reference && <div className="import-linked-website">
          <label htmlFor="business-website">Official website or menu page</label>
          <div className="import-link-field">
            <input id="business-website" inputMode="url" value={websiteInput} placeholder="https://your-restaurant.com/menu" onChange={event => setWebsiteInput(event.target.value)} maxLength={2048}/>
            <button type="button" className="button button-neutral" disabled={resolving || !websiteInput.trim()} onClick={() => void expand(imported, websiteInput.trim())}>Import website</button>
          </div>
          <p className="form-help">If Vitrine can’t find the menu from this link, add a menu page or upload a menu photo below.</p>
        </div>}
        {!source && <a className="text-button" href={sample}>Try an example link</a>}
      </div>
      <label>Business name<input name="name" autoComplete="organization" value={name} onChange={event => { reviewed.current = true; setName(event.target.value); }} minLength={2} maxLength={75} required placeholder="e.g. Dar Olive"/></label>
      <label>Location <small>Optional</small><input name="address" autoComplete="street-address" value={address} onChange={event => { addressReviewed.current = true; setAddress(event.target.value); }} maxLength={200} placeholder="Street address or neighborhood"/></label>
      <label>Business type<select name="kind" value={kind} onChange={event => setKind(event.target.value === "cafe" ? "cafe" : "restaurant")}><option value="restaurant">Restaurant</option><option value="cafe">Café</option></select></label>
      <label>Public phone <small>Optional</small><input type="tel" value={phone} autoComplete="tel" maxLength={36} onChange={event => { phoneReviewed.current = true; setPhone(event.target.value); }} /></label>
      <label>Website introduction <small>Optional</small><textarea rows={2} value={description} maxLength={600} onChange={event => { descriptionReviewed.current = true; setDescription(event.target.value); }}/></label>
      <label>Menu currency<select value={currency} onChange={event => setCurrency(event.target.value)}>{optionsCurrency.map(code => <option key={code}>{code}</option>)}</select></label>
      {resolving && !parsed.rows.length ? <p role="status">Looking for menu items…</p> : <MenuDraftEditor currency={currency} onBusinessFile={importBusinessFile} notice={structuredNotice} text={menuText} setText={value => { menuEdited.current = true; setMenuText(value); }} reference={reference?.menu} busy={menuBusy} setBusy={setMenuBusy}/>}
      <label>Cover photo <small>Optional</small><input type="file" accept="image/jpeg,image/png,image/webp" disabled={photoBusy} onChange={async event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        setPhotoBusy(true);
        setMessage("");
        try { setPhoto(await preparePhoto(file)); }
        catch (error) { setMessage((error as Error).message); }
        finally { setPhotoBusy(false); }
      }}/></label>
      {photo && <button type="button" className="text-button" onClick={() => setPhoto("")}>Remove cover photo</button>}
      {message && <p className="form-error" role="alert">{message}</p>}
      {signedIn ? <button className="button button-primary" disabled={saving || !canSave}>{saving ? "Saving draft…" : "Save website draft"}</button> :
        canSave ? <a className="button button-primary" target="_top" href={getSignInUrl(signInPath, values)} onClick={event => {
          if (!photo && !menuEdited.current && !discovered) return;
          try {
            const token = crypto.randomUUID();
            sessionStorage.setItem("vitrine:draft:" + token, JSON.stringify({ photo, menu: menuText }));
            event.currentTarget.href = getSignInUrl(signInPath, { ...values, restore: token });
          } catch {
            event.preventDefault();
            setMessage("This browser could not keep the menu and photo through sign-in. Open Vitrine in your regular browser and try again.");
          }
        }}>Sign in to save draft</a> :
          <button type="button" className="button button-primary" disabled>Sign in to save draft</button>}
    </form>
    <section className="panel import-preview" aria-label="Website preview">
      <div className="import-preview-label"><h2>Website preview</h2>{selectLayout}<button type="button" className="button button-neutral" disabled={!showPreview} onClick={() => viewWebsite(true)}>Full preview</button></div>
      {showPreview ? website : <div className="import-placeholder">
        <h3>{resolving ? "Opening your business link…" : "Your draft will appear here"}</h3>
        {!resolving && <p>Enter a business name or import it from your source.</p>}
      </div>}
    </section>
  </div>;
}
