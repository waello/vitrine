import { normalizeMultilingualText } from "./tunisia/normalize";

export type VenueLanguage = "fr" | "ar" | "en";

export type Venue = {
  id: string; slug: string; name: string; kind: "restaurant" | "cafe"; source: string;
  description: string; address: string; phone: string; photo: string; currency: string;
  timezone: string; theme: string; days: string; open: number; close: number; duration: number;
  booking: number; published: number; design: string; qr_service: number; waitlist: number;
  latitude?: number | null;
  longitude?: number | null;
  governorate?: string | null;
  city?: string | null;
  place_id?: string | null;
  maps_cid?: string | null;
  maps_ftid?: string | null;
  website_url?: string | null;
  instagram_url?: string | null;
  tiktok_url?: string | null;
  facebook_url?: string | null;
  rating?: number | null;
  review_count?: number | null;
  hours_json?: string | null;
  language?: VenueLanguage;
  dedupe_key?: string | null;
  source_metadata_json?: string | null;
};
export type MenuItem = {
  id: string; name: string; category: string; details: string; price: number;
  available: number; tags: string; photo: string; featured: number;
  variants_json?: string | null;
  confidence?: number | null;
  sort_order?: number;
};
export type ImportJob = {
  id: string;
  owner: string;
  name: string;
  source_type: string;
  governorate: string;
  status: string;
  total: number;
  processed: number;
  succeeded: number;
  failed: number;
  skipped_duplicates: number;
  merged_count: number;
  with_menu_count: number;
  config_json: string;
  summary_json: string;
  error: string;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
};
export type ImportJobItem = {
  id: string;
  job_id: string;
  input_url: string;
  canonical_url: string;
  platform: string;
  status: string;
  attempts: number;
  venue_id: string | null;
  dedupe_key: string | null;
  governorate: string;
  menu_item_count: number;
  result_json: string | null;
  diagnostics_json: string;
  error: string;
  duration_ms: number;
  created_at: number;
  updated_at: number;
};
export type Table = { id: string; name: string; area: string; seats: number; enabled: number };
export type Reservation = {
  id: string; table_id: string; table_name: string; date: string; start: number; end: number;
  party: number; name: string; contact: string; status: string; channel: string;
};
export type Slot = { start: number; immediate?: boolean; tables: { id: string; name: string }[] };
export type Workspace = { venue: Venue; items: MenuItem[]; tables: Table[]; reservations: Reservation[] };

export const DEMO_VENUE: Venue = {
  id: "demo", slug: "dar-olive", name: "Dar Olive", kind: "restaurant", source: "",
  description: "Seasonal Tunisian cooking, slow evenings, and a seat for you in the courtyard.",
  address: "La Marsa, Tunis", phone: "", photo: "/courtyard.webp", currency: "TND",
  timezone: "Africa/Tunis", theme: "olive", days: "0,1,2,3,4,5,6", open: 720, close: 1320,
  duration: 90, booking: 1, published: 1, design: "{}", qr_service: 1, waitlist: 1,
  governorate: "Tunis", city: "La Marsa", language: "en",
};
export const DEMO_MENU: MenuItem[] = [
  { id: "1", category: "Small plates", name: "Burrata & heirloom tomatoes", details: "Basil, preserved lemon and extra virgin olive oil", price: 24000, available: 1, tags: "vegetarian", photo: "", featured: 0 },
  { id: "2", category: "Small plates", name: "Brik of the day", details: "Crisp pastry, herbs and lemon", price: 16000, available: 1, tags: "", photo: "/dish-brik.webp", featured: 0 },
  { id: "7", category: "Small plates", name: "Harissa-roasted carrots", details: "White bean cream, dukkah and herbs", price: 19000, available: 1, tags: "vegan,spicy", photo: "", featured: 0 },
  { id: "3", category: "From the grill", name: "Grilled sea bass", details: "Charred greens, herbed potatoes and lemon butter", price: 48000, available: 1, tags: "", photo: "/dish-sea-bass.webp", featured: 1 },
  { id: "4", category: "From the grill", name: "Slow-cooked lamb", details: "Rosemary jus, roasted carrots and fennel", price: 54000, available: 1, tags: "", photo: "", featured: 0 },
  { id: "5", category: "Dessert & tea", name: "Orange blossom panna cotta", details: "Pistachio and citrus", price: 16000, available: 1, tags: "vegetarian", photo: "/dish-panna-cotta.webp", featured: 0 },
  { id: "6", category: "Dessert & tea", name: "Mint tea", details: "Fresh mint and pine nuts", price: 8000, available: 0, tags: "vegetarian", photo: "", featured: 0 },
];
export const DEMO_TABLES: Table[] = [
  { id: "t1", name: "Table 01", area: "Courtyard", seats: 2, enabled: 1 },
  { id: "t2", name: "Table 02", area: "Courtyard", seats: 4, enabled: 1 },
  { id: "t3", name: "Table 03", area: "Dining room", seats: 4, enabled: 1 },
  { id: "t4", name: "Table 04", area: "Dining room", seats: 6, enabled: 1 },
];

export const dietaryTags = [
  { id: "vegetarian", label: "Vegetarian" },
  { id: "vegan", label: "Vegan" },
  { id: "gluten-free", label: "Gluten-free" },
  { id: "spicy", label: "Spicy" },
] as const;

export const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const optionsCurrency = ["TND", "EUR", "USD", "GBP", "MAD", "CAD", "AED"];
export const optionsTimezone = ["Africa/Tunis", "Africa/Casablanca", "Africa/Cairo", "Europe/Paris", "Europe/London", "Asia/Dubai", "America/New_York", "America/Chicago", "America/Los_Angeles", "America/Toronto"];

export function clock(minutes: number) {
  return `${Math.floor(minutes / 60).toString().padStart(2, "0")}:${(minutes % 60).toString().padStart(2, "0")}`;
}

export function toMinutes(value: string) {
  if (!/^\d{2}:\d{2}$/.test(value)) return -1;
  const [hour, minute] = value.split(":").map(Number);
  return hour < 24 && minute < 60 ? hour * 60 + minute : -1;
}

export function localNow(timezone: string) {
  const entries = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const parts = Object.fromEntries(entries.map(({ type, value }) => [type, value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: +parts.hour * 60 + +parts.minute };
}

export function validDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + "T00:00:00Z");
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === date;
}

export function chooseStarts(venue: Venue, date: string) {
  if (!validDate(date)) return [];
  const { date: today, minute } = localNow(venue.timezone);
  const maxDay = new Date(Date.parse(today) + 90 * 86400000).toISOString().slice(0, 10);
  const weekday = new Date(date).getUTCDay().toString();
  if (date < today || date > maxDay || !venue.days.split(",").includes(weekday)) return [];
  const slots: number[] = [];
  for (let time = venue.open; time + venue.duration <= venue.close; time += 30) {
    if (date > today || time > minute) slots.push(time);
  }
  return slots;
}

export function money(amount: number, currency: string) {
  return new Intl.NumberFormat("en", { style: "currency", currency, minimumFractionDigits: 0 }).format(amount / 1000);
}

export function walkInTime(venue: Venue, date: string) {
  const now = localNow(venue.timezone);
  if (date !== now.date || now.minute < venue.open || now.minute + venue.duration > venue.close) return null;
  return venue.days.split(",").includes(String(new Date(date).getUTCDay())) ? now.minute : null;
}

export type RequestKind = "server" | "bill";
export type ServiceRequest = { id: string; kind: RequestKind; table_name: string; created_at: number };
export type WaitEntry = { id: string; name: string; phone: string; party: number; status: "waiting" | "contacted"; created_at: number };
export type ServiceBoard = { requests: ServiceRequest[]; waiting: WaitEntry[] };
export const requestLabels: Record<RequestKind, string> = { server: "Call a server", bill: "Request the bill" };

export function matchesMenuItem(item: MenuItem, query: string) {
  const term = normalizeMultilingualText(query);
  return !term || normalizeMultilingualText(`${item.name} ${item.details} ${item.category}`).includes(term);
}
