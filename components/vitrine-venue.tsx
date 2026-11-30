import { Icon } from "./vitrine-ui";
import type { Design } from "../lib/vitrine-design";
import type { Venue } from "../lib/vitrine";

export function VenueLogo({ venue, design }: { venue: Pick<Venue, "name">; design: Design }) {
  return <span className="venue-wordmark">{design.logo ? <img src={design.logo} alt={venue.name}/> : venue.name}</span>;
}

type VenueAction = { href: string; label: string };

export function VenueSiteHeader({ name, design, links, action }: { name: string; design: Design; links: VenueAction[]; action?: VenueAction }) {
  return <header className="venue-site-header">
    <div className="hosted-wrap venue-site-nav">
      <a className="venue-site-brand" href="#top"><VenueLogo venue={{ name }} design={design}/></a>
      {links.length > 0 && <nav aria-label="Navigation">{links.map(link => <a key={link.href} href={link.href}>{link.label}</a>)}</nav>}
      {action && <a className="button venue-primary" href={action.href}>{action.label}</a>}
    </div>
  </header>;
}

export function VenueHero({ venue, design, hasMenu, canBook, canWait, preview = false, exampleCover = false, sourceCover, french = false, directions }: {
  venue: Pick<Venue, "name" | "address" | "description" | "photo">;
  design: Design; hasMenu: boolean; canBook: boolean; canWait?: boolean; preview?: boolean; exampleCover?: boolean; sourceCover?: string; french?: boolean; directions?: string;
}) {
  const primary = canBook ? { href: "#reservations", label: design.cta || (french ? "Réserver" : "Book a table") }
    : canWait ? { href: "#waitlist", label: french ? "Liste d’attente" : "Join the waitlist" }
    : hasMenu ? { href: "#menu", label: french ? "Voir la carte" : "View the menu" }
    : directions ? { href: directions, label: french ? "Itinéraire" : "Get directions" } : null;
  const secondary = (canBook || canWait) && hasMenu ? { href: "#menu", label: french ? "Voir la carte" : "View the menu" }
    : primary?.href === "#menu" && directions ? { href: directions, label: french ? "Itinéraire" : "Get directions" } : null;
  const photo = venue.photo;
  return <section className={`venue-hero venue-hero-editorial${photo ? " venue-hero-image" : ""}`}>
    {photo && <figure className="venue-hero-visual">
      <img className="venue-cover" src={photo} alt="" fetchPriority={preview ? "auto" : "high"} referrerPolicy={sourceCover ? "no-referrer" : undefined}/>
      {sourceCover && <figcaption><a href={sourceCover} target="_blank" rel="noreferrer">Source website photo</a></figcaption>}
      {exampleCover && <figcaption>{french ? "Photo d’illustration" : "Sample cover image"}</figcaption>}
    </figure>}
    <div className="hosted-wrap venue-hero-copy">
      {venue.address && <p className="venue-location">{venue.address}</p>}
      <h1>{design.headline || venue.name}</h1>
      {venue.description && <p className="venue-hero-description">{venue.description}</p>}
      {primary && <div className="venue-hero-actions">
        {[primary, secondary].map((action, index) => action && (preview
          ? <span key={action.href} className={`button ${index ? "venue-outline" : "venue-primary"}`}>{action.label}</span>
          : <a key={action.href} className={`button ${index ? "venue-outline" : "venue-primary"}`} href={action.href}>{action.label}</a>))}
      </div>}
    </div>
  </section>;
}

export function VenueFooter({ name, french = false }: { name: string; french?: boolean }) {
  return <footer className="venue-footer hosted-wrap"><span>{name}</span><a href="/">{french ? "Site créé avec Vitrine" : "Website by Vitrine"}</a></footer>;
}

export function VenueContact({ address, phone }: { address: string; phone: string }) {
  return <>
    {address && <p><Icon name="pin"/> {address}</p>}
    {phone && <p><Icon name="phone"/> <a href={`tel:${phone.replace(/[^+\d]/g, "")}`}>{phone}</a></p>}
  </>;
}
