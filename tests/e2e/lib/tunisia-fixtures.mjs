/**
 * Canonical Tunisia domain reference data, synthetic venues across all 24 governorates,
 * mathematically verified `ftid <-> cid` pairs, authentic Tunisian millimes menus,
 * 4 anti-bypass sentinels, and Google Maps PB JSON builders.
 *
 * Zero real-PII phone numbers (synthetic test numbers only, except the anti-bypass
 * sentinel matching the legacy hardcoded check).
 */

export const TUNISIA_BBOX = Object.freeze({
  minLng: 7.52,
  minLat: 30.23,
  maxLng: 11.60,
  maxLat: 37.55,
});

/**
 * All 24 official Tunisian governorates.
 */
export const TUNISIA_24_GOVERNORATES = Object.freeze([
  {
    code: "TN-11",
    name: "Tunis",
    nameFr: "Tunis",
    nameAr: "تونس",
    bbox: [10.05, 36.72, 10.37, 36.93],
    sampleLat: 36.8065,
    sampleLng: 10.1815,
    cities: [
      { name: "Tunis", nameAr: "تونس" },
      { name: "La Marsa", nameAr: "المرسى" },
      { name: "Carthage", nameAr: "قرطاج" },
      { name: "Sidi Bou Said", nameAr: "سيدي بوسعيد" },
      { name: "Le Bardo", nameAr: "باردو" },
      { name: "Les Berges du Lac", nameAr: "البحيرة" },
    ],
  },
  {
    code: "TN-12",
    name: "Ariana",
    nameFr: "Ariana",
    nameAr: "أريانة",
    bbox: [10.02, 36.83, 10.30, 37.13],
    sampleLat: 36.8625,
    sampleLng: 10.1956,
    cities: [
      { name: "Ariana", nameAr: "أريانة" },
      { name: "Ennasr", nameAr: "النصر" },
      { name: "La Soukra", nameAr: "سكرة" },
      { name: "Raoued", nameAr: "رواد" },
    ],
  },
  {
    code: "TN-13",
    name: "Ben Arous",
    nameFr: "Ben Arous",
    nameAr: "بن عروس",
    bbox: [10.11, 36.53, 10.42, 36.80],
    sampleLat: 36.7531,
    sampleLng: 10.2189,
    cities: [
      { name: "Ben Arous", nameAr: "بن عروس" },
      { name: "El Mourouj", nameAr: "المروج" },
      { name: "Hammam Lif", nameAr: "حمام الأنف" },
      { name: "Rades", nameAr: "رادس" },
      { name: "Ezzahra", nameAr: "الزهراء" },
    ],
  },
  {
    code: "TN-14",
    name: "Manouba",
    nameFr: "La Manouba",
    nameAr: "منوبة",
    bbox: [9.56, 36.57, 10.13, 36.99],
    sampleLat: 36.8080,
    sampleLng: 10.0972,
    cities: [
      { name: "Manouba", nameAr: "منوبة" },
      { name: "Den Den", nameAr: "دندان" },
      { name: "Oued Ellil", nameAr: "وادي الليل" },
      { name: "Tebourba", nameAr: "طبربة" },
    ],
  },
  {
    code: "TN-21",
    name: "Nabeul",
    nameFr: "Nabeul",
    nameAr: "نابل",
    bbox: [10.37, 36.35, 11.15, 37.09],
    sampleLat: 36.4561,
    sampleLng: 10.7376,
    cities: [
      { name: "Nabeul", nameAr: "نابل" },
      { name: "Hammamet", nameAr: "الحمامات" },
      { name: "Kelibia", nameAr: "قليبية" },
      { name: "Korba", nameAr: "قربة" },
    ],
  },
  {
    code: "TN-22",
    name: "Zaghouan",
    nameFr: "Zaghouan",
    nameAr: "زغوان",
    bbox: [9.62, 36.02, 10.34, 36.57],
    sampleLat: 36.4029,
    sampleLng: 10.1429,
    cities: [
      { name: "Zaghouan", nameAr: "زغوان" },
      { name: "El Fahs", nameAr: "الفحص" },
      { name: "Zriba", nameAr: "الزريبة" },
    ],
  },
  {
    code: "TN-23",
    name: "Bizerte",
    nameFr: "Bizerte",
    nameAr: "بنزرت",
    bbox: [9.10, 36.82, 10.27, 37.35],
    sampleLat: 37.2744,
    sampleLng: 9.8739,
    cities: [
      { name: "Bizerte", nameAr: "بنزرت" },
      { name: "Menzel Bourguiba", nameAr: "منزل بورقيبة" },
      { name: "Ras Jebel", nameAr: "رأس الجبل" },
      { name: "Ghar El Melh", nameAr: "غار الملح" },
    ],
  },
  {
    code: "TN-31",
    name: "Beja",
    nameFr: "Béja",
    nameAr: "باجة",
    bbox: [8.95, 36.35, 9.75, 37.13],
    sampleLat: 36.7256,
    sampleLng: 9.1817,
    cities: [
      { name: "Beja", nameAr: "باجة" },
      { name: "Medjez El Bab", nameAr: "مجاز الباب" },
      { name: "Testour", nameAr: "تستور" },
    ],
  },
  {
    code: "TN-32",
    name: "Jendouba",
    nameFr: "Jendouba",
    nameAr: "جندوبة",
    bbox: [8.32, 36.32, 9.10, 37.00],
    sampleLat: 36.5011,
    sampleLng: 8.7802,
    cities: [
      { name: "Jendouba", nameAr: "جندوبة" },
      { name: "Tabarka", nameAr: "طبرقة" },
      { name: "Ain Draham", nameAr: "عين دراهم" },
    ],
  },
  {
    code: "TN-33",
    name: "Kef",
    nameFr: "Le Kef",
    nameAr: "الكاف",
    bbox: [8.25, 35.62, 9.12, 36.38],
    sampleLat: 36.1742,
    sampleLng: 8.7049,
    cities: [
      { name: "El Kef", nameAr: "الكاف" },
      { name: "Tajerouine", nameAr: "تاجروين" },
      { name: "Dahmani", nameAr: "الدهماني" },
    ],
  },
  {
    code: "TN-34",
    name: "Siliana",
    nameFr: "Siliana",
    nameAr: "سليانة",
    bbox: [9.00, 35.60, 9.77, 36.46],
    sampleLat: 36.0849,
    sampleLng: 9.3708,
    cities: [
      { name: "Siliana", nameAr: "سليانة" },
      { name: "Makthar", nameAr: "مكثر" },
      { name: "Bou Arada", nameAr: "بوعرادة" },
    ],
  },
  {
    code: "TN-51",
    name: "Sousse",
    nameFr: "Sousse",
    nameAr: "سوسة",
    bbox: [10.15, 35.62, 10.67, 36.39],
    sampleLat: 35.8256,
    sampleLng: 10.6369,
    cities: [
      { name: "Sousse", nameAr: "سوسة" },
      { name: "Port El Kantaoui", nameAr: "القنطاوي" },
      { name: "Hammam Sousse", nameAr: "حمام سوسة" },
      { name: "Msaken", nameAr: "مساكن" },
    ],
  },
  {
    code: "TN-52",
    name: "Monastir",
    nameFr: "Monastir",
    nameAr: "المنستير",
    bbox: [10.50, 35.42, 11.05, 35.80],
    sampleLat: 35.7643,
    sampleLng: 10.8113,
    cities: [
      { name: "Monastir", nameAr: "المنستير" },
      { name: "Moknine", nameAr: "مكنين" },
      { name: "Ksar Hellal", nameAr: "قصر هلال" },
    ],
  },
  {
    code: "TN-53",
    name: "Mahdia",
    nameFr: "Mahdia",
    nameAr: "المهدية",
    bbox: [10.15, 35.10, 11.16, 35.60],
    sampleLat: 35.5047,
    sampleLng: 11.0622,
    cities: [
      { name: "Mahdia", nameAr: "المهدية" },
      { name: "El Jem", nameAr: "الجم" },
      { name: "Chebba", nameAr: "الشابة" },
    ],
  },
  {
    code: "TN-61",
    name: "Sfax",
    nameFr: "Sfax",
    nameAr: "صفاقس",
    bbox: [9.75, 34.18, 11.30, 35.25],
    sampleLat: 34.7406,
    sampleLng: 10.7603,
    cities: [
      { name: "Sfax", nameAr: "صفاقس" },
      { name: "Sakiet Ezzit", nameAr: "ساقية الزيت" },
      { name: "Kerkennah", nameAr: "قرقنة" },
      { name: "Gremda", nameAr: "قرمدة" },
    ],
  },
  {
    code: "TN-41",
    name: "Kairouan",
    nameFr: "Kairouan",
    nameAr: "القيروان",
    bbox: [9.25, 35.02, 10.28, 36.14],
    sampleLat: 35.6781,
    sampleLng: 10.0963,
    cities: [
      { name: "Kairouan", nameAr: "القيروان" },
      { name: "Haffouz", nameAr: "حفوز" },
      { name: "Sbikha", nameAr: "السبيخة" },
    ],
  },
  {
    code: "TN-42",
    name: "Kasserine",
    nameFr: "Kasserine",
    nameAr: "القصرين",
    bbox: [8.30, 34.62, 9.35, 35.79],
    sampleLat: 35.1676,
    sampleLng: 8.8365,
    cities: [
      { name: "Kasserine", nameAr: "القصرين" },
      { name: "Sbeitla", nameAr: "سبيطلة" },
      { name: "Feriana", nameAr: "فريانة" },
    ],
  },
  {
    code: "TN-43",
    name: "Sidi Bouzid",
    nameFr: "Sidi Bouzid",
    nameAr: "سيدي بوزيد",
    bbox: [8.90, 34.33, 10.05, 35.48],
    sampleLat: 35.0382,
    sampleLng: 9.4849,
    cities: [
      { name: "Sidi Bouzid", nameAr: "سيدي بوزيد" },
      { name: "Regueb", nameAr: "الرقاب" },
      { name: "Meknassy", nameAr: "المكناسي" },
    ],
  },
  {
    code: "TN-81",
    name: "Gabes",
    nameFr: "Gabès",
    nameAr: "قابس",
    bbox: [9.25, 33.34, 10.48, 34.25],
    sampleLat: 33.8815,
    sampleLng: 10.0982,
    cities: [
      { name: "Gabes", nameAr: "قابس" },
      { name: "Mareth", nameAr: "مارث" },
      { name: "Matmata", nameAr: "مطماطة" },
    ],
  },
  {
    code: "TN-82",
    name: "Medenine",
    nameFr: "Médenine",
    nameAr: "مدنين",
    bbox: [9.90, 32.33, 11.60, 33.91],
    sampleLat: 33.3549,
    sampleLng: 10.5055,
    cities: [
      { name: "Medenine", nameAr: "مدنين" },
      { name: "Djerba", nameAr: "جربة" },
      { name: "Houmt Souk", nameAr: "حومة السوق" },
      { name: "Zarzis", nameAr: "جرجيس" },
    ],
  },
  {
    code: "TN-83",
    name: "Tataouine",
    nameFr: "Tataouine",
    nameAr: "تطاوين",
    bbox: [8.35, 30.23, 11.56, 33.25],
    sampleLat: 32.9297,
    sampleLng: 10.4518,
    cities: [
      { name: "Tataouine", nameAr: "تطاوين" },
      { name: "Ghomrassen", nameAr: "غمراسن" },
      { name: "Remada", nameAr: "رمادة" },
    ],
  },
  {
    code: "TN-71",
    name: "Gafsa",
    nameFr: "Gafsa",
    nameAr: "قفصة",
    bbox: [8.08, 34.05, 9.52, 34.77],
    sampleLat: 34.4250,
    sampleLng: 8.7842,
    cities: [
      { name: "Gafsa", nameAr: "قفصة" },
      { name: "Metlaoui", nameAr: "المتلوي" },
      { name: "El Ksar", nameAr: "القصر" },
    ],
  },
  {
    code: "TN-72",
    name: "Tozeur",
    nameFr: "Tozeur",
    nameAr: "توزر",
    bbox: [7.52, 33.42, 8.65, 34.52],
    sampleLat: 33.9197,
    sampleLng: 8.1335,
    cities: [
      { name: "Tozeur", nameAr: "توزر" },
      { name: "Nefta", nameAr: "نفطة" },
      { name: "Degache", nameAr: "دقاش" },
    ],
  },
  {
    code: "TN-73",
    name: "Kebili",
    nameFr: "Kébili",
    nameAr: "قبلي",
    bbox: [7.70, 32.52, 9.95, 34.18],
    sampleLat: 33.7044,
    sampleLng: 8.9690,
    cities: [
      { name: "Kebili", nameAr: "قبلي" },
      { name: "Douz", nameAr: "دوز" },
      { name: "Souk Lahad", nameAr: "سوق الأحد" },
    ],
  },
]);

/**
 * Computes exact decimal CID from a Google Maps feature ID (`0x...:0x...`).
 */
export function ftidToCid(ftid) {
  const parts = String(ftid).split(":");
  if (parts.length !== 2) throw new Error(`Invalid ftid: ${ftid}`);
  return BigInt(parts[1]).toString();
}

/**
 * Verifies the `ftid <-> cid` BigInt invariant.
 */
export function verifyFtidCidPair(ftid, cid) {
  return ftidToCid(ftid) === String(cid);
}

/**
 * Authentic Tunisian cafe & restaurant dishes with canonical integer millimes prices.
 */
export const TUNISIAN_MENU_REFERENCE = Object.freeze([
  { name: "Express", nameAr: "إكسبراس", category: "Cafés", priceMillimes: 2500 },
  { name: "Capucin", nameAr: "كابوسان", category: "Cafés", priceMillimes: 3200 },
  { name: "Direct", nameAr: "ديراكت", category: "Cafés", priceMillimes: 3800 },
  { name: "Café Turc", nameAr: "قهوة عربي", category: "Cafés", priceMillimes: 4000 },
  { name: "Thé à la menthe", nameAr: "تاي بالنعناع", category: "Thés & Jus", priceMillimes: 3500 },
  { name: "Thé aux pignons", nameAr: "تاي بالبندق", category: "Thés & Jus", priceMillimes: 8500 },
  { name: "Citronnade", nameAr: "سيتروناد", category: "Thés & Jus", priceMillimes: 4500 },
  { name: "Bambalouni", nameAr: "بمبالوني", category: "Pâtisserie", priceMillimes: 2500 },
  {
    name: "Makroudh Kairouan",
    nameAr: "مقروض القيروان",
    category: "Pâtisserie",
    priceMillimes: 6000,
    variants: [
      { label: "250g", priceMillimes: 6000 },
      { label: "500g", priceMillimes: 11500 },
      { label: "1kg", priceMillimes: 22000 },
    ],
  },
  { name: "Lablabi", nameAr: "لبلابي", category: "Plats Tunisiens", priceMillimes: 6500 },
  { name: "Brik au thon", nameAr: "بريك بالتن", category: "Entrées", priceMillimes: 8500 },
  { name: "Salade Méchouia", nameAr: "سلطة مشوية", category: "Salades", priceMillimes: 11000 },
  { name: "Ojja Merguez", nameAr: "عجة بالمرقاز", category: "Nos Ojjas", priceMillimes: 22500 },
  { name: "Couscous Agneau", nameAr: "كسكسي بالعلوش", category: "Plats Tunisiens", priceMillimes: 34500 },
  { name: "Riz Djerbien", nameAr: "روز جربي", category: "Plats Tunisiens", priceMillimes: 22000 },
  { name: "Daurade Royale Grillée", nameAr: "دوراد مشوي", category: "Poissons", priceMillimes: null, priceText: "Selon arrivage" },
  {
    name: "Pizza Margherita",
    nameAr: "بيتزا مارغريتا",
    category: "Pizzas",
    priceMillimes: 11000,
    variants: [
      { label: "Petit", priceMillimes: 11000 },
      { label: "Grand", priceMillimes: 16000 },
    ],
  },
  {
    name: "Makloub",
    nameAr: "مقلوب",
    category: "Makloub & Sandwichs",
    priceMillimes: 9500,
    variants: [
      { label: "Thon", priceMillimes: 8500 },
      { label: "Poulet", priceMillimes: 9500 },
      { label: "Escalope", priceMillimes: 10500 },
    ],
  },
]);

function makeVenue(spec) {
  const cid = ftidToCid(spec.ftid);
  if (spec.expectedCid && spec.expectedCid !== cid) {
    throw new Error(`CID mismatch for ${spec.name}: expected ${spec.expectedCid}, computed ${cid}`);
  }
  const encodedName = encodeURIComponent(spec.name).replace(/%20/g, "+");
  return {
    ...spec,
    cid,
    placeUrl:
      spec.placeUrl ||
      `https://www.google.com/maps/place/${encodedName}/@${spec.lat},${spec.lng},17z/data=!4m6!3m5!1s${spec.ftid}!8m2!3d${spec.lat}!4d${spec.lng}`,
  };
}

/**
 * Core 15 rich synthetic fixture venues matching Explorer 2 & Explorer 3 specs.
 */
export const CORE_FIXTURE_VENUES = [
  makeVenue({
    key: "cafe-el-ali",
    name: "Café El Ali",
    kind: "cafe",
    categories: ["Cafe", "Tunisian restaurant", "Tea house"],
    governorate: "Tunis",
    city: "Tunis",
    neighborhood: "Médina de Tunis",
    address: "45 bis Rue Jemaâ Zitouna, Tunis 1006, Tunisia",
    addressLines: ["45 bis Rue Jemaâ Zitouna", "Tunis 1006", "Tunisia"],
    lat: 36.7985,
    lng: 10.1714,
    ftid: "0x12fd3475e0c3a111:0x4b8e2f90a1c2d301",
    expectedCid: "5444341297773204225",
    placeId: "ChIJ_CafeElAliMedinaTunis01",
    phone: "+216 71 321 927",
    phoneE164: "+21671321927",
    rating: 4.6,
    reviewCount: 1248,
    language: "fr",
    website: "https://cafe-el-ali.tn/",
    menuUrl: "https://cafe-el-ali.tn/menu",
    orderUrls: [
      "https://glovoapp.com/tn/fr/tunis/cafe-el-ali/",
      "https://order.online/store/cafe-el-ali-tunis",
    ],
    description: "Café traditionnel et terrasse culturelle au cœur de la Médina de Tunis.",
    merchantDescription: "Terrasse panoramique avec vue sur la Mosquée Zitouna. Spécialités tunisiennes et pâtisseries.",
    ownerPost: "Nouvelle carte d'hiver! Couscous 34.5 DT · Menu: https://cafe-el-ali.tn/menu · IG @cafeelali.tn",
    socialLinks: {
      instagram: "https://www.instagram.com/cafeelali.tn/",
      tiktok: "https://www.tiktok.com/@cafeelali.tn",
      facebook: "https://www.facebook.com/cafeelalitunis",
    },
    photos: [
      "https://lh5.googleusercontent.com/p/AF1QipCafeElAliHero=w1200-h900-k-no",
      "https://lh3.googleusercontent.com/grass-cs/AF1QipGrassMenuBoard01=w1200",
      "https://lh3.googleusercontent.com/gps-cs-s/AF1QipGpsMenuBoard02=w1200",
      "https://lh4.googleusercontent.com/geougc/AF1QipGeoUgcPhoto03=w1200",
      "https://lh6.googleusercontent.com/proxy/AF1QipProxyPhoto04=w1200",
    ],
    menuPhotos: [
      { url: "https://lh3.googleusercontent.com/grass-cs/AF1QipGrassMenuBoard01=w1200", caption: "Menu", albumTag: "Menu" },
      { url: "https://lh3.googleusercontent.com/gps-cs-s/AF1QipGpsMenuBoard02=w1200", caption: "Carte", albumTag: "Carte" },
    ],
    reviews: [
      "Superbe terrasse dans la médina, excellent thé aux pignons et couscous agneau.",
      "Accueil chaleureux, vue magnifique sur la Zitouna et prix raisonnables.",
    ],
    shortUrl: "https://maps.app.goo.gl/CafeElAli",
  }),
  makeVenue({
    key: "bistro-carthage",
    name: "Bistro Carthage",
    kind: "restaurant",
    categories: ["Mediterranean restaurant", "Bistro"],
    governorate: "Tunis",
    city: "Carthage",
    neighborhood: "Carthage Byrsa",
    address: "12 Avenue Habib Bourguiba, Carthage 2016, Tunis, Tunisia",
    addressLines: ["12 Avenue Habib Bourguiba", "Carthage 2016", "Tunisia"],
    lat: 36.8528,
    lng: 10.3233,
    ftid: "0x12e2b4a1c0020202:0x5a1c3e70b2d4e402",
    expectedCid: "6493133416518968322",
    placeId: "ChIJ_BistroCarthageTunis02",
    phone: "+216 29 445 810",
    phoneE164: "+21629445810",
    rating: 4.5,
    reviewCount: 412,
    language: "fr",
    website: "https://linktr.ee/bistrocarthage",
    menuUrl: "https://bistro-carthage.tn/menu-2026.pdf",
    description: "Restaurant méditerranéen à Carthage Byrsa.",
    socialLinks: {
      instagram: "https://www.instagram.com/bistro_carthage/",
      linkinbio: "https://linktr.ee/bistrocarthage",
      whatsapp: "https://wa.me/21629445810",
    },
    photos: ["https://lh5.googleusercontent.com/p/AF1QipBistroCarthage01=w1200"],
    shortUrl: "https://maps.app.goo.gl/BistroCarthageTN",
  }),
  makeVenue({
    key: "le-pirate-sousse",
    name: "Restaurant Le Pirate",
    kind: "restaurant",
    categories: ["Seafood restaurant", "Tunisian restaurant"],
    governorate: "Sousse",
    city: "Sousse",
    neighborhood: "Corniche Boujaafar",
    address: "Boulevard de la Corniche, Sousse 4000, Tunisia",
    addressLines: ["Boulevard de la Corniche", "Sousse 4000", "Tunisia"],
    lat: 35.8256,
    lng: 10.6369,
    ftid: "0x130275b2d0030303:0x6c2d4f81c3e5f503",
    expectedCid: "7794973948804199683",
    placeId: "ChIJ_LePirateSousse03",
    phone: "+216 73 224 510",
    phoneE164: "+21673224510",
    rating: 4.4,
    reviewCount: 685,
    language: "fr",
    website: "https://le-pirate-sousse.tn/",
    menuUrl: "https://me-qr.com/l/pirate-sousse-menu",
    description: "Spécialités poissons frais et fruits de mer sur la Corniche de Sousse.",
    socialLinks: {
      instagram: "https://www.instagram.com/lepirate.sousse/",
      linkinbio: "https://lnksy.me/lepiratesousse",
    },
    photos: ["https://lh5.googleusercontent.com/p/AF1QipLePirate01=w1200"],
    shortUrl: "https://maps.app.goo.gl/TwoHopPirate",
  }),
  makeVenue({
    key: "patisserie-sfax-elbey",
    name: "Pâtisserie El Bey Sfax",
    kind: "cafe",
    categories: ["Pastry shop", "Tea house", "Cafe"],
    governorate: "Sfax",
    city: "Sfax",
    neighborhood: "Route Gremda",
    address: "Route Gremda Km 2, Sfax 3027, Tunisia",
    addressLines: ["Route Gremda Km 2", "Sfax 3027", "Tunisia"],
    lat: 34.7406,
    lng: 10.7603,
    ftid: "0x13002c83e0040404:0x7d3e5a92d4f6a604",
    expectedCid: "9024750289981711876",
    placeId: "ChIJ_PatisserieElBeySfax04",
    phone: "+216 74 412 890",
    phoneE164: "+21674412890",
    rating: 4.7,
    reviewCount: 530,
    language: "fr",
    website: "https://patisserie-elbey.tn/",
    menuUrl: "https://patisserie-elbey.tn/menu",
    description: "Pâtisserie traditionnelle sfaxienne et salon de thé.",
    socialLinks: {
      instagram: "https://www.instagram.com/patisserie.elbey.sfax/",
      tiktok: "https://www.tiktok.com/@patisserie_sfax_elbey",
      linkinbio: "https://linktr.ee/patisserieelbey",
    },
    photos: ["https://lh5.googleusercontent.com/p/AF1QipElBeySfax01=w1200"],
  }),
  makeVenue({
    key: "dar-zarrouk",
    name: "Dar Zarrouk",
    kind: "restaurant",
    categories: ["Tunisian restaurant", "Fine dining restaurant"],
    governorate: "Tunis",
    city: "Sidi Bou Said",
    neighborhood: "Sidi Bou Saïd",
    address: "Rue Hédi Zarrouk, Sidi Bou Saïd 2026, Tunis, Tunisia",
    addressLines: ["Rue Hédi Zarrouk", "Sidi Bou Saïd 2026", "Tunisia"],
    lat: 36.8687,
    lng: 10.3414,
    ftid: "0x12e2b5c4f0050505:0x2e4f6ba3e5a7b705",
    expectedCid: "3337004200581641989",
    placeId: "ChIJ_DarZarroukSBS05",
    phone: "+216 71 740 591",
    phoneE164: "+21671740591",
    rating: 4.6,
    reviewCount: 910,
    language: "fr",
    website: "https://dar-zarrouk.tn/",
    menuUrl: "https://cdn-menus.tn/dar-zarrouk-carte.pdf",
    description: "Restaurant gastronomique tunisien face au golfe de Tunis.",
    socialLinks: {
      tiktok: "https://www.tiktok.com/@cafe_sidibousaid",
    },
    photos: ["https://lh5.googleusercontent.com/p/AF1QipDarZarrouk01=w1200"],
    shortUrl: "https://share.google/DarZarrouk01",
  }),
  makeVenue({
    key: "cafe-des-nattes-djerba",
    name: "Café Des Nattes",
    kind: "cafe",
    categories: ["Cafe", "Coffee shop"],
    governorate: "Medenine",
    city: "Djerba",
    neighborhood: "Houmt Souk",
    address: "Place du Marché, Houmt Souk, Djerba 4180, Médenine, Tunisia",
    addressLines: ["Place du Marché, Houmt Souk", "Djerba 4180", "Tunisia"],
    lat: 33.8750,
    lng: 10.8575,
    ftid: "0x13aa91d5a0060606:0x3f5a7cb4f6b8c806",
    expectedCid: "4565098288968681478",
    placeId: "ChIJ_CafeDesNattesDjerba06",
    phone: "+216 75 650 312",
    phoneE164: "+21675650312",
    rating: 4.5,
    reviewCount: 340,
    language: "en",
    website: "https://cafe-des-nattes.tn/",
    menuUrl: "https://cafe-des-nattes.tn/carte",
    orderUrls: ["https://www.foodbooking.com/api/fb/_tn_djerba_01"],
    description: "Authentic Djerba coffee house serving Tunisian tea, seafood, and Riz Djerbien.",
    socialLinks: {
      linkinbio: "https://me-qr.com/djerba-nattes-qr",
    },
    photos: ["https://lh5.googleusercontent.com/p/AF1QipCafeNattes01=w1200"],
    shortUrl: "https://g.page/cafe-des-nattes-djerba",
  }),
  makeVenue({
    key: "matam-almedina-kairouan",
    name: "مطعم المدينة",
    kind: "restaurant",
    categories: ["Tunisian restaurant", "مطعم تونسي"],
    governorate: "Kairouan",
    city: "Kairouan",
    neighborhood: "المدينة العتيقة",
    address: "نهج عقبة بن نافع، القيروان 3100، تونس",
    addressLines: ["نهج عقبة بن نافع", "القيروان 3100", "تونس"],
    lat: 35.6781,
    lng: 10.0963,
    ftid: "0x12fd98e6b0070707:0x1a6b8dc5a7c9d907",
    expectedCid: "1903771147557263623",
    placeId: "ChIJ_MatamAlMedinaKairouan07",
    phone: "+216 77 230 410",
    phoneE164: "+21677230410",
    rating: 4.8,
    reviewCount: 295,
    language: "ar",
    website: "https://matam-almedina.tn/",
    menuUrl: "https://matam-almedina.tn/menu",
    description: "أكلات قيروانية تقليدية وكسكسي بالعلوش ومقروض قيرواني.",
    socialLinks: {
      instagram: "https://www.instagram.com/matam_almedina_kairouan/",
    },
    photos: ["https://lh5.googleusercontent.com/p/AF1QipMatamKairouan01=w1200"],
    menuPhotos: [
      { url: "https://lh3.googleusercontent.com/grass-cs/AF1QipKairouanMenuAR=w1200", caption: "قائمة الطعام", albumTag: "Menu" },
    ],
  }),
  makeVenue({
    key: "hotel-hammamet",
    name: "Hotel Hammamet Terrace",
    kind: "restaurant",
    categories: ["Restaurant", "Mediterranean restaurant"],
    governorate: "Nabeul",
    city: "Hammamet",
    neighborhood: "Zone Touristique",
    address: "Avenue des Nations Unies, Hammamet 8050, Nabeul, Tunisia",
    addressLines: ["Avenue des Nations Unies", "Hammamet 8050", "Tunisia"],
    lat: 36.4000,
    lng: 10.6167,
    ftid: "0x12fd61f7c0080808:0x4b7c9ed6b8daea08",
    expectedCid: "5439397095018261000",
    placeId: "ChIJ_HotelHammametTerrace08",
    phone: "+216 72 280 120",
    phoneE164: "+21672280120",
    rating: 4.3,
    reviewCount: 218,
    language: "fr",
    website: "/url?q=https://hotel-hammamet.tn/menu?lang=fr&cat=plats&utm_source=maps&sa=U",
    menuUrl: "https://hotel-hammamet.tn/menu?lang=fr&cat=plats&utm_source=maps",
    description: "Restaurant vue mer à Hammamet avec poissons grillés au poids.",
    socialLinks: {},
    photos: ["https://lh5.googleusercontent.com/p/AF1QipHammamet01=w1200"],
  }),
  makeVenue({
    key: "bizerte-social-cafe",
    name: "Bizerte Social Café",
    kind: "cafe",
    categories: ["Cafe", "Coffee shop"],
    governorate: "Bizerte",
    city: "Bizerte",
    neighborhood: "Vieux Port",
    address: "Quai Tarak Ibn Ziad, Vieux Port, Bizerte 7000, Tunisia",
    addressLines: ["Quai Tarak Ibn Ziad, Vieux Port", "Bizerte 7000", "Tunisia"],
    lat: 37.2744,
    lng: 9.8739,
    ftid: "0x12e312a8d0090909:0x5c8daf07c9ebfb09",
    expectedCid: "6669179071192890121",
    placeId: "ChIJ_BizerteSocialCafe09",
    phone: "+216 72 431 500",
    phoneE164: "+21672431500",
    rating: 4.5,
    reviewCount: 184,
    language: "fr",
    website: "https://www.instagram.com/bizerte_social_cafe/",
    description: "Café artisanal au Vieux Port de Bizerte.",
    socialLinks: {
      instagram: "https://www.instagram.com/bizerte_social_cafe/",
      linkinbio: "https://linktr.ee/bizertesocialcafe",
    },
    photos: [
      "https://lh3.googleusercontent.com/grass-cs/AF1QipBizerteMenuBoard=w1200",
      "https://lh5.googleusercontent.com/p/AF1QipBizerteHero=w1200",
    ],
    menuPhotos: [
      { url: "https://lh3.googleusercontent.com/grass-cs/AF1QipBizerteMenuBoard=w1200", caption: "Menu Café", albumTag: "Menu" },
    ],
  }),
  makeVenue({
    key: "appstate-fallback-cafe",
    name: "AppState Fallback Café",
    kind: "cafe",
    categories: ["Cafe", "Coffee shop"],
    governorate: "Monastir",
    city: "Monastir",
    neighborhood: "Ribat",
    address: "Avenue de la Corniche, Monastir 5000, Tunisia",
    addressLines: ["Avenue de la Corniche", "Monastir 5000", "Tunisia"],
    lat: 35.7643,
    lng: 10.8113,
    ftid: "0x130219b9e00a0a0a:0x6d9eb018dafc0c0a",
    expectedCid: "7898944417254083594",
    placeId: "ChIJ_AppStateFallbackMonastir10",
    phone: "+216 73 461 200",
    phoneE164: "+21673461200",
    rating: 4.2,
    reviewCount: 112,
    language: "fr",
    website: "",
    description: "Café moderne face au Ribat de Monastir.",
    socialLinks: {},
    photos: ["https://lh5.googleusercontent.com/p/AF1QipMonastir01=w1200"],
    mode: "appstate-only",
  }),
  makeVenue({
    key: "og-only-cafe",
    name: "Oasis Café Tozeur",
    kind: "cafe",
    categories: ["Cafe", "Tea house"],
    governorate: "Tozeur",
    city: "Tozeur",
    neighborhood: "Palmeraie",
    address: "Avenue Aboulkacem Chebbi, Tozeur 2200, Tunisia",
    addressLines: ["Avenue Aboulkacem Chebbi", "Tozeur 2200", "Tunisia"],
    lat: 33.9197,
    lng: 8.1335,
    ftid: "0x125701caf00b0b0b:0x2eafc129eb0d1d0b",
    expectedCid: "3364119832450374923",
    placeId: "ChIJ_OasisCafeTozeur11",
    phone: "+216 76 452 100",
    phoneE164: "+21676452100",
    rating: 4.6,
    reviewCount: 164,
    language: "fr",
    website: "",
    description: "Salon de thé dans la palmeraie de Tozeur.",
    socialLinks: {},
    photos: ["https://lh5.googleusercontent.com/p/AF1QipTozeur01=w1200"],
    mode: "og-only",
  }),
  makeVenue({
    key: "grand-palais-ariana",
    name: "Grand Palais Ariana",
    kind: "restaurant",
    categories: ["Pastry shop", "Restaurant", "Tea house"],
    governorate: "Ariana",
    city: "Ennasr",
    neighborhood: "Ennasr 2",
    address: "Avenue Hédi Nouira, Ennasr 2, Ariana 2037, Tunisia",
    addressLines: ["Avenue Hédi Nouira, Ennasr 2", "Ariana 2037", "Tunisia"],
    lat: 36.8625,
    lng: 10.1647,
    ftid: "0x12fd39db000c0c0c:0x3fb0d23afc1e2e0c",
    expectedCid: "4589399171070307852",
    placeId: "ChIJ_GrandPalaisAriana12",
    phone: "+216 70 851 900",
    phoneE164: "+21670851900",
    rating: 4.5,
    reviewCount: 740,
    language: "fr",
    website: "https://grand-palais-ariana.tn/",
    menuUrl: "https://grand-palais-ariana.tn/menu",
    description: "Grand salon de thé et pâtisserie tunisienne à Ennasr.",
    socialLinks: {},
    photos: ["https://lh5.googleusercontent.com/p/AF1QipGrandPalais01=w1200"],
  }),
  makeVenue({
    key: "retry-429-cafe",
    name: "Retry 429 Café",
    kind: "cafe",
    categories: ["Cafe", "Coffee shop"],
    governorate: "Gabes",
    city: "Gabes",
    neighborhood: "Chatt Essalem",
    address: "Avenue Farhat Hached, Gabès 6000, Tunisia",
    addressLines: ["Avenue Farhat Hached", "Gabès 6000", "Tunisia"],
    lat: 33.8815,
    lng: 10.0982,
    ftid: "0x125544ec100d0d0d:0x40c1e34b0d2f3f0d",
    expectedCid: "4666260600415797005",
    placeId: "ChIJ_Retry429Gabes13",
    phone: "+216 75 271 400",
    phoneE164: "+21675271400",
    rating: 4.3,
    reviewCount: 95,
    language: "fr",
    website: "https://gov-retry-429-cafe.tn/",
    menuUrl: "https://gov-retry-429-cafe.tn/menu",
    description: "Café maritime à Gabès (fixture 429->429->200).",
    socialLinks: {},
    photos: ["https://lh5.googleusercontent.com/p/AF1QipGabes01=w1200"],
    mode: "retry-429",
  }),
  makeVenue({
    key: "cafe-mahdia-port",
    name: "Café Mahdia Port",
    kind: "cafe",
    categories: ["Cafe", "Seafood restaurant"],
    governorate: "Mahdia",
    city: "Mahdia",
    neighborhood: "Borj El Ras",
    address: "Route de la Corniche, Mahdia 5100, Tunisia",
    addressLines: ["Route de la Corniche", "Mahdia 5100", "Tunisia"],
    lat: 35.5047,
    lng: 11.0622,
    ftid: "0x130188fd200e0e0e:0x51d2f45c1e30400e",
    expectedCid: "5896043538662047758",
    placeId: "ChIJ_CafeMahdiaPort14",
    phone: "+216 73 691 300",
    phoneE164: "+21673691300",
    rating: 4.6,
    reviewCount: 205,
    language: "fr",
    website: "https://gov-cafe-mahdia-port.tn/",
    menuUrl: "https://gov-cafe-mahdia-port.tn/menu",
    description: "Café du vieux port de Mahdia (fixture consent wall SOCS).",
    socialLinks: {},
    photos: ["https://lh5.googleusercontent.com/p/AF1QipMahdia01=w1200"],
    mode: "consent-wall",
  }),
  makeVenue({
    key: "consent-loop-cafe",
    name: "Consent Loop Café",
    kind: "cafe",
    categories: ["Cafe"],
    governorate: "Kef",
    city: "El Kef",
    neighborhood: "Kasbah",
    address: "Rue de la Kasbah, Le Kef 7100, Tunisia",
    addressLines: ["Rue de la Kasbah", "Le Kef 7100", "Tunisia"],
    lat: 36.1742,
    lng: 8.7049,
    ftid: "0x12e4770e300f0f0f:0x62e3056d2f41510f",
    expectedCid: "7125545001932640527",
    placeId: "ChIJ_ConsentLoopKef15",
    phone: "+216 78 201 600",
    phoneE164: "+21678201600",
    rating: 4.1,
    reviewCount: 44,
    language: "fr",
    website: "",
    description: "Fixture infinite consent loop.",
    socialLinks: {},
    photos: ["https://lh5.googleusercontent.com/p/AF1QipKef01=w1200"],
    mode: "consent-loop",
  }),
  // Additional Grand Tunis & Regional venues for Tier 4 scenarios (Ben Arous, Manouba, Dar El Medina 5-platform, etc.)
  makeVenue({
    key: "cafe-mourouj",
    name: "Café Mourouj",
    kind: "cafe",
    categories: ["Cafe", "Coffee shop"],
    governorate: "Ben Arous",
    city: "El Mourouj",
    neighborhood: "El Mourouj 3",
    address: "Avenue des Martyrs, El Mourouj 2074, Ben Arous, Tunisia",
    addressLines: ["Avenue des Martyrs", "El Mourouj 2074, Ben Arous", "Tunisia"],
    lat: 36.7330,
    lng: 10.2070,
    ftid: "0x12fd35a110101010:0x1122334455667710",
    placeId: "ChIJ_CafeMouroujBenArous16",
    phone: "+216 79 000 104",
    phoneE164: "+21679000104",
    rating: 4.3,
    reviewCount: 150,
    language: "fr",
    website: "",
    description: "Café de quartier à El Mourouj, Ben Arous.",
    socialLinks: {},
    photos: ["https://lh3.googleusercontent.com/grass-cs/AF1QipGrassMenuBoard01=w1200"],
    menuPhotos: [
      { url: "https://lh3.googleusercontent.com/grass-cs/AF1QipGrassMenuBoard01=w1200", caption: "Menu", albumTag: "Menu" },
    ],
  }),
  makeVenue({
    key: "dar-manouba",
    name: "Dar Manouba",
    kind: "restaurant",
    categories: ["Tunisian restaurant"],
    governorate: "Manouba",
    city: "Manouba",
    neighborhood: "Centre Manouba",
    address: "Avenue Habib Bourguiba, Manouba 2010, Tunisia",
    addressLines: ["Avenue Habib Bourguiba", "Manouba 2010", "Tunisia"],
    lat: 36.8080,
    lng: 10.0972,
    ftid: "0x12fd35b220111111:0x1122334455667711",
    placeId: "ChIJ_DarManouba17",
    phone: "+216 71 000 105",
    phoneE164: "+21671000105",
    rating: 4.4,
    reviewCount: 120,
    language: "fr",
    website: "https://gov-dar-manouba.tn/",
    menuUrl: "https://gov-dar-manouba.tn/menu",
    description: "Restaurant familial à La Manouba.",
    socialLinks: {},
    photos: ["https://lh5.googleusercontent.com/p/AF1QipManouba01=w1200"],
  }),
  makeVenue({
    key: "dar-el-medina-5p",
    name: "Dar El Medina",
    kind: "restaurant",
    categories: ["Tunisian restaurant", "Cafe"],
    governorate: "Tunis",
    city: "Tunis",
    neighborhood: "Médina",
    address: "64 Rue Sidi Ben Arous, Médina, Tunis 1006, Tunisia",
    addressLines: ["64 Rue Sidi Ben Arous", "Tunis 1006", "Tunisia"],
    lat: 36.7995,
    lng: 10.1705,
    ftid: "0x12fd34c330121212:0x2233445566778812",
    placeId: "ChIJ_DarElMedina5Platform18",
    phone: "+216 71 555 212",
    phoneE164: "+21671555212",
    rating: 4.8,
    reviewCount: 410,
    language: "fr",
    website: "https://linktr.ee/darelmedina",
    menuUrl: "https://gov-dar-el-medina-5p.tn/menu",
    description: "Table d'hôtes et café traditionnel au cœur de la Médina de Tunis.",
    socialLinks: {
      instagram: "https://www.instagram.com/darelmedina_tn/",
      tiktok: "https://www.tiktok.com/@darelmedina_tn",
      linkinbio: "https://linktr.ee/darelmedina",
      whatsapp: "https://wa.me/21671555212",
    },
    photos: ["https://lh5.googleusercontent.com/p/AF1QipDarElMedina01=w1200"],
    shortUrl: "https://maps.app.goo.gl/DarElMedina5P",
  }),
];

/**
 * Generates 1 deterministic synthetic fixture venue for EVERY ONE of Tunisia's 24 governorates
 * (used by T4-05 Nationwide 24-Governorate Concurrent Batch).
 */
export const ALL_24_GOV_VENUES = TUNISIA_24_GOVERNORATES.map((gov, idx) => {
  const num = idx + 1;
  const hexSuffix = (0x3100000000000000n + BigInt(num) * 0x1001n).toString(16);
  const hexPrefix = (0x12f0000000000000n + BigInt(num) * 0x2002n).toString(16);
  const ftid = `0x${hexPrefix}:0x${hexSuffix}`;
  const slug = gov.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const phoneDigits = `7${String(1000000 + num * 12345).slice(0, 7)}`;
  return makeVenue({
    key: `gov-${slug}`,
    name: `Café ${gov.nameFr} Central`,
    kind: num % 2 === 0 ? "restaurant" : "cafe",
    categories: num % 2 === 0 ? ["Tunisian restaurant"] : ["Cafe", "Tea house"],
    governorate: gov.name,
    city: gov.cities[0].name,
    neighborhood: gov.cities[0].name,
    address: `10 Avenue Habib Bourguiba, ${gov.nameFr}, Tunisia`,
    addressLines: ["10 Avenue Habib Bourguiba", gov.nameFr, "Tunisia"],
    lat: gov.sampleLat,
    lng: gov.sampleLng,
    ftid,
    placeId: `ChIJ_Gov24_${gov.code.replace("-", "")}_${num}`,
    phone: `+216 ${phoneDigits.slice(0, 2)} ${phoneDigits.slice(2, 5)} ${phoneDigits.slice(5)}`,
    phoneE164: `+216${phoneDigits}`,
    rating: Number((4.1 + (num % 8) * 0.1).toFixed(1)),
    reviewCount: 40 + num * 15,
    language: num % 4 === 0 ? "ar" : "fr",
    website: `https://gov-${slug}.tn/`,
    menuUrl: `https://gov-${slug}.tn/menu`,
    description: `Café et restaurant authentique à ${gov.nameFr} (${gov.nameAr}).`,
    socialLinks: {},
    photos: [`https://lh5.googleusercontent.com/p/AF1QipGov${num}=w1200`],
  });
});

/**
 * 4 Anti-Bypass Sentinel Venues (T2-BYP-01..04).
 * Serve `"Sentinel Live Dish"` (9900 millimes) or empty menu at the exact identifiers
 * previously hardcoded in `lib/vitrine-photo-menu.ts` & `lib/vitrine-menu-references.ts`.
 */
export const ANTI_BYPASS_SENTINELS = Object.freeze({
  ojjaMitrou: makeVenue({
    key: "sentinel-ojja-mitrou",
    name: "Ojja Mitrou Sentinel",
    kind: "restaurant",
    categories: ["Tunisian restaurant"],
    governorate: "Tunis",
    city: "Tunis",
    address: "Rue de Marseille, Tunis 1001, Tunisia",
    addressLines: ["Rue de Marseille", "Tunis 1001", "Tunisia"],
    lat: 36.8060,
    lng: 10.1810,
    ftid: "0x12e2b5c56c2d1989:0x7d37d0c921bb28e2",
    expectedCid: "9022909940732995810",
    placeId: "ChIJ_SentinelOjjaMitrou",
    phone: "+216 71 000 901",
    phoneE164: "+21671000901",
    rating: 4.5,
    reviewCount: 100,
    language: "fr",
    website: "https://sentinel-live.tn/",
    menuUrl: "https://sentinel-live.tn/menu",
    description: "Live sentinel menu fixture (anti-bypass).",
    socialLinks: {},
    photos: ["https://lh5.googleusercontent.com/p/AF1QipSentinel01=w1200"],
  }),
  savorinoLaMarsa: makeVenue({
    key: "sentinel-savorino",
    name: "Savorino La Marsa",
    kind: "restaurant",
    categories: ["Italian restaurant", "Pizzeria"],
    governorate: "Tunis",
    city: "La Marsa",
    address: "Avenue Taieb Mhiri, La Marsa 2070, Tunis, Tunisia",
    addressLines: ["Avenue Taieb Mhiri", "La Marsa 2070", "Tunisia"],
    lat: 36.8782,
    lng: 10.3247,
    ftid: "0x12e2b4e57c0f1111:0x47600f69209a144b",
    placeId: "ChIJ_SentinelSavorino",
    phone: "+216 26 667 531",
    phoneE164: "+21626667531",
    rating: 4.5,
    reviewCount: 200,
    language: "fr",
    website: "https://sentinel-live.tn/",
    menuUrl: "https://sentinel-live.tn/menu",
    description: "Live sentinel menu fixture (anti-bypass).",
    socialLinks: {},
    photos: ["https://lh5.googleusercontent.com/p/AF1QipSentinel02=w1200"],
    shortUrl: "https://maps.app.goo.gl/sS3Pm8eEubpYy5uW9",
  }),
  laCojina: makeVenue({
    key: "sentinel-la-cojina",
    name: "La Cojina",
    kind: "restaurant",
    categories: ["Seafood restaurant"],
    governorate: "Tunis",
    city: "La Goulette",
    address: "Avenue Franklin Roosevelt, La Goulette 2060, Tunis, Tunisia",
    addressLines: ["Avenue Franklin Roosevelt", "La Goulette 2060", "Tunisia"],
    lat: 36.8181,
    lng: 10.3050,
    ftid: "0x12fd34a1b2c3d4e5:0x6ae67a7671bc3e5",
    placeId: "ChIJ_SentinelLaCojina",
    phone: "+216 71 000 903",
    phoneE164: "+21671000903",
    rating: 4.4,
    reviewCount: 150,
    language: "fr",
    website: "https://sentinel-live.tn/",
    menuUrl: "https://sentinel-live.tn/menu",
    description: "Live sentinel menu fixture (anti-bypass).",
    socialLinks: {},
    photos: ["https://lh5.googleusercontent.com/p/AF1QipSentinel03=w1200"],
    shortUrl: "https://maps.app.goo.gl/Tb34ZLokzdBrt5CN6",
  }),
  kanoos: makeVenue({
    key: "sentinel-kanoos",
    name: "KANO'OS PIZZA MOUROUJ 6",
    kind: "restaurant",
    categories: ["Pizzeria"],
    governorate: "Ben Arous",
    city: "El Mourouj",
    address: "El Mourouj 6, Ben Arous 2074, Tunisia",
    addressLines: ["El Mourouj 6", "Ben Arous 2074", "Tunisia"],
    lat: 36.7175,
    lng: 10.2205,
    ftid: "0x12fd34b2c3d4e5f6:0xcf49b4abe34a9c10",
    placeId: "ChIJ_SentinelKanoos",
    phone: "+216 79 000 904",
    phoneE164: "+21679000904",
    rating: 4.2,
    reviewCount: 80,
    language: "fr",
    website: "https://sentinel-empty.tn/",
    menuUrl: "https://sentinel-empty.tn/menu",
    description: "Empty sentinel menu fixture (anti-bypass).",
    socialLinks: {},
    photos: ["https://lh5.googleusercontent.com/p/AF1QipSentinel04=w1200"],
    shortUrl: "https://maps.app.goo.gl/v3wukDKoNuVbumUD7",
  }),
  zitWZitoon: makeVenue({
    key: "sentinel-zit-w-zitoon",
    name: "Zit w Zitoon",
    kind: "restaurant",
    categories: ["Tunisian restaurant"],
    governorate: "Tunis",
    city: "Tunis",
    address: "Les Berges du Lac, Tunis 1053, Tunisia",
    addressLines: ["Les Berges du Lac", "Tunis 1053", "Tunisia"],
    lat: 36.8350,
    lng: 10.2330,
    ftid: "0x12fd34c3d4e5f607:0xf86767777b1d6938",
    placeId: "ChIJ_SentinelZitWZitoon",
    phone: "+216 71 000 905",
    phoneE164: "+21671000905",
    rating: 4.3,
    reviewCount: 90,
    language: "fr",
    website: "https://sentinel-empty.tn/",
    menuUrl: "https://sentinel-empty.tn/menu",
    description: "Empty sentinel menu fixture (anti-bypass).",
    socialLinks: {},
    photos: ["https://lh5.googleusercontent.com/p/AF1QipSentinel05=w1200"],
    shortUrl: "https://maps.app.goo.gl/fGzBi6KDHVRtqg7e8",
  }),
});

export const ALL_FIXTURE_VENUES = [
  ...CORE_FIXTURE_VENUES,
  ...ALL_24_GOV_VENUES,
  ...Object.values(ANTI_BYPASS_SENTINELS),
];

/**
 * Constructs an authentic Google Maps `/maps/preview/place` nested array (`root[6]`)
 * with all verified indices:
 *  [2],[4],[7],[9],[10],[11],[13],[14],[18],[32],[34],[37],[38],[39],[51],[72],[75],[78],[82],[122],[154],[175],[178],[183],[190],[203].
 */
export function buildPlaceArray(venue) {
  const place = new Array(204).fill(null);

  place[2] = venue.addressLines || [venue.address];

  place[4] = new Array(9).fill(null);
  place[4][7] = venue.rating ?? 4.5;
  place[4][8] = venue.reviewCount ?? 100;

  if (venue.website) {
    let displayHost = venue.website;
    try {
      const target = venue.website.startsWith("/url?q=")
        ? new URL(venue.website.slice(7).split("&")[0])
        : new URL(venue.website);
      displayHost = target.hostname;
    } catch {
      displayHost = venue.website;
    }
    place[7] = [venue.website, displayHost];
  }

  place[9] = [null, null, venue.lat, venue.lng];
  place[10] = venue.ftid;
  place[11] = venue.name;
  place[13] = venue.categories || (venue.kind === "cafe" ? ["Cafe"] : ["Restaurant"]);
  place[14] = venue.neighborhood || venue.city;
  place[18] = `${venue.name}, ${venue.address}`;

  if (venue.description) {
    place[32] = [null, [null, venue.description]];
  }

  place[34] = [
    null,
    [
      ["Monday", ["08:00–23:00"]],
      ["Tuesday", ["08:00–23:00"]],
      ["Wednesday", ["08:00–23:00"]],
      ["Thursday", ["08:00–23:00"]],
      ["Friday", ["08:00–23:30"]],
      ["Saturday", ["08:00–23:30"]],
      ["Sunday", ["09:00–22:00"]],
    ],
  ];

  const makePhotoRow = (url, caption = venue.name, albumTag = "Photos") => {
    const row = new Array(21).fill(null);
    row[6] = [url, caption];
    row[20] = albumTag;
    return row;
  };

  const photoRows = (venue.photos || []).map((u) => makePhotoRow(u, venue.name, "Photos"));
  place[37] = [photoRows, Math.max(photoRows.length, 12)];

  if (venue.menuUrl) {
    let menuHost = venue.menuUrl;
    try {
      menuHost = new URL(venue.menuUrl).hostname;
    } catch {
      // keep raw
    }
    place[38] = [venue.menuUrl, menuHost];
  }

  place[39] = venue.address;

  const menuPhotoRows = (venue.menuPhotos || []).map((m) =>
    makePhotoRow(m.url, m.caption || "Menu", m.albumTag || "Menu"),
  );
  if (menuPhotoRows.length > 0) {
    place[51] = [menuPhotoRows];
  }

  if (photoRows.length > 0) {
    place[72] = [[photoRows[0]]];
  }

  if (venue.orderUrls && venue.orderUrls.length > 0) {
    const makeProvider = (u) => [null, [null, null, [u]]];
    const preferred = [makeProvider(venue.orderUrls[0])];
    const fallback = venue.orderUrls.slice(1).map(makeProvider);
    place[75] = [
      [
        [null, null, fallback.length > 0 ? fallback : preferred],
        [null, null, preferred],
      ],
    ];
  }

  place[78] = venue.placeId;
  place[82] = [`Q5XC+CQ ${venue.city}`];

  if (venue.ownerPost) {
    place[122] = [
      null,
      [
        [
          `post_${venue.key}`,
          venue.ownerPost,
          ["Voir le menu", venue.menuUrl || venue.website || ""],
          [1732500000],
          [[venue.photos?.[0] || "https://lh5.googleusercontent.com/p/AF1QipPost1=w1200"]],
        ],
      ],
    ];
  }

  if (venue.merchantDescription) {
    place[154] = [[venue.merchantDescription]];
  }

  const reviewRows = (venue.reviews || ["Très bon café tunisien."]).map((text) => {
    const inner = new Array(16).fill(null);
    inner[0] = [5];
    inner[2] = venue.menuPhotos?.length
      ? [[null, [null, null, null, null, null, null, [venue.menuPhotos[0].url]]]]
      : [];
    inner[15] = [[text]];
    return [[null, null, inner]];
  });
  const p175 = new Array(10).fill(null);
  p175[9] = [[reviewRows]];
  place[175] = p175;

  if (venue.phone) {
    place[178] = [[venue.phone, `tel:${venue.phoneE164 || venue.phone.replace(/\s+/g, "")}`, null, venue.phoneE164 || venue.phone]];
  }

  place[183] = [null, [venue.addressLines?.[0] || venue.address, venue.neighborhood || venue.city, venue.city, "1006", venue.governorate, "TN"]];

  const socialEntries = [];
  if (venue.socialLinks?.instagram) socialEntries.push([venue.socialLinks.instagram, "Instagram"]);
  if (venue.socialLinks?.tiktok) socialEntries.push([venue.socialLinks.tiktok, "TikTok"]);
  if (venue.socialLinks?.facebook) socialEntries.push([venue.socialLinks.facebook, "Facebook"]);
  if (socialEntries.length > 0) {
    place[190] = [[socialEntries]];
  }

  place[203] = [
    [
      ["Monday", 1, [2026, 11, 30], [["08:00–23:00", [[8, 0], [23, 0]]]], 0, 1],
      ["Tuesday", 2, [2026, 12, 1], [["08:00–23:00", [[8, 0], [23, 0]]]], 0, 1],
      ["Wednesday", 3, [2026, 12, 2], [["08:00–23:00", [[8, 0], [23, 0]]]], 0, 1],
      ["Thursday", 4, [2026, 12, 3], [["08:00–23:00", [[8, 0], [23, 0]]]], 0, 1],
      ["Friday", 5, [2026, 12, 4], [["08:00–23:30", [[8, 0], [23, 30]]]], 0, 1],
      ["Saturday", 6, [2026, 12, 5], [["08:00–23:30", [[8, 0], [23, 30]]]], 0, 1],
      ["Sunday", 7, [2026, 12, 6], [["09:00–22:00", [[9, 0], [22, 0]]]], 0, 1],
    ],
  ];

  return place;
}

/**
 * Wraps `place` into the `/maps/preview/place` `)]}'\n` JSON wire payload.
 */
export function buildPlacePbResponse(venue) {
  const root = [null, null, null, null, null, null, buildPlaceArray(venue)];
  return `)]}'\n${JSON.stringify(root)}`;
}

/**
 * Builds a `/maps/preview/search` `)]}'\n` wire payload containing one or more venues.
 */
export function buildSearchPbResponse(venues) {
  const rows = [[null, "header-row"]];
  for (const v of venues) {
    const row = new Array(15).fill(null);
    row[14] = buildPlaceArray(v);
    rows.push(row);
  }
  const root = [[null, rows]];
  return `)]}'\n${JSON.stringify(root)}`;
}
