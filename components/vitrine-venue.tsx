import Link from "next/link";
import type { OpeningHoursEntry } from "../lib/schema/venue-ingestion";
import { clock, type Venue, type VenueLanguage } from "../lib/vitrine";
import type { Design } from "../lib/vitrine-design";
import { Icon } from "./vitrine-ui";

const WEEKDAY_NAMES: Record<VenueLanguage, readonly string[]> = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  fr: ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"],
  ar: ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"],
};

const VENUE_COPY: Record<
  VenueLanguage,
  {
    book: string;
    waitlist: string;
    viewMenu: string;
    directions: string;
    sampleCover: string;
    sourceCover: string;
    footer: string;
    reviews: (count: number) => string;
    closed: string;
    socialsHeading: string;
    website: string;
    maps: string;
  }
> = {
  en: {
    book: "Book a table",
    waitlist: "Join the waitlist",
    viewMenu: "View the menu",
    directions: "Get directions",
    sampleCover: "Sample cover image",
    sourceCover: "Source website photo",
    footer: "Website by Vitrine",
    reviews: (count) => `${count.toLocaleString("en")} reviews`,
    closed: "Closed",
    socialsHeading: "Follow & links",
    website: "Website",
    maps: "Google Maps",
  },
  fr: {
    book: "Réserver",
    waitlist: "Rejoindre la liste d’attente",
    viewMenu: "Voir la carte",
    directions: "Itinéraire",
    sampleCover: "Photo d’illustration",
    sourceCover: "Photo du site source",
    footer: "Site créé avec Vitrine",
    reviews: (count) => `${count.toLocaleString("fr-TN")} avis`,
    closed: "Fermé",
    socialsHeading: "Réseaux & liens",
    website: "Site web",
    maps: "Google Maps",
  },
  ar: {
    book: "احجز طاولة",
    waitlist: "انضم لقائمة الانتظار",
    viewMenu: "تصفح القائمة",
    directions: "الحصول على الاتجاهات",
    sampleCover: "صورة توضيحية",
    sourceCover: "صورة من الموقع الأصلي",
    footer: "موقع مُنشأ بواسطة Vitrine",
    reviews: (count) => `${count.toLocaleString("fr-TN")} تقييم`,
    closed: "مغلق",
    socialsHeading: "روابط التواصل",
    website: "الموقع الإلكتروني",
    maps: "خرائط قوقل",
  },
};

export function resolveVenueLanguage(
  language?: VenueLanguage,
  french = false,
): VenueLanguage {
  if (language === "ar" || language === "fr" || language === "en") {
    return language;
  }
  return french ? "fr" : "en";
}

export function safeHttpUrl(raw?: string | null): string {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
    return "";
  } catch {
    return "";
  }
}

export function parseOpeningHours(raw?: string | null): OpeningHoursEntry[] {
  if (!raw || typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is OpeningHoursEntry =>
        Boolean(entry) &&
        typeof entry === "object" &&
        typeof (entry as OpeningHoursEntry).day === "number" &&
        Number.isInteger((entry as OpeningHoursEntry).day) &&
        (entry as OpeningHoursEntry).day >= 0 &&
        (entry as OpeningHoursEntry).day <= 6 &&
        ((entry as OpeningHoursEntry).closed === true ||
          (typeof (entry as OpeningHoursEntry).open === "string" &&
            (entry as OpeningHoursEntry).open.length > 0 &&
            typeof (entry as OpeningHoursEntry).close === "string" &&
            (entry as OpeningHoursEntry).close.length > 0)),
    );
  } catch {
    return [];
  }
}

export function formatLocalizedDays(
  daysCsv: string,
  language: VenueLanguage,
): string {
  const names = WEEKDAY_NAMES[language];
  return daysCsv
    .split(",")
    .filter(Boolean)
    .map((day) => names[Number(day)])
    .filter(Boolean)
    .join(", ");
}

export function VenueLogo({
  venue,
  design,
}: {
  venue: Pick<Venue, "name">;
  design: Design;
}) {
  return (
    <span className="venue-wordmark">
      {design.logo ? <img src={design.logo} alt={venue.name} /> : venue.name}
    </span>
  );
}

type VenueAction = { href: string; label: string };

export function VenueSiteHeader({
  name,
  design,
  links,
  action,
}: {
  name: string;
  design: Design;
  links: VenueAction[];
  action?: VenueAction;
}) {
  return (
    <header className="venue-site-header">
      <div className="hosted-wrap venue-site-nav">
        <a className="venue-site-brand" href="#top">
          <VenueLogo venue={{ name }} design={design} />
        </a>
        {links.length > 0 && (
          <nav aria-label="Navigation">
            {links.map((link) => (
              <a key={link.href} href={link.href}>
                {link.label}
              </a>
            ))}
          </nav>
        )}
        {action && (
          <a className="button venue-primary" href={action.href}>
            {action.label}
          </a>
        )}
      </div>
    </header>
  );
}

export function VenueHero({
  venue,
  design,
  hasMenu,
  canBook,
  canWait,
  preview = false,
  exampleCover = false,
  sourceCover,
  french = false,
  language,
  directions,
}: {
  venue: Pick<Venue, "name" | "address" | "description" | "photo"> &
    Partial<Pick<Venue, "governorate" | "city" | "rating" | "review_count">>;
  design: Design;
  hasMenu: boolean;
  canBook: boolean;
  canWait?: boolean;
  preview?: boolean;
  exampleCover?: boolean;
  sourceCover?: string;
  french?: boolean;
  language?: VenueLanguage;
  directions?: string;
}) {
  const lang = resolveVenueLanguage(language, french);
  const copy = VENUE_COPY[lang];
  const primary = canBook
    ? { href: "#reservations", label: design.cta || copy.book }
    : canWait
      ? { href: "#waitlist", label: copy.waitlist }
      : hasMenu
        ? { href: "#menu", label: copy.viewMenu }
        : directions
          ? { href: directions, label: copy.directions }
          : null;
  const secondary =
    (canBook || canWait) && hasMenu
      ? { href: "#menu", label: copy.viewMenu }
      : primary?.href === "#menu" && directions
        ? { href: directions, label: copy.directions }
        : null;
  const photo = venue.photo;
  const regionLabel = [venue.city, venue.governorate].filter(Boolean).join(", ");
  const locationText = venue.address
    ? regionLabel &&
      !venue.address.toLowerCase().includes((venue.governorate ?? "").toLowerCase())
      ? `${venue.address} · ${regionLabel}`
      : venue.address
    : regionLabel;
  const hasRating = typeof venue.rating === "number" && venue.rating > 0;

  return (
    <section
      className={`venue-hero venue-hero-editorial${photo ? " venue-hero-image" : ""}`}
    >
      {photo && (
        <figure className="venue-hero-visual">
          <img
            className="venue-cover"
            src={photo}
            alt=""
            fetchPriority={preview ? "auto" : "high"}
            referrerPolicy={sourceCover ? "no-referrer" : undefined}
          />
          {sourceCover && (
            <figcaption>
              <a href={sourceCover} target="_blank" rel="noreferrer">
                {copy.sourceCover}
              </a>
            </figcaption>
          )}
          {exampleCover && <figcaption>{copy.sampleCover}</figcaption>}
        </figure>
      )}
      <div className="hosted-wrap venue-hero-copy">
        {locationText && <p className="venue-location">{locationText}</p>}
        <h1>{design.headline || venue.name}</h1>
        {hasRating && (
          <p className="venue-rating">
            <strong>★ {venue.rating!.toFixed(1)}</strong>
            <span>
              / 5
              {typeof venue.review_count === "number" && venue.review_count > 0
                ? ` · ${copy.reviews(venue.review_count)}`
                : ""}
            </span>
          </p>
        )}
        {venue.description && (
          <p className="venue-hero-description">{venue.description}</p>
        )}
        {primary && (
          <div className="venue-hero-actions">
            {[primary, secondary].map(
              (action, index) =>
                action &&
                (preview ? (
                  <span
                    key={action.href}
                    className={`button ${index ? "venue-outline" : "venue-primary"}`}
                  >
                    {action.label}
                  </span>
                ) : (
                  <a
                    key={action.href}
                    className={`button ${index ? "venue-outline" : "venue-primary"}`}
                    href={action.href}
                  >
                    {action.label}
                  </a>
                )),
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export function VenueFooter({
  name,
  french = false,
  language,
}: {
  name: string;
  french?: boolean;
  language?: VenueLanguage;
}) {
  const lang = resolveVenueLanguage(language, french);
  return (
    <footer className="venue-footer hosted-wrap">
      <span>{name}</span>
      <Link href="/">{VENUE_COPY[lang].footer}</Link>
    </footer>
  );
}

export function VenueContact({
  address,
  phone,
  city,
  governorate,
  websiteUrl,
  instagramUrl,
  tiktokUrl,
  facebookUrl,
  mapsUrl,
  language,
}: {
  address: string;
  phone: string;
  city?: string | null;
  governorate?: string | null;
  websiteUrl?: string | null;
  instagramUrl?: string | null;
  tiktokUrl?: string | null;
  facebookUrl?: string | null;
  mapsUrl?: string | null;
  language?: VenueLanguage;
}) {
  const lang = resolveVenueLanguage(language, false);
  const copy = VENUE_COPY[lang];
  const region = [city, governorate].filter(Boolean).join(", ");
  const displayAddress = address || region;

  const socials = [
    {
      label: "Instagram",
      icon: "instagram" as const,
      href: safeHttpUrl(instagramUrl),
    },
    {
      label: "TikTok",
      icon: "music" as const,
      href: safeHttpUrl(tiktokUrl),
    },
    {
      label: "Facebook",
      icon: "globe" as const,
      href: safeHttpUrl(facebookUrl),
    },
    {
      label: copy.website,
      icon: "link" as const,
      href: safeHttpUrl(websiteUrl),
    },
    {
      label: copy.maps,
      icon: "pin" as const,
      href: safeHttpUrl(mapsUrl),
    },
  ].filter((item) => Boolean(item.href));

  return (
    <>
      {displayAddress && (
        <p>
          <Icon name="pin" /> {displayAddress}
          {address &&
          region &&
          !address.toLowerCase().includes((governorate ?? "").toLowerCase())
            ? ` (${region})`
            : ""}
        </p>
      )}
      {phone && (
        <p>
          <Icon name="phone" />{" "}
          <a href={`tel:${phone.replace(/[^+\d]/g, "")}`}>{phone}</a>
        </p>
      )}
      {socials.length > 0 && (
        <div
          className="import-source-links"
          aria-label={copy.socialsHeading}
          style={{ marginTop: "12px", marginBottom: "12px" }}
        >
          {socials.map((item) => (
            <a
              key={`${item.label}-${item.href}`}
              href={item.href}
              target="_blank"
              rel="noreferrer"
            >
              <Icon name={item.icon} /> {item.label}
            </a>
          ))}
        </div>
      )}
    </>
  );
}

export function VenueHours({
  hours,
  days,
  open,
  close,
  language = "en",
}: {
  hours?: OpeningHoursEntry[];
  days?: string;
  open?: number;
  close?: number;
  language?: VenueLanguage;
}) {
  const names = WEEKDAY_NAMES[language];
  const copy = VENUE_COPY[language];

  if (hours && hours.length > 0) {
    return (
      <dl className="venue-hours">
        {hours.map((entry, idx) => (
          <div key={`${entry.day}-${idx}`}>
            <dt>{names[entry.day] ?? String(entry.day)}</dt>
            <dd>
              {entry.closed ? copy.closed : `${entry.open}–${entry.close}`}
            </dd>
          </div>
        ))}
      </dl>
    );
  }

  const localizedDays = days ? formatLocalizedDays(days, language) : "";
  if (!localizedDays) return null;

  return (
    <p>
      <Icon name="clock" /> {localizedDays}
      {typeof open === "number" && typeof close === "number"
        ? ` · ${clock(open)}–${clock(close)}`
        : ""}
    </p>
  );
}
