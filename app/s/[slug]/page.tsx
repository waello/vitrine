import { notFound } from "next/navigation";
import { getVitrineUser } from "../../vitrine-auth";
import { Icon, Brand } from "../../../components/vitrine-ui";
import { BookingForm } from "../../../components/vitrine-forms";
import { GuestMenu, WaitlistForm } from "../../../components/vitrine-guest";
import { VenueContact, VenueFooter, VenueHero, VenueSiteHeader } from "../../../components/vitrine-venue";
import { clock, dayNames, localNow } from "../../../lib/vitrine";
import { reviewedMenuReference } from "../../../lib/vitrine-menu-references";
import { googleMapsListing } from "../../../lib/vitrine-source";
import { getMenu, getVenue } from "../../../lib/vitrine-db";
import { demoDesign, layouts, readDesign, venueClass, venueColors } from "../../../lib/vitrine-design";
import { guestWaitlistOpen } from "../../../lib/vitrine-service";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ look?: string }> };

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const venue = await getVenue(slug);
  if (!venue) return { title: "Business website", robots: { index: false, follow: false } };
  return { title: venue.name, description: venue.description, robots: { index: venue.id !== "demo", follow: true } };
}

export default async function HostedSite({ params, searchParams }: Props) {
  const [{ slug }, query, user] = await Promise.all([params, searchParams, getVitrineUser()]);
  const venue = await getVenue(slug, user?.userId);
  if (!venue) notFound();
  const demo = venue.id === "demo";
  const look = layouts.find(layout => layout.id === query.look)?.id ?? "courtyard";
  const preset = demo ? demoDesign(look) : null;
  const design = preset?.design ?? readDesign(venue.design);
  const items = design.showMenu ? await getMenu(venue) : [];
  const days = venue.days.split(",").filter(Boolean).map(day => dayNames[Number(day)]).join(", ");
  const canBook = Boolean(venue.booking && venue.published);
  const canWait = await guestWaitlistOpen(venue);
  const listing = googleMapsListing(venue.source);
  const directions = listing || (venue.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${venue.name}, ${venue.address}`)}` : "");
  const french = Boolean(reviewedMenuReference(venue.source));
  const mapLabel = french ? "Itinéraire" : listing ? "View on Google Maps" : "Get directions";
  const cta = design.cta || (french ? "Réserver" : "Book a table");
  const links = [
    ...(items.length ? [{ href: "#menu", label: french ? "La carte" : "Menu" }] : []),
    ...(design.showVisit ? [{ href: "#visit", label: french ? "Infos pratiques" : "Visit" }] : []),
    ...(canWait ? [{ href: "#waitlist", label: french ? "Liste d’attente" : "Waitlist" }] : []),
  ];
  const action = canBook ? { href: "#reservations", label: cta }
    : canWait ? { href: "#waitlist", label: french ? "Liste d’attente" : "Join the waitlist" }
    : directions ? { href: directions, label: mapLabel } : undefined;
  return <div lang={french ? "fr" : undefined} className={`venue-page-design ${venueClass(venue, design)}${canBook || canWait ? " has-booking" : ""}`} style={venueColors(design)}>
    {(demo || !venue.published) && <div className="hosted-preview"><Brand small/>
      {demo ? <nav className="demo-design-switch" aria-label="Example website looks">{layouts.map(layout => <a key={layout.id} aria-current={look === layout.id ? "page" : undefined} href={`?look=${layout.id}`}>{layout.name}</a>)}</nav> : <span>PRIVATE DRAFT</span>}
      <a href={demo ? "/demo" : `/dashboard?site=${venue.slug}&tab=website`}>{demo ? "Owner dashboard" : "Back to dashboard"}</a>
    </div>}
    <VenueSiteHeader name={venue.name} design={design} links={links} action={action}/>
    <main id="top">
      <VenueHero venue={{ ...venue, photo: preset?.photo ?? venue.photo }} design={design} hasMenu={!!items.length} canBook={canBook} canWait={canWait} directions={directions && design.showVisit ? "#visit" : directions} french={french}/>
      {!!items.length && <section id="menu" className="hosted-wrap venue-menu">
        <div className="venue-menu-title"><h2>{french ? "La carte" : "The menu"}</h2><span>{items.length} {french ? "articles" : "items"}</span></div>
        <GuestMenu items={items} currency={venue.currency} french={french}/>
      </section>}
      {canBook && <section id="reservations" className="venue-reservation"><div className="hosted-wrap"><div><p className="venue-overline">RESERVATIONS</p><h2>{cta}.</h2><p>Pick a date and see which tables are available for your party.</p>{days && <p><Icon name="clock"/> {days} · {clock(venue.open)}–{clock(venue.close)}</p>}{canWait && <p><a className="venue-inline-link" href="#waitlist">No suitable time today? Join the waitlist</a></p>}</div><div className="guest-booking"><BookingForm slug={venue.slug} today={localNow(venue.timezone).date} demo={demo}/></div></div></section>}
      {canWait && <section id="waitlist" className="venue-reservation venue-waitlist"><div className="hosted-wrap"><div><p className="venue-overline">TODAY’S WALK-INS</p><h2>Join the waitlist.</h2><p>Leave your number so the restaurant can call when a table opens.</p></div><div className="guest-booking"><WaitlistForm slug={venue.slug} demo={demo}/></div></div></section>}
      {design.showVisit && <section id="visit" className="hosted-wrap venue-visit venue-visit-panel">
        <div><h2>{french ? "Infos pratiques" : "Plan your visit"}</h2><VenueContact address={venue.address} phone={venue.phone}/>
          {directions && <a href={directions} className="button venue-outline">{mapLabel}</a>}
        </div>
        {days && <div><h3>{french ? "Horaires" : "Opening hours"}</h3><p><Icon name="clock"/> {days} · {clock(venue.open)}–{clock(venue.close)}</p></div>}
      </section>}
    </main>
    <VenueFooter name={venue.name} french={french}/>
    {(canBook || canWait) && <div className="venue-mobile-cta"><a className="button venue-primary" href={canBook ? "#reservations" : "#waitlist"}>{action?.label}</a></div>}
  </div>;
}
