"use client";

import { draftVenueDesign, venueClass, venueColors, type Layout } from "../lib/vitrine-design";
import type { MenuDraftRow } from "../lib/vitrine-menu-import";
import type { MenuReference } from "../lib/vitrine-menu-references";
import type { WebsiteImport } from "../lib/vitrine-website-data";
import type { SourcePreview } from "../lib/vitrine-source";
import type { MapsEvidence } from "../lib/vitrine-maps-data";
import { GuestMenu } from "./vitrine-guest";
import { VenueContact, VenueFooter, VenueHero, VenueSiteHeader } from "./vitrine-venue";

export function DraftWebsitePreview({ name, address, phone, photo, menu, reference, source, sourcedMenu, layout, compact, description, currency, discovered, mapsEvidence }: {
  name: string; address: string; phone: string; photo: string; description: string; menu: MenuDraftRow[];
  currency: string; discovered: WebsiteImport | null; mapsEvidence: MapsEvidence | null;
  reference: MenuReference | null; source: SourcePreview | null; sourcedMenu: boolean; layout: Layout; compact?: boolean;
}) {
  const french = Boolean(reference);
  const design = draftVenueDesign(layout, french);
  const webCover = !photo && reference?.maps && reference.photo ? { url: reference.photo, source: reference.listingUrl } : !photo ? discovered?.photos[0] ?? (mapsEvidence?.photos[0] ? { url: mapsEvidence.photos[0], source: mapsEvidence.source } : undefined) : undefined;
  const sample = !webCover && !photo && Boolean(reference?.photo);
  const maps = source?.platform === "Google Maps" ? source.url : "";
  const hasVisit = Boolean(address || phone || reference || maps);
  const title = reference?.name === name ? reference.headline || name : name;
  const venue = { name: title, address, description, photo: photo || webCover?.url || reference?.photo || "" };
  const items = menu.map((item, index) => ({ ...item, id: String(index), available: 1, tags: "", photo: "", featured: 0 }));
  const visitLabel = french ? "Infos pratiques" : "Visit";
  const menuLabel = french ? "La carte" : "Menu";
  const photoPages = discovered?.menuPages ?? [];
  const hasMenu = Boolean(items.length || photoPages.length);
  const links = [
    ...(hasMenu ? [{ href: "#menu", label: menuLabel }] : []),
    ...(hasVisit ? [{ href: "#visit", label: visitLabel }] : []),
  ];
  return <article lang={french ? "fr" : "en"} className={`draft-site venue-page-design ${venueClass({ theme: french ? "clay" : "olive" }, design)}${compact ? " draft-site-compact" : ""}`} style={venueColors(design)}>
    <VenueSiteHeader name={title} design={design} links={links}/>
    <div id="top">
      <VenueHero venue={venue} design={design} hasMenu={hasMenu} canBook={false} directions={maps ? "#visit" : undefined} exampleCover={sample} sourceCover={webCover?.source} french={french}/>
      {hasMenu && <section id="menu" className="hosted-wrap venue-menu">
        <div className="venue-menu-title"><h2>{menuLabel}</h2>{items.length > 0 && <span>{items.length} {french ? "articles" : "items"}</span>}</div>
        {reference && sourcedMenu && <p className="menu-source-note">Prix relevés sur la carte photographiée. À confirmer auprès du restaurant. <a href={reference.menuUrl} target="_blank" rel="noreferrer">Voir la carte d’origine</a></p>}
        {discovered?.menuUrl && !sourcedMenu && <p className="menu-source-note"><a href={discovered.menuUrl} target="_blank" rel="noreferrer">{french ? "Voir la carte source" : "View source menu"}</a></p>}
        {items.length ? <GuestMenu items={items} currency={currency} french={french}/> : photoPages.map((url, i) =>
          <a key={url} href={url} target="_blank" rel="noreferrer"><img alt={`Menu page ${i + 1} for ${name}`} src={url} referrerPolicy="no-referrer" style={{display:"block", maxWidth:"100%", height:"auto"}}/></a>)}
      </section>}
      {hasVisit && <section id="visit" className="hosted-wrap venue-visit venue-visit-panel">
        <div><h2>{visitLabel}</h2>
          <VenueContact address={address} phone={phone}/>
          {maps && <a className="button venue-outline" href={maps} target="_blank" rel="noreferrer">{french ? "Ouvrir dans Google Maps" : "View on Google Maps"}</a>}
        </div>
        {reference && <div>
          <h3>Horaires indiqués</h3>
          <dl className="venue-hours">{reference.hours.map(({ label, time }) => <div key={label}><dt>{label}</dt><dd>{time}</dd></div>)}</dl>
          <a className="venue-inline-link" href={reference.listingUrl} target="_blank" rel="noreferrer">Vérifier les horaires</a>
        </div>}
      </section>}
      {discovered && (discovered.photos.length > 0 || discovered.reviews.length > 0 || discovered.reviewUrl) && <div className="hosted-wrap draft-website-evidence">
        {discovered.photos.length > 0 && <section aria-label="Website photos">
          <h2>Photos from the source website</h2>
          <div className="draft-website-photos">{discovered.photos.map(item => <a key={item.url} href={item.source} rel="noreferrer" target="_blank">
            <img src={item.url} alt={item.alt || "Restaurant photo from the source website"} loading="lazy" referrerPolicy="no-referrer"/>
          </a>)}</div>
        </section>}
        {(discovered.reviews.length > 0 || discovered.reviewUrl) && <section aria-label="Website reviews">
          <h2>Reviews on the source website</h2>
          {discovered.reviews.map(item => <blockquote key={item.excerpt}>{item.excerpt}</blockquote>)}
          {discovered.reviewUrl && <a className="venue-inline-link" href={discovered.reviewUrl} target="_blank" rel="noreferrer">Read the reviews at the source</a>}
        </section>}
      </div>}
      {mapsEvidence && <section aria-label="Google Maps listing" className="hosted-wrap draft-website-evidence">
        <div>
          <h2>On Google Maps</h2>
          {mapsEvidence.rating && <p className="venue-rating"><strong>{mapsEvidence.rating}</strong><span>/ 5{mapsEvidence.reviewCount ? ` · ${mapsEvidence.reviewCount.toLocaleString("en")} reviews` : ""}</span></p>}
          <a className="venue-inline-link" href={mapsEvidence.source} target="_blank" rel="noreferrer">View photos and reviews on Google Maps</a>
        </div>
        {mapsEvidence.photos.length > 0 && <div className="draft-website-photos">{mapsEvidence.photos.map(url => <a key={url} href={mapsEvidence.source} rel="noreferrer" target="_blank">
          <img src={url} alt="Restaurant photo on Google Maps" loading="lazy" referrerPolicy="no-referrer"/>
        </a>)}</div>}
        {mapsEvidence.reviews.length > 0 && <div>{mapsEvidence.reviews.map(excerpt => <blockquote key={excerpt}>{excerpt}</blockquote>)}</div>}
      </section>}
      {reference && !mapsEvidence && <section id="reviews" className="hosted-wrap venue-visit venue-review-panel">
        <div><h2>Avis et photos</h2></div>
        <div><p className="venue-rating"><strong>{reference.rating.replace(".", ",")}</strong><span>/ 5 · {reference.ratings} notes Google</span></p><p className="venue-rating-source">Relevé via Restaurant Guru le {reference.observed}.</p><a className="venue-inline-link" href={reference.listingUrl} target="_blank" rel="noreferrer">Consulter les avis et photos</a></div>
      </section>}
    </div>
    <VenueFooter name={title} french={french}/>
  </article>;
}
