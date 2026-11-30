import { savorino } from "./vitrine-savorino";
import type { MenuDraftRow } from "./vitrine-menu-import";

type Hours = { label: string; time: string };
export type MenuReference = {
  name: string; address: string; phone: string; description: string;
  menuUrl: string; menuPages?: string[]; listingUrl: string; rating: string; ratings: number; observed: string;
  hours: Hours[]; menu: MenuDraftRow[];
  maps?: import("./vitrine-maps-data").MapsEvidence;
  photo?: string; headline?: string; bookingHours?: { days: string; open: number; close: number };
};

const directory = "https://fr.restaurantguru.com/KANOOS-PIZZA-MOUROUJ-6-El-Mourouj";
const pizza: [string, number][] = [
  ["Margherita", 15], ["Tonnara", 17.5], ["Supertonnara", 19], ["Jambon", 17],
  ["Pepperoni", 17], ["Scalopina", 17.5], ["Turque", 18], ["Alfredo", 18],
  ["Julia", 20], ["Chorizo", 18], ["Chicago", 20], ["4 Fromages", 20],
  ["6 Fromages", 23], ["Carbonara", 19], ["Primavera", 18], ["Vegetariana", 16],
  ["Ragusana", 19], ["Barilla", 18.5], ["Salmone", 23], ["Marinara", 23],
  ["Super Marinara", 26], ["Confusa", 20], ["Quatre Viandes", 21], ["Chèvre-Miel", 21],
  ["Orientale", 17.5], ["Siciliana", 18], ["Funghi", 17], ["Bacon", 18],
  ["Carla", 18], ["Burrata", 23],
];
const drinks: [string, number][] = [["Soda", 2.5], ["Eau 0,5 L", 1], ["Eau 1 L", 1.5], ["Eau 1,5 L", 2]];
function decodedPrices(items: [string, number][], category: string): MenuDraftRow[] {
  return items.map(([name, price]) => ({ name, price: price * 1000, category, details: "" }));
}

const kanoos: MenuReference = {
  name: "KANO’OS PIZZA MOUROUJ 6",
  address: "El Mourouj 2074",
  description: "Pizzas au feu de bois",
  photo: "/pizzeria-preview.webp",
  headline: "Kano’os Pizza",
  menuUrl: directory + "/menu",
  listingUrl: directory,
  phone: "+216 52 185 828",
  rating: "4.8",
  ratings: 142,
  observed: "29 nov. 2026",
  hours: [{ label: "Samedi – jeudi", time: "12:00–00:00" }, { label: "Vendredi", time: "14:00–01:00" }],
  menu: [...decodedPrices(pizza, "Pizzas · 31 cm"), ...decodedPrices(drinks, "Boissons")],
};

// Transcribed from the newest menu photo linked on the source page, checked on 29 Nov 2026.
const zitMenu: MenuDraftRow[] = [
  ...decodedPrices([
    ["Soupe agneau", 12], ["Soupe poisson", 12], ["Soupe aux lentilles", 12],
    ["Brik au thon", 10], ["Brik chevrettes", 12], ["Brik viande hachée", 12], ["Plat de frites", 5],
  ], "Entrées"),
  ...decodedPrices([
    ["Méchouia au thon", 14], ["Tunisienne", 14], ["Houria", 14], ["Trio de salades", 18],
  ], "Salades"),
  ...decodedPrices([
    ["Couscous au fenouil (farfoucha)", 30], ["Couscous poulet", 32], ["Couscous agneau", 43],
    ["Couscous osbane", 50], ["Couscous poisson", 50], ["Couscous poulpe", 55], ["Couscous borzguen", 50],
    ["Ojja fruits de mer", 40], ["Ojja merguez", 34], ["Complet poisson", 38], ["Grillade mixte", 55],
    ["Plat escalope grillée", 30], ["Kamounia veau", 45], ["Kamounia aux fruits de mer", 45],
    ["Kamounia poulpe", 60], ["Mloukhiya", 40], ["Madfouna", 40], ["Calamars farcis", 46],
    ["Spaghetti aux fruits de mer", 45], ["Spaghetti bolognaise", 40], ["Fell aux boulettes de viande", 40],
    ["Fell au poisson", 50], ["Makrouna poulet", 30], ["Jelbena agneau", 45], ["Jelbena seiche", 40],
    ["Riz djerbien aux fruits de mer", 50], ["Riz djerbien à la viande et au foie", 45],
  ], "Plats"),
  ...decodedPrices([["Gargoulette agneau (2 personnes)", 110], ["Gargoulette Zitwzitoon aux fruits de mer (2 personnes)", 130]], "Plats")
    .map(item => ({ ...item, details: "Sur commande 3 h à l’avance, selon la carte source." })),
  ...decodedPrices([["Fondant au chocolat", 12], ["Gâteau tunisien", 10], ["Salade de fruits", 10]], "Desserts"),
  ...decodedPrices([
    ["Thé à la menthe", 5], ["Boisson gazeuse", 3.5], ["Eau 1 L", 4], ["Eau ½ L", 2],
    ["Café express", 5], ["Café turc", 5], ["Jus de fraise", 7], ["Citronnade", 5],
  ], "Boissons"),
];

const zit: MenuReference = {
  name: "Zit w Zitoon",
  address: "Rue Salambo, La Marsa 2070",
  phone: "+216 26 636 251",
  description: "Cuisine tunisienne à La Marsa",
  menuUrl: "https://restaurantguru.com/Zit-w-Zitoon-La-Marsa/menu",
  listingUrl: "https://restaurantguru.com/Zit-w-Zitoon-La-Marsa",
  rating: "4.8",
  ratings: 210,
  observed: "29 nov. 2026",
  hours: [{ label: "Tous les jours", time: "12:00–23:30" }],
  bookingHours: { days: "0,1,2,3,4,5,6", open: 720, close: 1410 },
  menu: zitMenu,
};

const cojina: MenuReference = {
  name: "La Cojina", address: "Rue Salambo, Marsa, Tunisia", phone: "+216 22 892 746",
  description: "Cuisine tunisienne à La Marsa", photo: "/la-cojina-storefront.webp",
  listingUrl: "https://maps.app.goo.gl/Tb34ZLokzdBrt5CN6",
  menuUrl: "https://menu02.restaurantguru.com/m1/menu-La-Cojina-Restaurant-ine-1.jpg",
  observed: "30 nov. 2026", rating: "4.6", ratings: 1800,
  hours: [{ label: "Tous les jours", time: "12:00–23:30" }],
  maps: {
    "name": "La Cojina",
    "source": "https://maps.app.goo.gl/Tb34ZLokzdBrt5CN6",
    "address": "Rue Salambo, Marsa, Tunisia",
    "phone": "+216 22 892 746",
    "rating": 4.6,
    "reviewCount": 1800,
    "photos": [
        "https://lh3.googleusercontent.com/grass-cs/AABkmLfmSzbHM0pxKyK4zYsg2iFP-2KQsceaeyYeLsMmeHjRdw3Wx_FrAhUbHlVNSCsBodyMdx4ShyPufGVeBdGstTDNkW6-S7LlB0fnawZ5gCwM5ym8xfV5Lr8wJGgiMWVPLI-_kNxp13UePQqZ=w203-h152-k-no",
        "https://lh3.googleusercontent.com/grass-cs/AABkmLc1AyJSCBWHEXSILbiN0-jzBb8wPz9ubry068HcI2-E2Oixc_wR55RWJP8soJDgrHZiyxtV7r3L8yqmZdg9DTpRHl08yyktBxmVRlTViVo6BySh8y4J4g2ULdm2085s3Uxi7JQ=w203-h360-k-no",
        "https://lh3.googleusercontent.com/grass-cs/AABkmLfLKcFmKgLz8LvltCkZJRa5H1acl4rpKu5_9Hy5WOq0yeLOf3vZZjecQ3adO-3iOqkwgHFwiDuC3M8h71Vd2kdxhkDWco-Af6uiB9sX4ct8VUhC2u1v2rLbKHAfNMEPJLphtU3tOjaCf_FB=w203-h269-k-no",
        "https://lh3.googleusercontent.com/grass-cs/AABkmLcgce8Sj35sxE0VaYz6BiLfxLtrcvqZl5sgvtLB9mWD7mf534XCuQZzU-s4m1qPjUoINTbrcA1yWyqb_M4sgaNMJ0eXlSBiiDQFDrcCOXdrfXvBP2tegTQwBb22Gm29ABOk60d9vXraIjdT=w203-h270-k-no"
    ],
    "reviews": [
        "This was one of the few good restaurant…",
        "Tucked away in the coastal town of La…",
        "Delicious food couscous with chicken and absolutely the…"
    ]
},
  menu: [
    ...decodedPrices([["Brik — doigts de Fatma", 9], ["Caponata d’aubergines", 9],
      ["Salade méchouia", 8], ["Chakchouka", 10], ["Assiette tunisienne", 11]], "Entrées"),
    ...decodedPrices([["Couscous au kadid", 27], ["Gargoulette du port", 38],
      ["Koucha allouche", 45], ["Gnaouia", 38]], "Spécialités du jour"),
    ...decodedPrices([["Gargoulette au feu de bois", 40], ["Koucha jarret de veau", 40],
      ["Couscous agneau", 35], ["Nwasser agneau", 35], ["Piperade royale", 37]], "Plats"),
  ],
};

const shortReferences: Record<string, MenuReference> = {
  "/sS3Pm8eEubpYy5uW9": savorino,
  "/Tb34ZLokzdBrt5CN6": cojina,
  "/DYpPij9UkiqVunZZ7": cojina,
  "/v3wukDKoNuVbumUD7": kanoos,
  "/fGzBi6KDHVRtqg7e8": zit,
};
const placeReferences: Record<string, MenuReference> = {
  "0x47600f69209a144b": savorino,
  "0x6ae67a7671bc3e5": cojina,
  "0xcf49b4abe34a9c10": kanoos,
  "0xf86767777b1d6938": zit,
};

export function reviewedMenuReference(source: string): MenuReference | null {
  try {
    const url = new URL(source);
    if (url.hostname === "maps.app.goo.gl") return shortReferences[url.pathname] ?? null;
    if (url.hostname === "www.google.com" && url.pathname.startsWith("/maps")) {
      const cid = url.searchParams.get("cid");
      if (cid && /^\d{1,20}$/.test(cid)) return placeReferences["0x" + BigInt(cid).toString(16)] ?? null;
      if (!url.pathname.startsWith("/maps/place/")) return null;
      const place = url.pathname.match(/!1s0x[\da-f]+:(0x[\da-f]+)(?:!|$)/i)?.[1].toLowerCase();
      return place ? placeReferences[place] ?? null : null;
    }
  } catch {}
  return null;
}
