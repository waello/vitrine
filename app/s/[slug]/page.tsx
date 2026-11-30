import { notFound } from "next/navigation";
import { BookingForm } from "../../../components/vitrine-forms";
import { GuestMenu, WaitlistForm } from "../../../components/vitrine-guest";
import { Brand, Icon } from "../../../components/vitrine-ui";
import {
  formatLocalizedDays,
  parseOpeningHours,
  VenueContact,
  VenueFooter,
  VenueHero,
  VenueHours,
  VenueSiteHeader,
} from "../../../components/vitrine-venue";
import { detectLanguage } from "../../../lib/tunisia/normalize";
import { clock, localNow, type VenueLanguage } from "../../../lib/vitrine";
import { getMenu, getVenue } from "../../../lib/vitrine-db";
import {
  demoDesign,
  layouts,
  readDesign,
  venueClass,
  venueColors,
} from "../../../lib/vitrine-design";
import { guestWaitlistOpen } from "../../../lib/vitrine-service";
import { googleMapsListing } from "../../../lib/vitrine-source";
import { getVitrineUser } from "../../vitrine-auth";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ look?: string }>;
};

const STOREFRONT_COPY: Record<
  VenueLanguage,
  {
    navMenu: string;
    navVisit: string;
    navWaitlist: string;
    ctaBook: string;
    ctaWaitlist: string;
    ctaMaps: string;
    ctaDirections: string;
    menuHeading: string;
    itemCount: (n: number) => string;
    reservationsOverline: string;
    reservationsCopy: string;
    noSuitableTime: string;
    waitlistOverline: string;
    waitlistHeading: string;
    waitlistCopy: string;
    visitHeading: string;
    hoursHeading: string;
  }
> = {
  en: {
    navMenu: "Menu",
    navVisit: "Visit",
    navWaitlist: "Waitlist",
    ctaBook: "Book a table",
    ctaWaitlist: "Join the waitlist",
    ctaMaps: "View on Google Maps",
    ctaDirections: "Get directions",
    menuHeading: "The menu",
    itemCount: (n) => `${n} ${n === 1 ? "item" : "items"}`,
    reservationsOverline: "RESERVATIONS",
    reservationsCopy:
      "Pick a date and see which tables are available for your party.",
    noSuitableTime: "No suitable time today? Join the waitlist",
    waitlistOverline: "TODAY’S WALK-INS",
    waitlistHeading: "Join the waitlist.",
    waitlistCopy:
      "Leave your number so the restaurant can call when a table opens.",
    visitHeading: "Plan your visit",
    hoursHeading: "Opening hours",
  },
  fr: {
    navMenu: "La carte",
    navVisit: "Infos pratiques",
    navWaitlist: "Liste d’attente",
    ctaBook: "Réserver",
    ctaWaitlist: "Rejoindre la liste d’attente",
    ctaMaps: "Voir sur Google Maps",
    ctaDirections: "Itinéraire",
    menuHeading: "La carte",
    itemCount: (n) => `${n} ${n === 1 ? "article" : "articles"}`,
    reservationsOverline: "RÉSERVATIONS",
    reservationsCopy:
      "Choisissez une date pour voir les tables disponibles.",
    noSuitableTime:
      "Aucun créneau disponible aujourd’hui ? Rejoindre la liste d’attente",
    waitlistOverline: "SANS RÉSERVATION",
    waitlistHeading: "Liste d’attente.",
    waitlistCopy:
      "Laissez votre numéro pour être appelé dès qu’une table se libère.",
    visitHeading: "Infos pratiques",
    hoursHeading: "Horaires",
  },
  ar: {
    navMenu: "القائمة",
    navVisit: "معلومات الزيارة",
    navWaitlist: "قائمة الانتظار",
    ctaBook: "احجز طاولة",
    ctaWaitlist: "انضم لقائمة الانتظار",
    ctaMaps: "عرض على خرائط قوقل",
    ctaDirections: "الحصول على الاتجاهات",
    menuHeading: "قائمة الطعام",
    itemCount: (n) => (n === 1 ? "صنف واحد" : `${n} أصناف`),
    reservationsOverline: "الحجوزات",
    reservationsCopy: "اختر التاريخ لمعرفة الطاولات المتاحة.",
    noSuitableTime: "لا يوجد وقت مناسب اليوم؟ انضم لقائمة الانتظار",
    waitlistOverline: "الزوار بدون حجز",
    waitlistHeading: "انضم لقائمة الانتظار.",
    waitlistCopy: "اترك رقمك ليتصل بك المطعم عند توفر طاولة.",
    visitHeading: "معلومات الزيارة",
    hoursHeading: "أوقات العمل",
  },
};

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const venue = await getVenue(slug);
  if (!venue) {
    return { title: "Business website", robots: { index: false, follow: false } };
  }
  const fallbackDescription = [venue.city, venue.governorate]
    .filter(Boolean)
    .join(", ");
  return {
    title: venue.name,
    description: venue.description || fallbackDescription,
    robots: { index: venue.id !== "demo", follow: true },
  };
}

export default async function HostedSite({ params, searchParams }: Props) {
  const [{ slug }, query, user] = await Promise.all([
    params,
    searchParams,
    getVitrineUser(),
  ]);
  const venue = await getVenue(slug, user?.userId);
  if (!venue) notFound();

  const demo = venue.id === "demo";
  const look = layouts.find((layout) => layout.id === query.look)?.id ?? "courtyard";
  const preset = demo ? demoDesign(look) : null;
  const design = preset?.design ?? readDesign(venue.design);
  const items = design.showMenu ? await getMenu(venue) : [];

  const lang: VenueLanguage =
    venue.language === "ar" || venue.language === "fr" || venue.language === "en"
      ? venue.language
      : detectLanguage(
          [venue.name, venue.description, venue.address].filter(Boolean).join(" "),
        );
  const dir = lang === "ar" ? "rtl" : "ltr";
  const copy = STOREFRONT_COPY[lang];

  const structuredHours = parseOpeningHours(venue.hours_json);
  const days = formatLocalizedDays(venue.days, lang);
  const canBook = Boolean(venue.booking && venue.published);
  const canWait = await guestWaitlistOpen(venue);
  const listing = googleMapsListing(venue.source);
  const directions =
    listing ||
    (typeof venue.latitude === "number" && typeof venue.longitude === "number"
      ? `https://www.google.com/maps/search/?api=1&query=${venue.latitude},${venue.longitude}`
      : venue.address
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${venue.name}, ${venue.address}`)}`
        : "");

  const mapLabel = listing ? copy.ctaMaps : copy.ctaDirections;
  const cta = design.cta || copy.ctaBook;
  const links = [
    ...(items.length ? [{ href: "#menu", label: copy.navMenu }] : []),
    ...(design.showVisit ? [{ href: "#visit", label: copy.navVisit }] : []),
    ...(canWait ? [{ href: "#waitlist", label: copy.navWaitlist }] : []),
  ];
  const action = canBook
    ? { href: "#reservations", label: cta }
    : canWait
      ? { href: "#waitlist", label: copy.ctaWaitlist }
      : directions
        ? { href: directions, label: mapLabel }
        : undefined;

  const hasHours = structuredHours.length > 0 || Boolean(days);

  return (
    <div
      lang={lang}
      dir={dir}
      className={`venue-page-design ${venueClass(venue, design)}${canBook || canWait ? " has-booking" : ""}`}
      style={venueColors(design)}
    >
      {(demo || !venue.published) && (
        <div className="hosted-preview">
          <Brand small />
          {demo ? (
            <nav
              className="demo-design-switch"
              aria-label="Example website looks"
            >
              {layouts.map((layout) => (
                <a
                  key={layout.id}
                  aria-current={look === layout.id ? "page" : undefined}
                  href={`?look=${layout.id}`}
                >
                  {layout.name}
                </a>
              ))}
            </nav>
          ) : (
            <span>PRIVATE DRAFT</span>
          )}
          <a
            href={
              demo
                ? "/demo"
                : `/dashboard?site=${venue.slug}&tab=website`
            }
          >
            {demo ? "Owner dashboard" : "Back to dashboard"}
          </a>
        </div>
      )}
      <VenueSiteHeader
        name={venue.name}
        design={design}
        links={links}
        action={action}
      />
      <main id="top">
        <VenueHero
          venue={{ ...venue, photo: preset?.photo ?? venue.photo }}
          design={design}
          hasMenu={!!items.length}
          canBook={canBook}
          canWait={canWait}
          directions={directions && design.showVisit ? "#visit" : directions}
          language={lang}
        />
        {!!items.length && (
          <section id="menu" className="hosted-wrap venue-menu">
            <div className="venue-menu-title">
              <h2>{copy.menuHeading}</h2>
              <span>{copy.itemCount(items.length)}</span>
            </div>
            <GuestMenu items={items} currency={venue.currency} language={lang} />
          </section>
        )}
        {canBook && (
          <section id="reservations" className="venue-reservation">
            <div className="hosted-wrap">
              <div>
                <p className="venue-overline">{copy.reservationsOverline}</p>
                <h2>{cta}.</h2>
                <p>{copy.reservationsCopy}</p>
                {days && (
                  <p>
                    <Icon name="clock" /> {days} · {clock(venue.open)}–
                    {clock(venue.close)}
                  </p>
                )}
                {canWait && (
                  <p>
                    <a className="venue-inline-link" href="#waitlist">
                      {copy.noSuitableTime}
                    </a>
                  </p>
                )}
              </div>
              <div className="guest-booking">
                <BookingForm
                  slug={venue.slug}
                  today={localNow(venue.timezone).date}
                  demo={demo}
                />
              </div>
            </div>
          </section>
        )}
        {canWait && (
          <section
            id="waitlist"
            className="venue-reservation venue-waitlist"
          >
            <div className="hosted-wrap">
              <div>
                <p className="venue-overline">{copy.waitlistOverline}</p>
                <h2>{copy.waitlistHeading}</h2>
                <p>{copy.waitlistCopy}</p>
              </div>
              <div className="guest-booking">
                <WaitlistForm
                  slug={venue.slug}
                  demo={demo}
                  language={lang}
                />
              </div>
            </div>
          </section>
        )}
        {design.showVisit && (
          <section
            id="visit"
            className="hosted-wrap venue-visit venue-visit-panel"
          >
            <div>
              <h2>{copy.visitHeading}</h2>
              <VenueContact
                address={venue.address}
                phone={venue.phone}
                city={venue.city}
                governorate={venue.governorate}
                websiteUrl={venue.website_url}
                instagramUrl={venue.instagram_url}
                tiktokUrl={venue.tiktok_url}
                facebookUrl={venue.facebook_url}
                mapsUrl={listing || undefined}
                language={lang}
              />
              {directions && (
                <a
                  href={directions}
                  className="button venue-outline"
                  target="_blank"
                  rel="noreferrer"
                >
                  {mapLabel}
                </a>
              )}
            </div>
            {hasHours && (
              <div>
                <h3>{copy.hoursHeading}</h3>
                <VenueHours
                  hours={structuredHours}
                  days={venue.days}
                  open={venue.open}
                  close={venue.close}
                  language={lang}
                />
              </div>
            )}
          </section>
        )}
      </main>
      <VenueFooter name={venue.name} language={lang} />
      {(canBook || canWait) && (
        <div className="venue-mobile-cta">
          <a
            className="button venue-primary"
            href={canBook ? "#reservations" : "#waitlist"}
          >
            {action?.label}
          </a>
        </div>
      )}
    </div>
  );
}
