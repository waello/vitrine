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
};
