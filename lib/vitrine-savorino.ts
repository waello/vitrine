import type { MenuReference } from "./vitrine-menu-references";

const savorinoPage = "https://restaurantguru.com/Savorino-La-Marsa-La-Marsa/menu";
const cdn = "https://menu02.restaurantguru.com/";
const checkedPhotos = ["m1/Savorino-La-Marsa-menu-49o.jpg", "m8/menu-Savorino-La-Marsa-erg.jpg", "m8/Savorino-La-Marsa-menu-to8.jpg"].map(path => cdn + path);

// Transcribed from the linked menu photographs. Conflicting and unpriced items are omitted.
const checkedSections: [string, [string, number][]][] = [
  ["Salades", [["Salade chèvre chaud",30],["Salade César",28],["Salade Burrata",36],["Poké Bowl avocat saumon",30],["Poké Bowl poulet gourmet",26]]],
  ["Pâtes", [["Penne poulet pesto",34],["Tagliatelles saumon",38],["Ravioli à la viande",38],["Ravioli 3 fromages",38]]],
  ["Crêpes", [["Crêpe jambon fromage",16],["Crêpe poulet champignons",20],["Crêpe tunisienne",18],["Crêpe Nutella",16],["Crêpe Nutella banane",19],["Crêpe Nutella amandes",20],["Crêpe Nutella, amandes, fruits frais",21]]],
  ["Pancakes", [["Pancakes Nutella",18],["Pancakes fruits frais & Nutella",20],["Pancakes caramel beurre salé & noisettes",21]]],
  ["Gaufres", [["Gaufre Nutella",18],["Gaufre fruits frais & Nutella",21],["Gaufre caramel beurre salé & noisettes",24]]],
  ["Omelettes", [["Omelette thon, fromage",17],["Omelette fromage",14],["Omelette jambon, fromage",16]]],
  ["Paninis", [["Panini jambon, fromage",16],["Panini thon, fromage",18],["Panini poulet, fromage",18]]],
  ["Pain perdu", [["Pain perdu Nutella",18],["Pain perdu caramel beurre salé & noisettes",21]]],
  ["Suppléments", [["Œuf",2],["Fromage",3],["Jambon / Thon / Poulet",5],["Avocat",6]]],
  ["Boissons chaudes", [["Expresso intenso",6],["Double expresso",10],["Expresso Macchiato",6.5],["Americano",7],["Latté",8],["Chocolat chaud",12],["Café turc",8],["Thé à la menthe",6],["Thé aux amandes",10],["Thé aux pignons",14],["Infusion",7],["Thé Kayfi",8]]],
  ["Boissons froides", [["Eau minérale 0,5 L",3],["Eau minérale 1 L",5],["Eau gazéifiée",5],["Soda",6],["Citronnade maison",8],["Citronnade amande",12],["Jus d’orange frais",8],["Jus de fraise",10],["Boisson énergisante",14],["Virgin Mojito",15],["Hibiscus Royal",15],["Hibiscus Vanille",15]]],
];

const maps = {
  "name": "Savorino La Marsa",
  "address": "Residence Hannibal, La Marsa 2078, Tunisia",
  "phone": "+216 26 667 531",
  "source": "https://maps.app.goo.gl/sS3Pm8eEubpYy5uW9",
  "rating": 4.9,
  "reviewCount": 110,
  "photos": [
    "https://lh3.googleusercontent.com/grass-cs/AABkmLco_wwOOb1mzbgsWrelRZEOuB70LlDzsRQ16AiNnlugZ_zIWqzZoo0DvaWSJ0um2flcHBD8aMttGfvUEU5T5zyA0ypYyqc3GOjlcZUfx8xBf1JBgnO1lKkYjIVl7hU_KkHjCUiiG5OMM_Q=w203-h224-k-no",
    "https://lh3.googleusercontent.com/grass-cs/AABkmLcwjEMtUMj__nu3xRBH2IfPUIuCCOvPsBsE_u5Lk95x2tRzw15T6QA9xeUWlHAHm6g51FD50BG_vgUODVTGNy7oSq82ZHVw3TKkGfsjohPRjjZcu3DI1LI3S6wkRxgd0HRB1BtXJqrW4AJv=w203-h114-k-no",
    "https://lh3.googleusercontent.com/grass-cs/AABkmLdiCLANL9lfhBg5P5IaVkOeqoxN41bEFWA_DzHI3F5gUgvc-qXMxObGJtt__k-1uSYNRgv6hem56FjfFALOE6ZFvAO-A7WRutT5PuArV2GhfoHNMTcvtLHl4CPM8eVajCt-TfRAFHPJ-o4=w203-h152-k-no",
    "https://lh3.googleusercontent.com/grass-cs/AABkmLf41CHhQPa4pOR5dLZ-h8OUuw09CCQt4UIqMVAPpuxrWVjwF4kRju1ZIgEk4ReJp5EV45UsmQAsCmlQjEWP8iPV6VfCrND0u1y6jxlYEoK6dGvbQkEWkAZcOCMr8WtPRDwctOa3IL242yOM=w203-h239-k-no"
  ],
  "reviews": [
    "We had such a lovely time here!! The…",
    "An unforgettable dining experience! The food was absolutely…",
    "2026 Discovery! A beautiful place and and amazing…"
  ]
};

export const savorino: MenuReference = {
  name: maps.name, address: maps.address, phone: maps.phone, description: "Café et brunch à La Marsa",
  menuUrl: savorinoPage, menuPages: checkedPhotos, listingUrl: maps.source, maps,
  rating: String(maps.rating), ratings: maps.reviewCount, observed: "30 nov. 2026",
  hours: [{ label: "Lundi", time: "Fermé" }, { label: "Mardi – vendredi et dimanche", time: "08:00–22:00" },
    { label: "Samedi", time: "08:00–23:00" }],
  menu: checkedSections.flatMap(([category, rows]) => rows.map(([name, price]) => ({
    name, category, price: Math.round(price * 1000), details: "",
  }))),
};
