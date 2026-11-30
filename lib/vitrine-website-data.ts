import type { MenuDraftRow } from "./vitrine-menu-import";

export type WebsiteImport = {
  source: string;
  mapsCid?: string;
  name: string;
  address: string;
  phone: string;
  description: string;
  currency: string;
  menu: MenuDraftRow[];
  menuUrl: string;
  menuPages?: string[];
  orderingLink?: string;
  photos: { url: string; source: string; alt: string }[];
  reviews: { excerpt: string; source: string }[];
  reviewUrl: string;
  menuImage?: { url: string; data: string; type: string };
};
