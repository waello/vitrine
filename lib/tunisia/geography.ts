import { normalizeMultilingualText } from "./normalize";

export type BoundingBox = readonly [
  minLng: number,
  minLat: number,
  maxLng: number,
  maxLat: number,
];

export interface CityEntry {
  readonly name: string;
  readonly nameFr: string;
  readonly nameAr: string;
  readonly aliases: readonly string[];
  readonly lat?: number;
  readonly lng?: number;
  readonly radiusKm?: number;
  readonly indexOnlyAliases?: boolean;
}

export interface GovernorateEntry {
  readonly code: string;
  readonly name: string;
  readonly nameFr: string;
  readonly nameAr: string;
  readonly bbox: BoundingBox;
  readonly center: readonly [lng: number, lat: number];
  readonly aliases: readonly string[];
  readonly cities: readonly CityEntry[];
}

export interface TunisiaLocationInput {
  address?: string;
  text?: string;
  latitude?: number;
  longitude?: number;
}

export interface TunisiaLocationResult {
  governorate: string | null;
  city: string | null;
  inTunisia: boolean;
}

export const TUNISIA_BBOX: BoundingBox = [7.5, 30.2, 11.6, 37.6];

export const TUNISIA_GOVERNORATES: readonly GovernorateEntry[] = [
  {
    code: "TN-11",
    name: "Tunis",
    nameFr: "Tunis",
    nameAr: "تونس",
    bbox: [10.04, 36.73, 10.36, 36.93],
    center: [10.1815, 36.8065],
    aliases: ["tunis", "تونس", "grand tunis", "tunis centre"],
    cities: [
      { name: "Tunis", nameFr: "Tunis", nameAr: "تونس", aliases: ["tunis", "تونس", "tunis centre", "centre ville tunis"], lat: 36.8065, lng: 10.1815, radiusKm: 3.0 },
      { name: "La Marsa", nameFr: "La Marsa", nameAr: "المرسى", aliases: ["la marsa", "marsa", "المرسى", "مرسى"], lat: 36.8780, lng: 10.3250, radiusKm: 3.5 },
      { name: "Carthage", nameFr: "Carthage", nameAr: "قرطاج", aliases: ["carthage", "قرطاج", "carthage hannibal", "carthage byrsa", "carthage salambo", "salambo", "salammbo"], lat: 36.8530, lng: 10.3230, radiusKm: 2.5 },
      { name: "Sidi Bou Saïd", nameFr: "Sidi Bou Saïd", nameAr: "سيدي بوسعيد", aliases: ["sidi bou said", "sidi bousaid", "سيدي بوسعيد", "سيدي بو سعيد"], lat: 36.8690, lng: 10.3410, radiusKm: 1.8 },
      { name: "La Goulette", nameFr: "La Goulette", nameAr: "حلق الوادي", aliases: ["la goulette", "goulette", "halq el oued", "حلق الوادي"], lat: 36.8180, lng: 10.3050, radiusKm: 2.5 },
      { name: "Le Kram", nameFr: "Le Kram", nameAr: "الكرم", aliases: ["le kram", "kram", "الكرم"], lat: 36.8350, lng: 10.3180, radiusKm: 2.2 },
      { name: "Le Bardo", nameFr: "Le Bardo", nameAr: "باردو", aliases: ["le bardo", "bardo", "باردو"], lat: 36.8090, lng: 10.1410, radiusKm: 2.5 },
      { name: "Gammarth", nameFr: "Gammarth", nameAr: "قمرت", aliases: ["gammarth", "gamarth", "قمرت"], lat: 36.9150, lng: 10.2900, radiusKm: 3.5 },
      { name: "Les Berges du Lac", nameFr: "Les Berges du Lac", nameAr: "البحيرة", aliases: ["les berges du lac", "berges du lac", "lac 1", "lac 2", "lac 0", "el bouhaira", "البحيرة", "ضفاف البحيرة"], lat: 36.8350, lng: 10.2350, radiusKm: 3.2 },
      { name: "El Menzah", nameFr: "El Menzah", nameAr: "المنزه", aliases: ["el menzah", "menzah", "el menzah 1", "el menzah 4", "el menzah 9", "menzah 1", "menzah 4", "menzah 9", "المنزه", "المنزه 1", "المنزه 4", "المنزه 9"], lat: 36.8380, lng: 10.1760, radiusKm: 2.2 },
      { name: "El Manar", nameFr: "El Manar", nameAr: "المنار", aliases: ["el manar", "manar", "manar 1", "manar 2", "المنار"], lat: 36.8340, lng: 10.1510, radiusKm: 2.2 },
      { name: "Mutuelleville", nameFr: "Mutuelleville", nameAr: "ميتيال فيل", aliases: ["mutuelleville", "ميتيال فيل"], lat: 36.8260, lng: 10.1730, radiusKm: 1.8 },
      { name: "Lafayette", nameFr: "Lafayette", nameAr: "لافايات", aliases: ["lafayette", "لافايات"], lat: 36.8140, lng: 10.1810, radiusKm: 1.5 },
      { name: "Montplaisir", nameFr: "Montplaisir", nameAr: "مونبليزير", aliases: ["montplaisir", "مونبليزير"], lat: 36.8170, lng: 10.1930, radiusKm: 1.5 },
      { name: "Centre Urbain Nord", nameFr: "Centre Urbain Nord", nameAr: "المركز العمراني الشمالي", aliases: ["centre urbain nord", "المركز العمراني الشمالي"], lat: 36.8460, lng: 10.1960, radiusKm: 1.8 },
      { name: "Aïn Zaghouan", nameFr: "Aïn Zaghouan", nameAr: "عين زغوان", aliases: ["ain zaghouan", "ain zaghouan nord", "ain zaghouan sud", "عين زغوان"], lat: 36.8580, lng: 10.2760, radiusKm: 2.5 },
      { name: "L'Aouina", nameFr: "L'Aouina", nameAr: "العوينة", aliases: ["l'aouina", "aouina", "el aouina", "العوينة"], lat: 36.8540, lng: 10.2540, radiusKm: 2.5 },
      { name: "Médina de Tunis", nameFr: "Médina de Tunis", nameAr: "المدينة العتيقة تونس", aliases: ["medina de tunis", "la medina de tunis", "المدينة العتيقة تونس", "المدينة العتيقة بتونس"], lat: 36.7985, lng: 10.1710, radiusKm: 1.4 },
      { name: "Bab El Bhar", nameFr: "Bab El Bhar", nameAr: "باب البحر", aliases: ["bab el bhar", "bab bhar", "باب البحر"] },
      { name: "Bab Souika", nameFr: "Bab Souika", nameAr: "باب سويقة", aliases: ["bab souika", "باب سويقة"] },
      { name: "Sidi Hassine", nameFr: "Sidi Hassine", nameAr: "سيدي حسين", aliases: ["sidi hassine", "sidi hssine", "سيدي حسين"] },
      { name: "El Omrane", nameFr: "El Omrane", nameAr: "العمران", aliases: ["el omrane", "omrane", "el omrane superieur", "العمران"] },
      { name: "Ezzouhour", nameFr: "Ezzouhour", nameAr: "الزهور", aliases: ["ezzouhour", "ez zouhour", "الزهور"] },
      { name: "El Ouardia", nameFr: "El Ouardia", nameAr: "الوردية", aliases: ["el ouardia", "ouardia", "الوردية"] },
      { name: "El Kabaria", nameFr: "El Kabaria", nameAr: "الكبارية", aliases: ["el kabaria", "kabaria", "الكبارية"] },
    ],
  },
  {
    code: "TN-12",
    name: "Ariana",
    nameFr: "Ariana",
    nameAr: "أريانة",
    bbox: [10.02, 36.82, 10.31, 37.16],
    center: [10.1934, 36.8625],
    aliases: ["ariana", "l'ariana", "أريانة", "اريانة"],
    cities: [
      { name: "Ariana", nameFr: "Ariana", nameAr: "أريانة", aliases: ["ariana", "ariana ville", "l'ariana", "أريانة"], lat: 36.8625, lng: 10.1934, radiusKm: 3.0 },
      { name: "El Menzah", nameFr: "El Menzah", nameAr: "المنزه", aliases: ["el menzah 5", "el menzah 6", "el menzah 7", "el menzah 8", "menzah 5", "menzah 6", "menzah 7", "menzah 8", "المنزه 5", "المنزه 6", "المنزه 7", "المنزه 8"], lat: 36.8500, lng: 10.1720, radiusKm: 2.0, indexOnlyAliases: true },
      { name: "La Soukra", nameFr: "La Soukra", nameAr: "سكرة", aliases: ["la soukra", "soukra", "سكرة"], lat: 36.8830, lng: 10.2460, radiusKm: 3.5 },
      { name: "Ennasr", nameFr: "Ennasr", nameAr: "النصر", aliases: ["ennasr", "ennasr 1", "ennasr 2", "en nasr", "naser", "nasser", "cite ennasr", "النصر", "حي النصر"], lat: 36.8620, lng: 10.1650, radiusKm: 2.5 },
      { name: "Raoued", nameFr: "Raoued", nameAr: "رواد", aliases: ["raoued", "rawed", "رواد"], lat: 36.9530, lng: 10.1920, radiusKm: 5.0 },
      { name: "Mnihla", nameFr: "Mnihla", nameAr: "المنيهلة", aliases: ["mnihla", "المنيهلة"], lat: 36.8540, lng: 10.1190, radiusKm: 3.0 },
      { name: "Kalâat El Andalous", nameFr: "Kalâat El Andalous", nameAr: "قلعة الأندلس", aliases: ["kalaat el andalous", "kalaat andalous", "قلعة الأندلس"], lat: 37.0630, lng: 10.1180, radiusKm: 8.0 },
      { name: "Sidi Thabet", nameFr: "Sidi Thabet", nameAr: "سيدي ثابت", aliases: ["sidi thabet", "سيدي ثابت"], lat: 36.9080, lng: 10.0430, radiusKm: 6.0 },
      { name: "Ettadhamen", nameFr: "Ettadhamen", nameAr: "التضامن", aliases: ["ettadhamen", "tadhamen", "التضامن"], lat: 36.8320, lng: 10.1040, radiusKm: 2.2 },
      { name: "Chotrana", nameFr: "Chotrana", nameAr: "شطرانة", aliases: ["chotrana", "chotrana 1", "chotrana 2", "شطرانة"], lat: 36.8890, lng: 10.2180, radiusKm: 2.5 },
      { name: "Borj Louzir", nameFr: "Borj Louzir", nameAr: "برج الوزير", aliases: ["borj louzir", "برج الوزير"], lat: 36.8680, lng: 10.2140, radiusKm: 2.0 },
      { name: "El Ghazela", nameFr: "El Ghazela", nameAr: "الغزالة", aliases: ["el ghazela", "ghazela", "cite el ghazela", "الغزالة"], lat: 36.8940, lng: 10.1880, radiusKm: 2.5 },
      { name: "Riadh El Andalous", nameFr: "Riadh El Andalous", nameAr: "رياض الأندلس", aliases: ["riadh el andalous", "riadh andalous", "رياض الأندلس"] },
    ],
  },
  {
    code: "TN-13",
    name: "Ben Arous",
    nameFr: "Ben Arous",
    nameAr: "بن عروس",
    bbox: [10.11, 36.53, 10.42, 36.79],
    center: [10.2283, 36.7531],
    aliases: ["ben arous", "benarous", "بن عروس"],
    cities: [
      { name: "Ben Arous", nameFr: "Ben Arous", nameAr: "بن عروس", aliases: ["ben arous", "benarous", "بن عروس"], lat: 36.7531, lng: 10.2283, radiusKm: 3.0 },
      { name: "El Mourouj", nameFr: "El Mourouj", nameAr: "المروج", aliases: ["el mourouj", "mourouj", "el mourouj 1", "el mourouj 2", "el mourouj 3", "el mourouj 4", "el mourouj 5", "el mourouj 6", "المروج"], lat: 36.7270, lng: 10.2100, radiusKm: 3.5 },
      { name: "Ezzahra", nameFr: "Ezzahra", nameAr: "الزهراء", aliases: ["ezzahra", "ez zahra", "zahra", "الزهراء"], lat: 36.7440, lng: 10.3080, radiusKm: 2.5 },
      { name: "Radès", nameFr: "Radès", nameAr: "رادس", aliases: ["rades", "رادس"], lat: 36.7680, lng: 10.2750, radiusKm: 3.0 },
      { name: "Mégrine", nameFr: "Mégrine", nameAr: "مقرين", aliases: ["megrine", "مقرين"], lat: 36.7700, lng: 10.2360, radiusKm: 2.5 },
      { name: "Hammam Lif", nameFr: "Hammam Lif", nameAr: "حمام الأنف", aliases: ["hammam lif", "hammam-lif", "hammamlif", "hlif", "حمام الأنف", "حمام الانف"], lat: 36.7310, lng: 10.3350, radiusKm: 2.5 },
      { name: "Hammam Chott", nameFr: "Hammam Chott", nameAr: "حمام الشط", aliases: ["hammam chott", "hammam-chott", "حمام الشط"], lat: 36.7220, lng: 10.3620, radiusKm: 3.0 },
      { name: "Boumhel El Bassatine", nameFr: "Boumhel El Bassatine", nameAr: "بومهل البساتين", aliases: ["boumhel el bassatine", "boumhel", "boumhal", "boumehal", "بومهل البساتين", "بومهل"], lat: 36.7250, lng: 10.3050, radiusKm: 2.8 },
      { name: "Fouchana", nameFr: "Fouchana", nameAr: "فوشانة", aliases: ["fouchana", "fouchena", "el mghira", "فوشانة"], lat: 36.7010, lng: 10.1710, radiusKm: 4.0 },
      { name: "Mohamedia", nameFr: "Mohamedia", nameAr: "المحمدية", aliases: ["mohamedia", "mohammedia", "المحمدية"], lat: 36.6740, lng: 10.1560, radiusKm: 4.5 },
      { name: "Mornag", nameFr: "Mornag", nameAr: "مرناق", aliases: ["mornag", "مرناق"], lat: 36.6800, lng: 10.2920, radiusKm: 6.0 },
      { name: "Nouvelle Médina", nameFr: "Nouvelle Médina", nameAr: "المدينة الجديدة", aliases: ["nouvelle medina", "medina jedida", "المدينة الجديدة"], lat: 36.7420, lng: 10.2580, radiusKm: 2.2 },
      { name: "Borj Cédria", nameFr: "Borj Cédria", nameAr: "برج السدرية", aliases: ["borj cedria", "bordj cedria", "برج السدرية"], lat: 36.7040, lng: 10.3910, radiusKm: 3.5 },
    ],
  },
  {
    code: "TN-14",
    name: "Manouba",
    nameFr: "Manouba",
    nameAr: "منوبة",
    bbox: [9.56, 36.60, 10.14, 37.02],
    center: [10.0956, 36.8080],
    aliases: ["manouba", "la manouba", "منوبة"],
    cities: [
      { name: "Manouba", nameFr: "Manouba", nameAr: "منوبة", aliases: ["manouba", "la manouba", "منوبة"], lat: 36.8080, lng: 10.0956, radiusKm: 3.0 },
      { name: "Den Den", nameFr: "Den Den", nameAr: "دندان", aliases: ["den den", "denden", "دندان"], lat: 36.8080, lng: 10.1100, radiusKm: 2.0 },
      { name: "Oued Ellil", nameFr: "Oued Ellil", nameAr: "وادي الليل", aliases: ["oued ellil", "wed ellil", "oued lil", "وادي الليل"], lat: 36.8340, lng: 10.0410, radiusKm: 4.0 },
      { name: "Douar Hicher", nameFr: "Douar Hicher", nameAr: "دوار هيشر", aliases: ["douar hicher", "دوار هيشر"], lat: 36.8240, lng: 10.0950, radiusKm: 2.5 },
      { name: "Mornaguia", nameFr: "Mornaguia", nameAr: "المرناقية", aliases: ["mornaguia", "المرناقية"], lat: 36.7580, lng: 10.0170, radiusKm: 6.0 },
      { name: "Tebourba", nameFr: "Tebourba", nameAr: "طبربة", aliases: ["tebourba", "طبربة"], lat: 36.8290, lng: 9.8410, radiusKm: 8.0 },
      { name: "Djedeida", nameFr: "Djedeida", nameAr: "الجديدة", aliases: ["djedeida", "jedaida", "jedeida", "الجديدة"], lat: 36.8470, lng: 9.9410, radiusKm: 6.0 },
      { name: "El Battan", nameFr: "El Battan", nameAr: "البطان", aliases: ["el battan", "battan", "البطان"] },
      { name: "Borj El Amri", nameFr: "Borj El Amri", nameAr: "برج العامري", aliases: ["borj el amri", "برج العامري"] },
    ],
  },
  {
    code: "TN-21",
    name: "Nabeul",
    nameFr: "Nabeul",
    nameAr: "نابل",
    bbox: [10.37, 36.35, 11.15, 37.10],
    center: [10.7376, 36.4561],
    aliases: ["nabeul", "نابل", "cap bon", "الوطن القبلي"],
    cities: [
      { name: "Nabeul", nameFr: "Nabeul", nameAr: "نابل", aliases: ["nabeul", "نابل"], lat: 36.4561, lng: 10.7376, radiusKm: 8.0 },
      { name: "Hammamet", nameFr: "Hammamet", nameAr: "الحمامات", aliases: ["hammamet", "hammamet nord", "hammamet sud", "الحمامات"], lat: 36.4000, lng: 10.6167, radiusKm: 8.0 },
      { name: "Yasmine Hammamet", nameFr: "Yasmine Hammamet", nameAr: "ياسمين الحمامات", aliases: ["yasmine hammamet", "jasmin hammamet", "ياسمين الحمامات"], lat: 36.3740, lng: 10.5380, radiusKm: 5.0 },
      { name: "Kélibia", nameFr: "Kélibia", nameAr: "قليبية", aliases: ["kelibia", "قليبية"], lat: 36.8475, lng: 11.0939, radiusKm: 10.0 },
      { name: "Korba", nameFr: "Korba", nameAr: "قربة", aliases: ["korba", "قربة"], lat: 36.5786, lng: 10.8586, radiusKm: 8.0 },
      { name: "Grombalia", nameFr: "Grombalia", nameAr: "قرمبالية", aliases: ["grombalia", "قرمبالية"], lat: 36.6000, lng: 10.5000, radiusKm: 8.0 },
      { name: "Soliman", nameFr: "Soliman", nameAr: "سليمان", aliases: ["soliman", "سليمان"], lat: 36.6964, lng: 10.4917, radiusKm: 8.0 },
      { name: "Menzel Temime", nameFr: "Menzel Temime", nameAr: "منزل تميم", aliases: ["menzel temime", "منزل تميم"], lat: 36.7833, lng: 10.9875, radiusKm: 9.0 },
      { name: "Beni Khiar", nameFr: "Beni Khiar", nameAr: "بني خيار", aliases: ["beni khiar", "بني خيار"] },
      { name: "Béni Khalled", nameFr: "Béni Khalled", nameAr: "بني خلاد", aliases: ["beni khalled", "بني خلاد"] },
      { name: "Dar Chaâbane", nameFr: "Dar Chaâbane", nameAr: "دار شعبان", aliases: ["dar chaabane", "dar chaabane el fehri", "دار شعبان"] },
      { name: "El Haouaria", nameFr: "El Haouaria", nameAr: "الهوارية", aliases: ["el haouaria", "haouaria", "الهوارية"] },
      { name: "Menzel Bouzelfa", nameFr: "Menzel Bouzelfa", nameAr: "منزل بوزلفة", aliases: ["menzel bouzelfa", "منزل بوزلفة"] },
      { name: "Takelsa", nameFr: "Takelsa", nameAr: "تاكلسة", aliases: ["takelsa", "تاكلسة"] },
      { name: "Bou Argoub", nameFr: "Bou Argoub", nameAr: "بوعرقوب", aliases: ["bou argoub", "bouargoub", "بوعرقوب"] },
    ],
  },
  {
    code: "TN-22",
    name: "Zaghouan",
    nameFr: "Zaghouan",
    nameAr: "زغوان",
    bbox: [9.65, 36.02, 10.42, 36.60],
    center: [10.1429, 36.4029],
    aliases: ["zaghouan", "زغوان"],
    cities: [
      { name: "Zaghouan", nameFr: "Zaghouan", nameAr: "زغوان", aliases: ["zaghouan", "زغوان"], lat: 36.4029, lng: 10.1429, radiusKm: 10.0 },
      { name: "El Fahs", nameFr: "El Fahs", nameAr: "الفحص", aliases: ["el fahs", "fahs", "الفحص"], lat: 36.3742, lng: 9.9065, radiusKm: 10.0 },
      { name: "Zriba", nameFr: "Zriba", nameAr: "الزريبة", aliases: ["zriba", "hammam zriba", "الزريبة"] },
      { name: "Nadhour", nameFr: "Nadhour", nameAr: "الناظور", aliases: ["nadhour", "الناظور"] },
      { name: "Bir Mcherga", nameFr: "Bir Mcherga", nameAr: "بئر مشارقة", aliases: ["bir mcherga", "بئر مشارقة"] },
      { name: "Saouaf", nameFr: "Saouaf", nameAr: "صواف", aliases: ["saouaf", "صواف"] },
    ],
  },
  {
    code: "TN-23",
    name: "Bizerte",
    nameFr: "Bizerte",
    nameAr: "بنزرت",
    bbox: [9.09, 36.75, 10.25, 37.55],
    center: [9.8739, 37.2744],
    aliases: ["bizerte", "bizerta", "بنزرت"],
    cities: [
      { name: "Bizerte", nameFr: "Bizerte", nameAr: "بنزرت", aliases: ["bizerte", "bizerta", "بنزرت"], lat: 37.2744, lng: 9.8739, radiusKm: 10.0 },
      { name: "Menzel Bourguiba", nameFr: "Menzel Bourguiba", nameAr: "منزل بورقيبة", aliases: ["menzel bourguiba", "منزل بورقيبة"], lat: 37.1537, lng: 9.7859, radiusKm: 8.0 },
      { name: "Mateur", nameFr: "Mateur", nameAr: "ماطر", aliases: ["mateur", "ماطر"], lat: 37.0405, lng: 9.6656, radiusKm: 10.0 },
      { name: "Ras Jebel", nameFr: "Ras Jebel", nameAr: "رأس الجبل", aliases: ["ras jebel", "ras djebel", "رأس الجبل"], lat: 37.2150, lng: 10.1200, radiusKm: 7.0 },
      { name: "Raf Raf", nameFr: "Raf Raf", nameAr: "رفراف", aliases: ["raf raf", "rafraf", "رفراف"], lat: 37.1900, lng: 10.1830, radiusKm: 5.0 },
      { name: "Ghar El Melh", nameFr: "Ghar El Melh", nameAr: "غار الملح", aliases: ["ghar el melh", "غار الملح"], lat: 37.1690, lng: 10.1900, radiusKm: 6.0 },
      { name: "Menzel Jemil", nameFr: "Menzel Jemil", nameAr: "منزل جميل", aliases: ["menzel jemil", "منزل جميل"] },
      { name: "Zarzouna", nameFr: "Zarzouna", nameAr: "جرزونة", aliases: ["zarzouna", "جرزونة"] },
      { name: "Sejnane", nameFr: "Sejnane", nameAr: "سجنان", aliases: ["sejnane", "سجنان"] },
      { name: "Utique", nameFr: "Utique", nameAr: "أوتيك", aliases: ["utique", "أوتيك"] },
      { name: "Metline", nameFr: "Metline", nameAr: "الماتلين", aliases: ["metline", "الماتلين"] },
    ],
  },
  {
    code: "TN-31",
    name: "Béja",
    nameFr: "Béja",
    nameAr: "باجة",
    bbox: [8.95, 36.37, 9.85, 37.15],
    center: [9.1817, 36.7256],
    aliases: ["beja", "باجة"],
    cities: [
      { name: "Béja", nameFr: "Béja", nameAr: "باجة", aliases: ["beja", "باجة"], lat: 36.7256, lng: 9.1817, radiusKm: 12.0 },
      { name: "Medjez El Bab", nameFr: "Medjez El Bab", nameAr: "مجاز الباب", aliases: ["medjez el bab", "mejez el bab", "مجاز الباب"], lat: 36.6496, lng: 9.6123, radiusKm: 10.0 },
      { name: "Testour", nameFr: "Testour", nameAr: "تستور", aliases: ["testour", "تستور"], lat: 36.5513, lng: 9.4431, radiusKm: 10.0 },
      { name: "Nefza", nameFr: "Nefza", nameAr: "نفزة", aliases: ["nefza", "نفزة"], lat: 36.9733, lng: 9.0799, radiusKm: 10.0 },
      { name: "Téboursouk", nameFr: "Téboursouk", nameAr: "تبرسق", aliases: ["teboursouk", "تبرسق"], lat: 36.4569, lng: 9.2475, radiusKm: 10.0 },
      { name: "Amdoun", nameFr: "Amdoun", nameAr: "عمدون", aliases: ["amdoun", "عمدون"] },
      { name: "Goubellat", nameFr: "Goubellat", nameAr: "قبلاط", aliases: ["goubellat", "قبلاط"] },
    ],
  },
  {
    code: "TN-32",
    name: "Jendouba",
    nameFr: "Jendouba",
    nameAr: "جندوبة",
    bbox: [8.15, 36.32, 9.08, 37.05],
    center: [8.7802, 36.5011],
    aliases: ["jendouba", "جندوبة"],
    cities: [
      { name: "Jendouba", nameFr: "Jendouba", nameAr: "جندوبة", aliases: ["jendouba", "جندوبة"], lat: 36.5011, lng: 8.7802, radiusKm: 12.0 },
      { name: "Tabarka", nameFr: "Tabarka", nameAr: "طبرقة", aliases: ["tabarka", "طبرقة"], lat: 36.9544, lng: 8.7580, radiusKm: 12.0 },
      { name: "Aïn Draham", nameFr: "Aïn Draham", nameAr: "عين دراهم", aliases: ["ain draham", "عين دراهم"], lat: 36.7786, lng: 8.6872, radiusKm: 10.0 },
      { name: "Bou Salem", nameFr: "Bou Salem", nameAr: "بوسالم", aliases: ["bou salem", "bousalem", "بوسالم"], lat: 36.6111, lng: 8.9698, radiusKm: 10.0 },
      { name: "Ghardimaou", nameFr: "Ghardimaou", nameAr: "غار الدماء", aliases: ["ghardimaou", "غار الدماء"], lat: 36.4503, lng: 8.4397, radiusKm: 10.0 },
      { name: "Fernana", nameFr: "Fernana", nameAr: "فرنانة", aliases: ["fernana", "فرنانة"] },
      { name: "Béni Mtir", nameFr: "Béni Mtir", nameAr: "بني مطير", aliases: ["beni mtir", "بني مطير"] },
    ],
  },
  {
    code: "TN-33",
    name: "Le Kef",
    nameFr: "Le Kef",
    nameAr: "الكاف",
    bbox: [8.25, 35.62, 9.15, 36.42],
    center: [8.7049, 36.1742],
    aliases: ["le kef", "el kef", "kef", "الكاف"],
    cities: [
      { name: "Le Kef", nameFr: "Le Kef", nameAr: "الكاف", aliases: ["le kef", "el kef", "kef", "الكاف"], lat: 36.1742, lng: 8.7049, radiusKm: 12.0 },
      { name: "Dahmani", nameFr: "Dahmani", nameAr: "الدهماني", aliases: ["dahmani", "الدهماني"], lat: 35.9424, lng: 8.8284, radiusKm: 10.0 },
      { name: "Tajerouine", nameFr: "Tajerouine", nameAr: "تاجروين", aliases: ["tajerouine", "تاجروين"], lat: 35.8917, lng: 8.5528, radiusKm: 10.0 },
      { name: "Sakiet Sidi Youssef", nameFr: "Sakiet Sidi Youssef", nameAr: "ساقية سيدي يوسف", aliases: ["sakiet sidi youssef", "ساقية سيدي يوسف"] },
      { name: "Nebeur", nameFr: "Nebeur", nameAr: "نبر", aliases: ["nebeur", "نبر"] },
      { name: "Kalaat Senan", nameFr: "Kalaat Senan", nameAr: "قلعة سنان", aliases: ["kalaat senan", "قلعة سنان"] },
      { name: "Sers", nameFr: "Sers", nameAr: "السرس", aliases: ["sers", "el sers", "السرس"] },
    ],
  },
  {
    code: "TN-34",
    name: "Siliana",
    nameFr: "Siliana",
    nameAr: "سليانة",
    bbox: [8.95, 35.50, 9.78, 36.42],
    center: [9.3708, 36.0849],
    aliases: ["siliana", "سليانة"],
    cities: [
      { name: "Siliana", nameFr: "Siliana", nameAr: "سليانة", aliases: ["siliana", "سليانة"], lat: 36.0849, lng: 9.3708, radiusKm: 12.0 },
      { name: "Makthar", nameFr: "Makthar", nameAr: "مكثر", aliases: ["makthar", "maktar", "مكثر"], lat: 35.8580, lng: 9.2007, radiusKm: 10.0 },
      { name: "Bou Arada", nameFr: "Bou Arada", nameAr: "بوعرادة", aliases: ["bou arada", "bouarada", "بوعرادة"], lat: 36.3525, lng: 9.6218, radiusKm: 10.0 },
      { name: "Gaâfour", nameFr: "Gaâfour", nameAr: "قعفور", aliases: ["gaafour", "gafour", "قعفور"] },
      { name: "Bargou", nameFr: "Bargou", nameAr: "برقو", aliases: ["bargou", "برقو"] },
      { name: "El Krib", nameFr: "El Krib", nameAr: "الكريب", aliases: ["el krib", "krib", "الكريب"] },
      { name: "Rouhia", nameFr: "Rouhia", nameAr: "الروحية", aliases: ["rouhia", "الروحية"] },
    ],
  },
  {
    code: "TN-51",
    name: "Sousse",
    nameFr: "Sousse",
    nameAr: "سوسة",
    bbox: [10.15, 35.60, 10.70, 36.38],
    center: [10.6369, 35.8256],
    aliases: ["sousse", "سوسة"],
    cities: [
      { name: "Sousse", nameFr: "Sousse", nameAr: "سوسة", aliases: ["sousse", "سوسة"], lat: 35.8256, lng: 10.6369, radiusKm: 6.0 },
      { name: "Hammam Sousse", nameFr: "Hammam Sousse", nameAr: "حمام سوسة", aliases: ["hammam sousse", "حمام سوسة"], lat: 35.8609, lng: 10.6031, radiusKm: 4.5 },
      { name: "Port El Kantaoui", nameFr: "Port El Kantaoui", nameAr: "القنطاوي", aliases: ["port el kantaoui", "el kantaoui", "kantaoui", "القنطاوي", "ميناء القنطاوي"], lat: 35.8924, lng: 10.5943, radiusKm: 4.0 },
      { name: "Msaken", nameFr: "Msaken", nameAr: "مساكن", aliases: ["msaken", "m'saken", "مساكن"], lat: 35.7292, lng: 10.5808, radiusKm: 8.0 },
      { name: "Kalaâ Kebira", nameFr: "Kalaâ Kebira", nameAr: "القلعة الكبرى", aliases: ["kalaa kebira", "القلعة الكبرى"], lat: 35.8714, lng: 10.5368, radiusKm: 6.0 },
      { name: "Kalaâ Seghira", nameFr: "Kalaâ Seghira", nameAr: "القلعة الصغرى", aliases: ["kalaa seghira", "القلعة الصغرى"] },
      { name: "Akouda", nameFr: "Akouda", nameAr: "أكودة", aliases: ["akouda", "أكودة"], lat: 35.8711, lng: 10.5653, radiusKm: 4.5 },
      { name: "Enfidha", nameFr: "Enfidha", nameAr: "النفيضة", aliases: ["enfidha", "enfida", "النفيضة"], lat: 36.1353, lng: 10.3808, radiusKm: 12.0 },
      { name: "Bouficha", nameFr: "Bouficha", nameAr: "بوفيشة", aliases: ["bouficha", "بوفيشة"] },
      { name: "Hergla", nameFr: "Hergla", nameAr: "هرقلة", aliases: ["hergla", "هرقلة"], lat: 36.0303, lng: 10.5090, radiusKm: 7.0 },
      { name: "Chott Mariem", nameFr: "Chott Mariem", nameAr: "شط مريم", aliases: ["chott mariem", "chott meriem", "شط مريم"], lat: 35.9360, lng: 10.5560, radiusKm: 5.0 },
      { name: "Sahloul", nameFr: "Sahloul", nameAr: "سهلول", aliases: ["sahloul", "sahloul 1", "sahloul 2", "sahloul 3", "sahloul 4", "سهلول"], lat: 35.8380, lng: 10.5940, radiusKm: 3.0 },
      { name: "Khzema", nameFr: "Khzema", nameAr: "خزامة", aliases: ["khzema", "khezama", "خزامة"], lat: 35.8500, lng: 10.6120, radiusKm: 2.5 },
    ],
  },
  {
    code: "TN-52",
    name: "Monastir",
    nameFr: "Monastir",
    nameAr: "المنستير",
    bbox: [10.50, 35.42, 11.06, 35.82],
    center: [10.8262, 35.7643],
    aliases: ["monastir", "المنستير"],
    cities: [
      { name: "Monastir", nameFr: "Monastir", nameAr: "المنستير", aliases: ["monastir", "المنستير"], lat: 35.7643, lng: 10.8262, radiusKm: 7.0 },
      { name: "Moknine", nameFr: "Moknine", nameAr: "مكنين", aliases: ["moknine", "مكنين"], lat: 35.6297, lng: 10.9008, radiusKm: 7.0 },
      { name: "Ksar Hellal", nameFr: "Ksar Hellal", nameAr: "قصر هلال", aliases: ["ksar hellal", "قصر هلال"], lat: 35.6477, lng: 10.8905, radiusKm: 5.0 },
      { name: "Jemmal", nameFr: "Jemmal", nameAr: "جمال", aliases: ["jemmal", "جمال"], lat: 35.6223, lng: 10.7570, radiusKm: 7.0 },
      { name: "Teboulba", nameFr: "Teboulba", nameAr: "طبلبة", aliases: ["teboulba", "طبلبة"], lat: 35.6410, lng: 10.9620, radiusKm: 6.0 },
      { name: "Bekalta", nameFr: "Bekalta", nameAr: "البقالطة", aliases: ["bekalta", "البقالطة"] },
      { name: "Sahline", nameFr: "Sahline", nameAr: "الساحلين", aliases: ["sahline", "الساحلين"], lat: 35.7517, lng: 10.7111, radiusKm: 6.0 },
      { name: "Sayada", nameFr: "Sayada", nameAr: "صيادة", aliases: ["sayada", "صيادة"] },
      { name: "Lamta", nameFr: "Lamta", nameAr: "لمطة", aliases: ["lamta", "لمطة"] },
      { name: "Skanes", nameFr: "Skanes", nameAr: "سقانص", aliases: ["skanes", "سقانص"], lat: 35.7740, lng: 10.7680, radiusKm: 4.5 },
      { name: "Ksibet El Médiouni", nameFr: "Ksibet El Médiouni", nameAr: "قصيبة المديوني", aliases: ["ksibet el mediouni", "قصيبة المديوني"] },
    ],
  },
  {
    code: "TN-53",
    name: "Mahdia",
    nameFr: "Mahdia",
    nameAr: "المهدية",
    bbox: [10.18, 35.08, 11.17, 35.60],
    center: [11.0622, 35.5047],
    aliases: ["mahdia", "المهدية"],
    cities: [
      { name: "Mahdia", nameFr: "Mahdia", nameAr: "المهدية", aliases: ["mahdia", "المهدية"], lat: 35.5047, lng: 11.0622, radiusKm: 10.0 },
      { name: "El Jem", nameFr: "El Jem", nameAr: "الجم", aliases: ["el jem", "el djem", "الجم"], lat: 35.2964, lng: 10.7069, radiusKm: 12.0 },
      { name: "Ksour Essef", nameFr: "Ksour Essef", nameAr: "قصور الساف", aliases: ["ksour essef", "قصور الساف"], lat: 35.4181, lng: 10.9947, radiusKm: 8.0 },
      { name: "Chebba", nameFr: "Chebba", nameAr: "الشابة", aliases: ["chebba", "la chebba", "الشابة"], lat: 35.2372, lng: 11.1150, radiusKm: 9.0 },
      { name: "Rejiche", nameFr: "Rejiche", nameAr: "رجيش", aliases: ["rejiche", "رجيش"], lat: 35.4667, lng: 11.0333, radiusKm: 5.0 },
      { name: "Bou Merdes", nameFr: "Bou Merdes", nameAr: "بومرداس", aliases: ["bou merdes", "boumerdes", "بومرداس"] },
      { name: "Souassi", nameFr: "Souassi", nameAr: "السواسي", aliases: ["souassi", "السواسي"] },
      { name: "Melloulech", nameFr: "Melloulech", nameAr: "ملولش", aliases: ["melloulech", "ملولش"] },
    ],
  },
  {
    code: "TN-61",
    name: "Sfax",
    nameFr: "Sfax",
    nameAr: "صفاقس",
    bbox: [9.78, 34.18, 11.35, 35.22],
    center: [10.7603, 34.7406],
    aliases: ["sfax", "صفاقس"],
    cities: [
      { name: "Sfax", nameFr: "Sfax", nameAr: "صفاقس", aliases: ["sfax", "صفاقس"], lat: 34.7406, lng: 10.7603, radiusKm: 9.0 },
      { name: "Sakiet Ezzit", nameFr: "Sakiet Ezzit", nameAr: "ساقية الزيت", aliases: ["sakiet ezzit", "ساقية الزيت"], lat: 34.7980, lng: 10.7680, radiusKm: 6.0 },
      { name: "Sakiet Eddaïer", nameFr: "Sakiet Eddaïer", nameAr: "ساقية الداير", aliases: ["sakiet eddaier", "ساقية الداير"], lat: 34.7820, lng: 10.7930, radiusKm: 6.0 },
      { name: "Thyna", nameFr: "Thyna", nameAr: "طينة", aliases: ["thyna", "طينة"], lat: 34.6667, lng: 10.7000, radiusKm: 7.0 },
      { name: "Kerkennah", nameFr: "Kerkennah", nameAr: "قرقنة", aliases: ["kerkennah", "kerkenah", "قرقنة"], lat: 34.7000, lng: 11.2000, radiusKm: 18.0 },
      { name: "Mahres", nameFr: "Maharès", nameAr: "المحرس", aliases: ["mahres", "mahares", "المحرس"], lat: 34.5280, lng: 10.5000, radiusKm: 10.0 },
      { name: "Skhira", nameFr: "Skhira", nameAr: "الصخيرة", aliases: ["skhira", "الصخيرة"], lat: 34.2992, lng: 10.0699, radiusKm: 12.0 },
      { name: "Jebeniana", nameFr: "Jebeniana", nameAr: "جبنيانة", aliases: ["jebeniana", "djebeniana", "جبنيانة"], lat: 35.0350, lng: 10.9081, radiusKm: 10.0 },
      { name: "El Hencha", nameFr: "El Hencha", nameAr: "الحنشة", aliases: ["el hencha", "hencha", "الحنشة"] },
      { name: "Agareb", nameFr: "Agareb", nameAr: "عقارب", aliases: ["agareb", "عقارب"] },
      { name: "Gremda", nameFr: "Gremda", nameAr: "قرمدة", aliases: ["gremda", "قرمدة"] },
      { name: "Chihia", nameFr: "Chihia", nameAr: "الشيحية", aliases: ["chihia", "الشيحية"] },
    ],
  },
  {
    code: "TN-41",
    name: "Kairouan",
    nameFr: "Kairouan",
    nameAr: "القيروان",
    bbox: [9.32, 35.12, 10.30, 36.12],
    center: [10.0963, 35.6781],
    aliases: ["kairouan", "القيروان", "قيروان"],
    cities: [
      { name: "Kairouan", nameFr: "Kairouan", nameAr: "القيروان", aliases: ["kairouan", "القيروان", "قيروان"], lat: 35.6781, lng: 10.0963, radiusKm: 12.0 },
      { name: "Haffouz", nameFr: "Haffouz", nameAr: "حفوز", aliases: ["haffouz", "حفوز"], lat: 35.6324, lng: 9.6762, radiusKm: 10.0 },
      { name: "Sbikha", nameFr: "Sbikha", nameAr: "السبيخة", aliases: ["sbikha", "السبيخة"], lat: 35.9333, lng: 10.0167, radiusKm: 10.0 },
      { name: "Oueslatia", nameFr: "Oueslatia", nameAr: "الوسلاتية", aliases: ["oueslatia", "الوسلاتية"], lat: 35.8459, lng: 9.5875, radiusKm: 10.0 },
      { name: "Bou Hajla", nameFr: "Bou Hajla", nameAr: "بوحجلة", aliases: ["bou hajla", "bouhajla", "بوحجلة"], lat: 35.4000, lng: 10.0667, radiusKm: 10.0 },
      { name: "Hajeb El Ayoun", nameFr: "Hajeb El Ayoun", nameAr: "حاجب العيون", aliases: ["hajeb el ayoun", "حاجب العيون"] },
      { name: "Nasrallah", nameFr: "Nasrallah", nameAr: "نصر الله", aliases: ["nasrallah", "نصر الله"] },
    ],
  },
  {
    code: "TN-42",
    name: "Kasserine",
    nameFr: "Kasserine",
    nameAr: "القصرين",
    bbox: [8.25, 34.62, 9.35, 35.72],
    center: [8.8365, 35.1676],
    aliases: ["kasserine", "القصرين", "قصرين"],
    cities: [
      { name: "Kasserine", nameFr: "Kasserine", nameAr: "القصرين", aliases: ["kasserine", "القصرين"], lat: 35.1676, lng: 8.8365, radiusKm: 12.0 },
      { name: "Sbeïtla", nameFr: "Sbeïtla", nameAr: "سبيطلة", aliases: ["sbeitla", "سبيطلة"], lat: 35.2298, lng: 9.1294, radiusKm: 12.0 },
      { name: "Fériana", nameFr: "Fériana", nameAr: "فريانة", aliases: ["feriana", "فريانة"], lat: 34.9458, lng: 8.5719, radiusKm: 12.0 },
      { name: "Thala", nameFr: "Thala", nameAr: "تالة", aliases: ["thala", "تالة"], lat: 35.5724, lng: 8.6703, radiusKm: 12.0 },
      { name: "Foussana", nameFr: "Foussana", nameAr: "فوسانة", aliases: ["foussana", "فوسانة"] },
      { name: "Sbiba", nameFr: "Sbiba", nameAr: "سبيبة", aliases: ["sbiba", "سبيبة"] },
      { name: "Majel Bel Abbès", nameFr: "Majel Bel Abbès", nameAr: "ماجل بالعباس", aliases: ["majel bel abbes", "ماجل بالعباس"] },
    ],
  },
  {
    code: "TN-43",
    name: "Sidi Bouzid",
    nameFr: "Sidi Bouzid",
    nameAr: "سيدي بوزيد",
    bbox: [8.95, 34.42, 10.12, 35.48],
    center: [9.4849, 35.0382],
    aliases: ["sidi bouzid", "sidibouzid", "سيدي بوزيد"],
    cities: [
      { name: "Sidi Bouzid", nameFr: "Sidi Bouzid", nameAr: "سيدي بوزيد", aliases: ["sidi bouzid", "sidibouzid", "سيدي بوزيد"], lat: 35.0382, lng: 9.4849, radiusKm: 12.0 },
      { name: "Regueb", nameFr: "Regueb", nameAr: "الرقاب", aliases: ["regueb", "الرقاب"], lat: 34.8593, lng: 9.7865, radiusKm: 12.0 },
      { name: "Meknassy", nameFr: "Meknassy", nameAr: "المكناسي", aliases: ["meknassy", "المكناسي"], lat: 34.6040, lng: 9.6044, radiusKm: 12.0 },
      { name: "Menzel Bouzaiane", nameFr: "Menzel Bouzaiane", nameAr: "منزل بوزيان", aliases: ["menzel bouzaiane", "menzel bouzayen", "منزل بوزيان"], lat: 34.6000, lng: 9.4500, radiusKm: 10.0 },
      { name: "Jelma", nameFr: "Jelma", nameAr: "جلمة", aliases: ["jelma", "جلمة"] },
      { name: "Bir El Hafey", nameFr: "Bir El Hafey", nameAr: "بئر الحفي", aliases: ["bir el hafey", "بئر الحفي"] },
      { name: "Mezzouna", nameFr: "Mezzouna", nameAr: "المزونة", aliases: ["mezzouna", "المزونة"] },
    ],
  },
  {
    code: "TN-81",
    name: "Gabès",
    nameFr: "Gabès",
    nameAr: "قابس",
    bbox: [9.22, 33.32, 10.48, 34.35],
    center: [10.0982, 33.8815],
    aliases: ["gabes", "قابس"],
    cities: [
      { name: "Gabès", nameFr: "Gabès", nameAr: "قابس", aliases: ["gabes", "قابس"], lat: 33.8815, lng: 10.0982, radiusKm: 12.0 },
      { name: "El Hamma", nameFr: "El Hamma", nameAr: "الحامة", aliases: ["el hamma", "الحامة"], lat: 33.8915, lng: 9.7963, radiusKm: 10.0 },
      { name: "Mareth", nameFr: "Mareth", nameAr: "مارث", aliases: ["mareth", "مارث"], lat: 33.6333, lng: 10.2833, radiusKm: 10.0 },
      { name: "Matmata", nameFr: "Matmata", nameAr: "مطماطة", aliases: ["matmata", "مطماطة"], lat: 33.5444, lng: 9.9717, radiusKm: 10.0 },
      { name: "Métouia", nameFr: "Métouia", nameAr: "المطوية", aliases: ["metouia", "المطوية"], lat: 33.9600, lng: 10.0000, radiusKm: 8.0 },
      { name: "Ghannouch", nameFr: "Ghannouch", nameAr: "غنوش", aliases: ["ghannouch", "غنوش"], lat: 33.9397, lng: 10.0649, radiusKm: 6.0 },
      { name: "Oudhref", nameFr: "Oudhref", nameAr: "وذرف", aliases: ["oudhref", "وذرف"] },
      { name: "Chenini Nahal", nameFr: "Chenini Nahal", nameAr: "شنني النحال", aliases: ["chenini nahal", "شنني النحال"] },
    ],
  },
  {
    code: "TN-82",
    name: "Médenine",
    nameFr: "Médenine",
    nameAr: "مدنين",
    bbox: [9.95, 32.55, 11.60, 33.92],
    center: [10.5055, 33.3549],
    aliases: ["medenine", "مدنين"],
    cities: [
      { name: "Médenine", nameFr: "Médenine", nameAr: "مدنين", aliases: ["medenine", "مدنين"], lat: 33.3549, lng: 10.5055, radiusKm: 12.0 },
      { name: "Djerba", nameFr: "Djerba", nameAr: "جربة", aliases: ["djerba", "jerba", "جربة"], lat: 33.8076, lng: 10.8451, radiusKm: 18.0 },
      { name: "Houmt Souk", nameFr: "Houmt Souk", nameAr: "حومة السوق", aliases: ["houmt souk", "houmt essouk", "حومة السوق"], lat: 33.8758, lng: 10.8575, radiusKm: 8.0 },
      { name: "Midoun", nameFr: "Midoun", nameAr: "ميدون", aliases: ["midoun", "ميدون"], lat: 33.8081, lng: 10.9923, radiusKm: 8.0 },
      { name: "Ajim", nameFr: "Ajim", nameAr: "أجيم", aliases: ["ajim", "أجيم"], lat: 33.7220, lng: 10.7500, radiusKm: 7.0 },
      { name: "Zarzis", nameFr: "Zarzis", nameAr: "جرجيس", aliases: ["zarzis", "جرجيس"], lat: 33.5040, lng: 11.1122, radiusKm: 12.0 },
      { name: "Ben Gardane", nameFr: "Ben Gardane", nameAr: "بن قردان", aliases: ["ben gardane", "ben guerdane", "بن قردان"], lat: 33.1378, lng: 11.2197, radiusKm: 14.0 },
      { name: "Beni Khedache", nameFr: "Beni Khedache", nameAr: "بني خداش", aliases: ["beni khedache", "بني خداش"] },
    ],
  },
  {
    code: "TN-83",
    name: "Tataouine",
    nameFr: "Tataouine",
    nameAr: "تطاوين",
    bbox: [8.35, 30.23, 11.45, 33.25],
    center: [10.4518, 32.9297],
    aliases: ["tataouine", "تطاوين"],
    cities: [
      { name: "Tataouine", nameFr: "Tataouine", nameAr: "تطاوين", aliases: ["tataouine", "تطاوين"], lat: 32.9297, lng: 10.4518, radiusKm: 14.0 },
      { name: "Ghomrassen", nameFr: "Ghomrassen", nameAr: "غمراسن", aliases: ["ghomrassen", "غمراسن"], lat: 33.0592, lng: 10.3400, radiusKm: 12.0 },
      { name: "Remada", nameFr: "Remada", nameAr: "رمادة", aliases: ["remada", "رمادة"], lat: 32.3167, lng: 10.4000, radiusKm: 16.0 },
      { name: "Dehiba", nameFr: "Dehiba", nameAr: "الذهيبة", aliases: ["dehiba", "dhehiba", "الذهيبة"], lat: 32.0110, lng: 10.7030, radiusKm: 16.0 },
      { name: "Bir Lahmar", nameFr: "Bir Lahmar", nameAr: "بئر الأحمر", aliases: ["bir lahmar", "بئر الأحمر"] },
      { name: "Smâr", nameFr: "Smâr", nameAr: "الصمار", aliases: ["smar", "الصمار"] },
    ],
  },
  {
    code: "TN-71",
    name: "Gafsa",
    nameFr: "Gafsa",
    nameAr: "قفصة",
    bbox: [8.05, 34.05, 9.55, 34.82],
    center: [8.7842, 34.4250],
    aliases: ["gafsa", "قفصة"],
    cities: [
      { name: "Gafsa", nameFr: "Gafsa", nameAr: "قفصة", aliases: ["gafsa", "قفصة"], lat: 34.4250, lng: 8.7842, radiusKm: 12.0 },
      { name: "Métlaoui", nameFr: "Métlaoui", nameAr: "المتلوي", aliases: ["metlaoui", "المتلوي"], lat: 34.3208, lng: 8.4016, radiusKm: 12.0 },
      { name: "Redeyef", nameFr: "Redeyef", nameAr: "الرديف", aliases: ["redeyef", "الرديف"], lat: 34.3827, lng: 8.1555, radiusKm: 12.0 },
      { name: "Moularès", nameFr: "Moularès", nameAr: "أم العرائس", aliases: ["moulares", "oum el araies", "أم العرائس"], lat: 34.4910, lng: 8.2700, radiusKm: 12.0 },
      { name: "El Guettar", nameFr: "El Guettar", nameAr: "القطار", aliases: ["el guettar", "guettar", "القطار"] },
      { name: "Mdhilla", nameFr: "Mdhilla", nameAr: "المظيلة", aliases: ["mdhilla", "المظيلة"] },
      { name: "Sned", nameFr: "Sned", nameAr: "السند", aliases: ["sned", "السند"] },
    ],
  },
  {
    code: "TN-72",
    name: "Tozeur",
    nameFr: "Tozeur",
    nameAr: "توزر",
    bbox: [7.52, 33.42, 8.55, 34.52],
    center: [8.1335, 33.9197],
    aliases: ["tozeur", "توزر"],
    cities: [
      { name: "Tozeur", nameFr: "Tozeur", nameAr: "توزر", aliases: ["tozeur", "توزر"], lat: 33.9197, lng: 8.1335, radiusKm: 12.0 },
      { name: "Nefta", nameFr: "Nefta", nameAr: "نفطة", aliases: ["nefta", "نفطة"], lat: 33.8731, lng: 7.8776, radiusKm: 12.0 },
      { name: "Degache", nameFr: "Degache", nameAr: "دقاش", aliases: ["degache", "دقاش"], lat: 33.9761, lng: 8.2081, radiusKm: 10.0 },
      { name: "Tameghza", nameFr: "Tameghza", nameAr: "تمغزة", aliases: ["tameghza", "tamerza", "تمغزة"], lat: 34.3880, lng: 7.9430, radiusKm: 12.0 },
      { name: "Hazoua", nameFr: "Hazoua", nameAr: "حزوة", aliases: ["hazoua", "حزوة"] },
    ],
  },
  {
    code: "TN-73",
    name: "Kébili",
    nameFr: "Kébili",
    nameAr: "قبلي",
    bbox: [7.70, 32.55, 9.95, 34.18],
    center: [8.9690, 33.7044],
    aliases: ["kebili", "قبلي"],
    cities: [
      { name: "Kébili", nameFr: "Kébili", nameAr: "قبلي", aliases: ["kebili", "قبلي"], lat: 33.7044, lng: 8.9690, radiusKm: 12.0 },
      { name: "Douz", nameFr: "Douz", nameAr: "دوز", aliases: ["douz", "دوز"], lat: 33.4663, lng: 9.0203, radiusKm: 14.0 },
      { name: "Souk Lahad", nameFr: "Souk Lahad", nameAr: "سوق الأحد", aliases: ["souk lahad", "سوق الأحد"], lat: 33.7600, lng: 8.9500, radiusKm: 10.0 },
      { name: "El Faouar", nameFr: "El Faouar", nameAr: "الفوار", aliases: ["el faouar", "faouar", "الفوار"], lat: 33.3680, lng: 8.6780, radiusKm: 14.0 },
      { name: "Jemna", nameFr: "Jemna", nameAr: "جمنة", aliases: ["jemna", "جمنة"] },
    ],
  },
];

interface IndexedTerm {
  readonly term: string;
  readonly governorate: GovernorateEntry;
  readonly city: CityEntry | null;
  readonly isGenericTunis: boolean;
}

const STREET_PREFIX_RE =
  /(?:^|[\s,;/-])(?:rue|avenue|av\.?|boulevard|bd\.?|route|rte\.?|impasse|place|residence|imm\.?|immeuble|نهج|شارع|طريق|ساحه|اقامه)(?:\s+(?:de\s+la|de\s+le|de\s+l'|de\s+el|de|du|des|la|le|les|el|al)|\s+[dl]')?$/i;

const STREET_SUFFIX_RE =
  /^\s+(?:st\.?|street|ave\.?|avenue|rd\.?|road|blvd\.?|boulevard|pl\.?|place|dr\.?|drive|ln\.?|lane|way)(?:$|[\s,;/-])/i;

const HOSPITALITY_NAME_PREFIX_RE =
  /(?:^|[\s,;/-])(?:salon\s+de\s+the|coffee\s+shop|cafe|caffe|coffee|pizzeria|restaurant|resto|patisserie|boulangerie|hotel|bistro|brasserie|lounge|creperie|snack|coin|chez|dar|مقهي|قهوه|مطعم|بيتزيريا|صالون\s+شاي|كافيه|مخبزه|حلويات)(?:\s+(?:de\s+la|de\s+le|de\s+l'|de|du|des|la|le|les)|\s+[dl]')?$/i;

const WORD_CHAR_RE = /[a-z0-9\u0621-\u064A\u0671-\u06D3]/;

const COUNTRY_INDICATORS = [
  "tunisia",
  "tunisie",
  "الجمهوريه التونسيه",
  "الجمهورية التونسية",
];

const FOREIGN_INDICATORS = [
  "france",
  "paris",
  "lyon",
  "marseille",
  "nice",
  "toulouse",
  "bordeaux",
  "new york",
  "brooklyn",
  "manhattan",
  "london",
  "united kingdom",
  "uk",
  "usa",
  "united states",
  "algerie",
  "algeria",
  "alger",
  "maroc",
  "morocco",
  "casablanca",
  "rabat",
  "libye",
  "libya",
  "tripoli",
  "italie",
  "italy",
  "roma",
  "milano",
  "فرنسا",
  "باريس",
  "ليون",
  "مرسيليا",
  "لندن",
  "الجزائر",
  "المغرب",
  "ليبيا",
  "طرابلس",
  "ايطاليا",
  "روما",
];

function buildLookupIndex(): IndexedTerm[] {
  const entries: IndexedTerm[] = [];
  const seen = new Set<string>();

  for (const gov of TUNISIA_GOVERNORATES) {
    for (const city of gov.cities) {
      const terms = city.indexOnlyAliases
        ? [...city.aliases]
        : [city.name, city.nameFr, city.nameAr, ...city.aliases];
      for (const raw of terms) {
        const term = normalizeMultilingualText(raw);
        if (!term) continue;
        const isGenericTunis = gov.name === "Tunis" && city.name === "Tunis" && (term === "tunis" || term === "تونس");
        const key = `city:${gov.code}:${city.name}:${term}`;
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push({ term, governorate: gov, city, isGenericTunis });
      }
    }

    const govTerms = [gov.name, gov.nameFr, gov.nameAr, ...gov.aliases];
    for (const raw of govTerms) {
      const term = normalizeMultilingualText(raw);
      if (!term) continue;
      const isGenericTunis = gov.name === "Tunis" && (term === "tunis" || term === "تونس");
      const key = `gov:${gov.code}:${term}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ term, governorate: gov, city: null, isGenericTunis });
    }
  }

  // Sort longest term first so multi-word names match preferentially
  entries.sort((a, b) => b.term.length - a.term.length);
  return entries;
}

const LOOKUP_INDEX = buildLookupIndex();

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const clampedA = Math.min(1, Math.max(0, a));
  return 6371 * 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));
}

function bboxContains(bbox: BoundingBox, lat: number, lng: number): boolean {
  return lng >= bbox[0] && lng <= bbox[2] && lat >= bbox[1] && lat <= bbox[3];
}

function bboxArea(bbox: BoundingBox): number {
  return (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]);
}

function findWholeWordOccurrences(haystack: string, needle: string): number[] {
  const indices: number[] = [];
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, from);
    if (idx === -1) break;
    const before = idx > 0 ? haystack[idx - 1] : "";
    const after = idx + needle.length < haystack.length ? haystack[idx + needle.length] : "";
    if ((!before || !WORD_CHAR_RE.test(before)) && (!after || !WORD_CHAR_RE.test(after))) {
      indices.push(idx);
    }
    from = idx + 1;
  }
  return indices;
}

function isStreetAffixed(segment: string, matchIdx: number, matchLen: number): boolean {
  const prefix = segment.slice(0, matchIdx).trimEnd();
  if (prefix && STREET_PREFIX_RE.test(prefix)) {
    return true;
  }
  const suffix = segment.slice(matchIdx + matchLen);
  if (suffix && STREET_SUFFIX_RE.test(suffix)) {
    return true;
  }
  return false;
}

function isHospitalityNamedForeign(segment: string, matchIdx: number): boolean {
  const prefix = segment.slice(0, matchIdx).trimEnd();
  return Boolean(prefix && HOSPITALITY_NAME_PREFIX_RE.test(prefix));
}

interface TextCandidate {
  governorate: GovernorateEntry;
  city: CityEntry | null;
  score: number;
  isGenericTunis: boolean;
  isStreetPrefixed: boolean;
  fromAddress: boolean;
  segIdx: number;
}

function detectFromText(raw: string, fromAddress: boolean): {
  best: TextCandidate | null;
  hasCountryIndicator: boolean;
  hasExplicitTunisiaIndicator: boolean;
  hasForeignIndicator: boolean;
} {
  if (!raw || !raw.trim()) {
    return {
      best: null,
      hasCountryIndicator: false,
      hasExplicitTunisiaIndicator: false,
      hasForeignIndicator: false,
    };
  }

  const normalizedFull = normalizeMultilingualText(raw);
  const hasExplicitTunisiaIndicator =
    /\+216\b/.test(raw) ||
    COUNTRY_INDICATORS.some((indicator) => {
      const normInd = normalizeMultilingualText(indicator);
      return findWholeWordOccurrences(normalizedFull, normInd).length > 0;
    });
  let hasCountryIndicator = hasExplicitTunisiaIndicator;

  // Split by English/Arabic commas, semicolons, pipes, newlines
  const segments = raw
    .split(/[,،;|\n]+/)
    .map((seg) => normalizeMultilingualText(seg))
    .filter(Boolean);

  const candidates: TextCandidate[] = [];
  const segCount = segments.length;

  for (let segIdx = 0; segIdx < segCount; segIdx++) {
    const segment = segments[segIdx];
    const localityBonus = segCount > 1 ? (segIdx / (segCount - 1)) * 12 : 0;

    for (const entry of LOOKUP_INDEX) {
      const positions = findWholeWordOccurrences(segment, entry.term);
      if (positions.length === 0) continue;

      for (const pos of positions) {
        const streetPrefixed = isStreetAffixed(segment, pos, entry.term.length);

        if (entry.isGenericTunis && !streetPrefixed) {
          hasCountryIndicator = true;
        }

        // Compute deterministic priority score:
        // Base tier:
        //   specific sub-city/delegation (city.name !== gov.name): 115
        //   non-Tunis capital city (city.name === gov.name): 95
        //   non-Tunis governorate: 80
        //   generic Tunis (city or gov): 40
        // Street affix penalty: -120 (plus strict tier ordering below)
        // Source bonus: address (+30) vs text (0)
        let score = 0;
        if (entry.city && !entry.isGenericTunis) {
          score = entry.city.name !== entry.governorate.name ? 115 : 95;
        } else if (!entry.city && !entry.isGenericTunis) {
          score = 80;
        } else {
          score = 40;
        }

        if (streetPrefixed) score -= 120;
        if (fromAddress) score += 30;
        score += localityBonus;
        // Favor longer, more specific alias matches slightly
        score += Math.min(entry.term.length, 24) * 0.25;

        candidates.push({
          governorate: entry.governorate,
          city: entry.city,
          score,
          isGenericTunis: entry.isGenericTunis,
          isStreetPrefixed: streetPrefixed,
          fromAddress,
          segIdx,
        });
      }
    }
  }

  const hasLaterTunisianLocality = candidates.some(
    (c) => !c.isStreetPrefixed && c.segIdx > 0,
  );

  let hasForeignIndicator = false;
  for (let segIdx = 0; segIdx < segCount; segIdx++) {
    const segment = segments[segIdx];
    for (const foreign of FOREIGN_INDICATORS) {
      const positions = findWholeWordOccurrences(segment, foreign);
      for (const pos of positions) {
        if (isStreetAffixed(segment, pos, foreign.length)) continue;
        // Avoid matching English adjective "nice" inside descriptive venue copy
        if (foreign === "nice" && !/(?:^|\b\d{5}\s+)nice$/.test(segment)) {
          continue;
        }
        // Do not veto Tunisian venues whose name in segment 0 mentions a foreign city/country
        // (e.g., "Café de Paris, Avenue Habib Bourguiba, Tunis", "Pizzeria Roma, La Marsa")
        if (
          segIdx === 0 &&
          segCount > 1 &&
          hasLaterTunisianLocality &&
          isHospitalityNamedForeign(segment, pos)
        ) {
          continue;
        }
        hasForeignIndicator = true;
        break;
      }
      if (hasForeignIndicator) break;
    }
    if (hasForeignIndicator) break;
  }

  if (candidates.length === 0) {
    return {
      best: null,
      hasCountryIndicator,
      hasExplicitTunisiaIndicator,
      hasForeignIndicator,
    };
  }

  // Non-street-affixed matches always outrank street-affixed matches
  candidates.sort((a, b) => {
    if (a.isStreetPrefixed !== b.isStreetPrefixed) {
      return a.isStreetPrefixed ? 1 : -1;
    }
    return b.score - a.score;
  });
  return {
    best: candidates[0],
    hasCountryIndicator,
    hasExplicitTunisiaIndicator,
    hasForeignIndicator,
  };
}

function detectFromCoordinates(lat: number, lng: number): {
  governorate: GovernorateEntry;
  city: CityEntry | null;
} {
  // 1. Check nearest city with coordinates within its radius
  let bestCity: {
    governorate: GovernorateEntry;
    city: CityEntry;
    distanceKm: number;
  } | null = null;

  for (const gov of TUNISIA_GOVERNORATES) {
    for (const city of gov.cities) {
      if (city.lat === undefined || city.lng === undefined) continue;
      const dist = haversineKm(lat, lng, city.lat, city.lng);
      const radius = city.radiusKm ?? 12;
      if (dist <= radius) {
        if (!bestCity || dist < bestCity.distanceKm) {
          bestCity = { governorate: gov, city, distanceKm: dist };
        }
      }
    }
  }

  if (bestCity) {
    return { governorate: bestCity.governorate, city: bestCity.city };
  }

  // 2. Fallback: smallest-area governorate bbox containing (lng, lat), tie-broken by nearest center
  const containing = TUNISIA_GOVERNORATES.filter((gov) =>
    bboxContains(gov.bbox, lat, lng),
  );

  if (containing.length > 0) {
    containing.sort((a, b) => {
      const areaDiff = bboxArea(a.bbox) - bboxArea(b.bbox);
      if (Math.abs(areaDiff) > 1e-6) return areaDiff;
      const distA = haversineKm(lat, lng, a.center[1], a.center[0]);
      const distB = haversineKm(lat, lng, b.center[1], b.center[0]);
      return distA - distB;
    });
    return { governorate: containing[0], city: null };
  }

  // 3. Coastal edge fallback inside TUNISIA_BBOX: nearest governorate center
  let nearestGov = TUNISIA_GOVERNORATES[0];
  let nearestDist = Infinity;
  for (const gov of TUNISIA_GOVERNORATES) {
    const dist = haversineKm(lat, lng, gov.center[1], gov.center[0]);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestGov = gov;
    }
  }
  return { governorate: nearestGov, city: null };
}

/** Check whether finite coordinates fall within the Tunisia bounding box. */
export function isInTunisiaBbox(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= TUNISIA_BBOX[1] &&
    lat <= TUNISIA_BBOX[3] &&
    lng >= TUNISIA_BBOX[0] &&
    lng <= TUNISIA_BBOX[2]
  );
}

/**
 * Detect canonical Tunisian governorate, delegation/city, and whether a venue
 * is located in Tunisia using coordinates and/or multilingual address/text.
 */
export function detectTunisiaLocation(
  input: TunisiaLocationInput,
): TunisiaLocationResult {
  const hasCoords =
    typeof input.latitude === "number" &&
    typeof input.longitude === "number" &&
    Number.isFinite(input.latitude) &&
    Number.isFinite(input.longitude);

  // Step 1: Non-Tunisia coordinates definitively override ambiguous text
  if (hasCoords && !isInTunisiaBbox(input.latitude!, input.longitude!)) {
    return { governorate: null, city: null, inTunisia: false };
  }

  // Step 2: Coordinate lookup if inside Tunisia
  const coordMatch = hasCoords
    ? detectFromCoordinates(input.latitude!, input.longitude!)
    : null;

  // Step 3: Text lookup across address then text
  const addressRes = detectFromText(input.address ?? "", true);
  const textRes = detectFromText(input.text ?? "", false);
  const hasExplicitTunisiaIndicator =
    addressRes.hasExplicitTunisiaIndicator || textRes.hasExplicitTunisiaIndicator;
  const hasCountryIndicator =
    addressRes.hasCountryIndicator || textRes.hasCountryIndicator;
  const hasValidAddressLocality = Boolean(
    addressRes.best && !addressRes.best.isStreetPrefixed,
  );
  // Venue name / bio text foreign words (e.g. "Café de Paris", "Pizzeria Roma") must not
  // veto a non-street-prefixed Tunisian locality matched in input.address
  const hasForeignIndicator =
    addressRes.hasForeignIndicator ||
    (textRes.hasForeignIndicator && !hasValidAddressLocality);

  let textMatch: TextCandidate | null = null;
  if (addressRes.best && textRes.best) {
    if (addressRes.best.isStreetPrefixed !== textRes.best.isStreetPrefixed) {
      textMatch = addressRes.best.isStreetPrefixed ? textRes.best : addressRes.best;
    } else {
      textMatch =
        addressRes.best.score >= textRes.best.score
          ? addressRes.best
          : textRes.best;
    }
  } else {
    textMatch = addressRes.best ?? textRes.best;
  }

  // Step 4: Reconcile coordinates and text
  if (coordMatch) {
    if (
      textMatch &&
      textMatch.fromAddress &&
      !textMatch.isStreetPrefixed &&
      textMatch.city &&
      !textMatch.isGenericTunis
    ) {
      const sameGov = textMatch.governorate.code === coordMatch.governorate.code;
      const maxOverrideKm = coordMatch.city && !sameGov ? 5 : 25;
      const closeToCoords =
        textMatch.city.lat !== undefined &&
        textMatch.city.lng !== undefined &&
        haversineKm(
          input.latitude!,
          input.longitude!,
          textMatch.city.lat,
          textMatch.city.lng,
        ) <= maxOverrideKm;

      if (sameGov || closeToCoords) {
        return {
          governorate: textMatch.governorate.name,
          city: textMatch.city.name,
          inTunisia: true,
        };
      }
    }

    return {
      governorate: coordMatch.governorate.name,
      city: coordMatch.city?.name ?? null,
      inTunisia: true,
    };
  }

  // Step 5: Text-only classification (no coordinates)
  if (hasForeignIndicator && !hasExplicitTunisiaIndicator) {
    return { governorate: null, city: null, inTunisia: false };
  }

  if (textMatch) {
    if (textMatch.isStreetPrefixed) {
      return {
        governorate: null,
        city: null,
        inTunisia: hasCountryIndicator,
      };
    }

    let resolvedCity = textMatch.city?.name ?? null;
    // Upgrade generic Tunis to "Médina de Tunis" when bare Arabic "المدينة العتيقة" is present
    // (without letting it hijack non-Tunis cities like Sousse, Sfax, Kairouan, etc.)
    if (
      textMatch.governorate.name === "Tunis" &&
      (resolvedCity === null || resolvedCity === "Tunis")
    ) {
      const medinaSource =
        input.address && input.address.trim()
          ? normalizeMultilingualText(input.address)
          : normalizeMultilingualText(input.text ?? "");
      if (findWholeWordOccurrences(medinaSource, "المدينه العتيقه").length > 0) {
        resolvedCity = "Médina de Tunis";
      }
    }

    return {
      governorate: textMatch.governorate.name,
      city: resolvedCity,
      inTunisia: true,
    };
  }

  return {
    governorate: null,
    city: null,
    inTunisia: hasCountryIndicator,
  };
}
