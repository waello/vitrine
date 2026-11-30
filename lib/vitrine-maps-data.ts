import type {
  ExtractedMenuItem,
  OpeningHoursEntry,
  SocialLinks,
} from "./schema/venue-ingestion";

export type MapsEvidence = {
  source: string;
  name: string;
  address: string;
  phone: string;
  rating: number | null;
  reviewCount: number | null;
  photos: string[];
  gallery?: string[];
  galleryTotal?: number;
  reviews: string[];
  // Optional M2 enrichments (fully backward-compatible)
  placeId?: string;
  cid?: string;
  featureId?: string;
  latitude?: number;
  longitude?: number;
  categories?: string[];
  kind?: "cafe" | "restaurant";
  description?: string;
  priceLevel?: string;
  hours?: OpeningHoursEntry[];
  ownerPosts?: string[];
  socialLinks?: SocialLinks;
  website?: string;
  menuUrl?: string;
  orderUrls?: string[];
  menuItems?: ExtractedMenuItem[];
};
