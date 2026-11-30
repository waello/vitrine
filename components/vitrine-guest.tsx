"use client";

import { useState, type FormEvent } from "react";
import type { MenuVariant } from "../lib/schema/venue-ingestion";
import { normalizeMultilingualText } from "../lib/tunisia/normalize";
import {
  dietaryTags,
  matchesMenuItem,
  money,
  requestLabels,
  type MenuItem,
  type RequestKind,
  type VenueLanguage,
} from "../lib/vitrine";
import { submitJson } from "./vitrine-forms";
import { Icon } from "./vitrine-ui";

const DIETARY_LABELS: Record<VenueLanguage, Record<string, string>> = {
  en: {
    vegetarian: "Vegetarian",
    vegan: "Vegan",
    "gluten-free": "Gluten-free",
    spicy: "Spicy",
  },
  fr: {
    vegetarian: "Végétarien",
    vegan: "Végan",
    "gluten-free": "Sans gluten",
    spicy: "Épicé",
  },
  ar: {
    vegetarian: "نباتي",
    vegan: "نباتي صرف",
    "gluten-free": "خالي من الغلوتين",
    spicy: "حار",
  },
};

const MENU_COPY: Record<
  VenueLanguage,
  {
    fullMenu: string;
    searchSr: string;
    searchPlaceholder: string;
    dietSr: string;
    dietLabel: string;
    sectionsLabel: string;
    results: (n: number) => string;
    emptySearch: string;
    clearFilters: string;
    soldOut: string;
    variantsLabel: string;
  }
> = {
  en: {
    fullMenu: "Full menu",
    searchSr: "Search menu",
    searchPlaceholder: "Find a dish",
    dietSr: "Dietary preference",
    dietLabel: "Dietary",
    sectionsLabel: "Menu sections",
    results: (n) => `${n} ${n === 1 ? "result" : "results"}`,
    emptySearch: "No dishes match.",
    clearFilters: "Clear filters",
    soldOut: "Sold out",
    variantsLabel: "Size and price options",
  },
  fr: {
    fullMenu: "Toute la carte",
    searchSr: "Rechercher dans la carte",
    searchPlaceholder: "Rechercher un plat",
    dietSr: "Préférences alimentaires",
    dietLabel: "Régime",
    sectionsLabel: "Catégories de la carte",
    results: (n) => `${n} ${n === 1 ? "résultat" : "résultats"}`,
    emptySearch: "Aucun plat trouvé.",
    clearFilters: "Effacer les filtres",
    soldOut: "Épuisé",
    variantsLabel: "Formats et tarifs",
  },
  ar: {
    fullMenu: "القائمة الكاملة",
    searchSr: "البحث في القائمة",
    searchPlaceholder: "ابحث عن طبق",
    dietSr: "التفضيلات الغذائية",
    dietLabel: "النظام الغذائي",
    sectionsLabel: "أقسام القائمة",
    results: (n) => `${n} نتائج`,
    emptySearch: "لم يتم العثور على أطباق مطابقة.",
    clearFilters: "مسح الفلاتر",
    soldOut: "نفد",
    variantsLabel: "الأحجام والأسعار",
  },
};

const WAITLIST_COPY: Record<
  VenueLanguage,
  {
    yourName: string;
    guestName: string;
    phone: string;
    partySize: string;
    demoHelp: string;
    saving: string;
    addWaitlist: string;
    joinWaitlist: string;
    doneDemo: string;
    doneLive: string;
  }
> = {
  en: {
    yourName: "Your name",
    guestName: "Guest name",
    phone: "Phone",
    partySize: "Party size",
    demoHelp: "Example only. Use fictional details.",
    saving: "Saving…",
    addWaitlist: "Add to waitlist",
    joinWaitlist: "Join today’s waitlist",
    doneDemo: "Sample waitlist entry complete.",
    doneLive: "You’re on the waitlist. The restaurant can call you when a table opens.",
  },
  fr: {
    yourName: "Votre nom",
    guestName: "Nom du client",
    phone: "Téléphone",
    partySize: "Nombre de personnes",
    demoHelp: "Exemple uniquement. Utilisez des coordonnées fictives.",
    saving: "Enregistrement…",
    addWaitlist: "Ajouter à la liste d’attente",
    joinWaitlist: "Rejoindre la liste d’attente",
    doneDemo: "Inscription exemple enregistrée.",
    doneLive:
      "Vous êtes sur la liste d’attente. Le restaurant vous appellera dès qu’une table se libère.",
  },
  ar: {
    yourName: "اسمك",
    guestName: "اسم الضيف",
    phone: "رقم الهاتف",
    partySize: "عدد الأشخاص",
    demoHelp: "مثال فقط. استخدم بيانات تجريبية.",
    saving: "جاري الحفظ…",
    addWaitlist: "إضافة إلى قائمة الانتظار",
    joinWaitlist: "انضم لقائمة الانتظار",
    doneDemo: "تم تسجيل مثال قائمة الانتظار.",
    doneLive: "أنت في قائمة الانتظار. سيتصل بك المطعم عند توفر طاولة.",
  },
};

export function formatDishPrice(
  amount: number,
  currency: string,
  language: VenueLanguage,
): string {
  if (currency === "TND" && language === "ar") {
    return `${new Intl.NumberFormat("fr-TN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 3,
    }).format(amount / 1000)} د.ت`;
  }
  if (currency === "TND" && language === "fr") {
    return `${new Intl.NumberFormat("fr-TN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 3,
    }).format(amount / 1000)} DT`;
  }
  return money(amount, currency);
}

export function parseMenuVariantsJson(raw?: string | null): MenuVariant[] {
  if (!raw || typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is MenuVariant =>
        Boolean(entry) &&
        typeof entry === "object" &&
        typeof (entry as MenuVariant).label === "string" &&
        (entry as MenuVariant).label.trim().length > 0 &&
        typeof (entry as MenuVariant).priceMillimes === "number" &&
        Number.isFinite((entry as MenuVariant).priceMillimes),
    );
  } catch {
    return [];
  }
}

export function matchesMenuItemWithVariants(item: MenuItem, query: string): boolean {
  if (matchesMenuItem(item, query)) return true;
  const term = normalizeMultilingualText(query);
  if (!term) return true;
  const variants = parseMenuVariantsJson(item.variants_json);
  return variants.some((v) => normalizeMultilingualText(v.label).includes(term));
}

function DishPrice({
  item,
  currency,
  language,
}: {
  item: MenuItem;
  currency: string;
  language: VenueLanguage;
}) {
  const price = formatDishPrice(item.price, currency, language);
  return (
    <div className="dish-price">
      <span>{price}</span>
      {!item.available && <small>{MENU_COPY[language].soldOut}</small>}
    </div>
  );
}

function DishTags({
  item,
  language,
}: {
  item: MenuItem;
  language: VenueLanguage;
}) {
  const tags = dietaryTags.filter((tag) => item.tags.split(",").includes(tag.id));
  if (!tags.length) return null;
  const labels = DIETARY_LABELS[language];
  return (
    <ul className="dish-tags">
      {tags.map((tag) => (
        <li key={tag.id}>{labels[tag.id] ?? tag.label}</li>
      ))}
    </ul>
  );
}

function DishVariants({
  item,
  currency,
  language,
}: {
  item: MenuItem;
  currency: string;
  language: VenueLanguage;
}) {
  const variants = parseMenuVariantsJson(item.variants_json);
  if (!variants.length) return null;
  return (
    <ul className="dish-tags" aria-label={MENU_COPY[language].variantsLabel}>
      {variants.map((variant, idx) => (
        <li key={`${variant.label}-${idx}`}>
          {variant.label} · {formatDishPrice(variant.priceMillimes, currency, language)}
        </li>
      ))}
    </ul>
  );
}

export function GuestMenu({
  items,
  currency,
  french = false,
  language,
}: {
  items: MenuItem[];
  currency: string;
  french?: boolean;
  language?: VenueLanguage;
}) {
  const lang: VenueLanguage =
    language === "ar" || language === "fr" || language === "en"
      ? language
      : french
        ? "fr"
        : "en";
  const copy = MENU_COPY[lang];
  const dietLabels = DIETARY_LABELS[lang];
  const categories = [...new Set(items.map((item) => item.category))];
  const diets = dietaryTags.filter((tag) =>
    items.some((item) => item.tags.split(",").includes(tag.id)),
  );
  const [category, setCategory] = useState("");
  const [diet, setDiet] = useState("");
  const [query, setQuery] = useState("");
  const filtersActive = Boolean(category || diet || query.trim());
  const dish = !filtersActive
    ? items.find((item) => item.featured && item.available && item.photo)
    : undefined;
  const visible = items.filter(
    (item) =>
      item !== dish &&
      (!category || item.category === category) &&
      (!diet || item.tags.split(",").includes(diet)) &&
      matchesMenuItemWithVariants(item, query),
  );
  const choices = [
    { value: "", label: copy.fullMenu },
    ...categories.map((value) => ({ value, label: value })),
  ];

  return (
    <div className="dish-book menu-directory">
      <div className="dish-controls menu-directory-controls">
        <div className="dish-filter-row">
          <label className="dish-search">
            <Icon name="search" />
            <span className="sr-only">{copy.searchSr}</span>
            <input
              type="search"
              placeholder={copy.searchPlaceholder}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {!!diets.length && (
            <label className="dish-filter">
              <span className="sr-only">{copy.dietSr}</span>
              <select
                value={diet}
                onChange={(event) => setDiet(event.target.value)}
              >
                <option value="">{copy.dietLabel}</option>
                {diets.map((tag) => (
                  <option key={tag.id} value={tag.id}>
                    {dietLabels[tag.id] ?? tag.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {categories.length > 1 && (
          <nav className="dish-categories" aria-label={copy.sectionsLabel}>
            {choices.map(({ value, label }) => (
              <button
                type="button"
                key={value}
                aria-pressed={category === value}
                onClick={() => setCategory(value)}
              >
                {label}
                <small aria-hidden="true">
                  {value
                    ? items.filter((item) => item.category === value).length
                    : items.length}
                </small>
              </button>
            ))}
          </nav>
        )}
      </div>
      <div className="menu-directory-results">
        {dish && (
          <article className="dish-feature">
            <img src={dish.photo} alt="" width="520" height="350" loading="lazy" />
            <div>
              <h3>{dish.name}</h3>
              {dish.details && <p className="dish-details">{dish.details}</p>}
              <DishVariants item={dish} currency={currency} language={lang} />
              <DishTags item={dish} language={lang} />
              <DishPrice item={dish} currency={currency} language={lang} />
            </div>
          </article>
        )}
        {filtersActive && visible.length > 0 && (
          <p className="menu-result-count" role="status">
            {copy.results(visible.length)}
          </p>
        )}
        {!visible.length && !dish && (
          <div className="menu-empty">
            <p role="status">{copy.emptySearch}</p>
            <button
              type="button"
              className="button venue-outline"
              onClick={() => {
                setQuery("");
                setDiet("");
                setCategory("");
              }}
            >
              {copy.clearFilters}
            </button>
          </div>
        )}
        <div className="dish-sections">
          {categories.map((value) => {
            const entries = visible.filter((item) => item.category === value);
            if (!entries.length) return null;
            return (
              <section className="dish-section" key={value} aria-label={value}>
                <h3>{value}</h3>
                <div
                  className={
                    entries.length > 7
                      ? "menu-directory-entries menu-directory-columns"
                      : "menu-directory-entries"
                  }
                >
                  {entries.map((item) => (
                    <article className="dish-entry" key={item.id}>
                      {item.photo && (
                        <img
                          className="menu-item-photo"
                          src={item.photo}
                          width="84"
                          height="76"
                          loading="lazy"
                          alt=""
                        />
                      )}
                      <div>
                        <h4>{item.name}</h4>
                        {item.details && (
                          <p className="dish-details">{item.details}</p>
                        )}
                        <DishVariants item={item} currency={currency} language={lang} />
                        <DishTags item={item} language={lang} />
                      </div>
                      <DishPrice item={item} currency={currency} language={lang} />
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function GuestTableService({
  slug,
  code,
  initialActive,
  demo,
}: {
  slug: string;
  code: string;
  initialActive: boolean;
  demo: boolean;
}) {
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
      if (!response.ok) {
        throw new Error("Could not check table service. Please try again.");
      }
      const data = (await response.json()) as { active: boolean };
      setActive(data.active);
      if (!data.active) {
        setMessage("Service is available after staff seat your party.");
      }
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function send(kind: RequestKind) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await submitJson("/api/service", {
        action: "request-table",
        slug,
        table: code,
        kind,
      });
      setSent((previous) => [...previous, kind]);
      setMessage(
        demo
          ? "Sample request sent."
          : kind === "server"
            ? "Your server has been called."
            : "Your bill request was sent.",
      );
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className={`guest-table-service${active ? " table-service-open" : ""}`}
      id="table-actions"
      aria-labelledby="table-actions-title"
    >
      <div className="table-service-heading">
        <h2 id="table-actions-title">At your table</h2>
      </div>
      {active ? (
        <div className="guest-table-buttons">
          {(["server", "bill"] as const).map((kind) => (
            <button
              type="button"
              key={kind}
              className="button venue-outline"
              disabled={busy || sent.includes(kind)}
              onClick={() => void send(kind)}
            >
              <Icon
                name={
                  sent.includes(kind)
                    ? "check"
                    : kind === "server"
                      ? "bell"
                      : "receipt"
                }
              />
              {sent.includes(kind)
                ? kind === "server"
                  ? "Server called"
                  : "Bill requested"
                : requestLabels[kind]}
            </button>
          ))}
        </div>
      ) : (
        <p>
          Table service opens when staff seat your party.{" "}
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => void check()}
          >
            {busy ? "Checking…" : "Check again"}
          </button>
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function WaitlistForm({
  slug,
  staff = false,
  demo = false,
  language = "en",
  onSaved,
}: {
  slug: string;
  staff?: boolean;
  demo?: boolean;
  language?: VenueLanguage;
  onSaved?: () => void;
}) {
  const copy = WAITLIST_COPY[language];
  const [status, setStatus] = useState<"ready" | "sending" | "done">("ready");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("sending");
    setError("");
    const form = event.currentTarget;
    const values = new FormData(form);
    try {
      await submitJson("/api/service", {
        ...Object.fromEntries(values),
        slug,
        action: staff ? "add-waitlist" : "join-waitlist",
        party: Number(values.get("party")),
      });
      form.reset();
      setStatus(staff ? "ready" : "done");
      onSaved?.();
    } catch (problem) {
      setError((problem as Error).message);
      setStatus("ready");
    }
  }

  if (status === "done") {
    return (
      <p role="status" className="form-success">
        {demo ? copy.doneDemo : copy.doneLive}
      </p>
    );
  }

  return (
    <form className="booking-form wait-form" onSubmit={submit}>
      <div className="form-row">
        <label>
          {staff ? copy.guestName : copy.yourName}
          <input
            name="name"
            autoComplete={staff ? "off" : "name"}
            maxLength={85}
            required
          />
        </label>
        <label>
          {copy.phone}
          <input
            name="phone"
            type="tel"
            autoComplete={staff ? "off" : "tel"}
            maxLength={36}
            required
          />
        </label>
      </div>
      <label>
        {copy.partySize}
        <input
          name="party"
          type="number"
          min={1}
          max={24}
          defaultValue={2}
          required
        />
      </label>
      {demo && <p className="form-help">{copy.demoHelp}</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button
        className="button button-primary"
        disabled={status === "sending"}
      >
        {status === "sending"
          ? copy.saving
          : staff
            ? copy.addWaitlist
            : copy.joinWaitlist}
      </button>
    </form>
  );
}
