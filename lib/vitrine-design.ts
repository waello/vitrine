import type { CSSProperties } from "react";
import type { Venue } from "./vitrine";

export const layouts = [
  { id: "courtyard", name: "Courtyard", description: "A full-bleed cover with a quiet, classic menu.", photo: "/courtyard.webp" },
  { id: "bistro", name: "Bistro", description: "An airy split layout with your story beside the cover.", photo: "/bistro.webp" },
  { id: "after-dark", name: "After Dark", description: "A dark editorial layout built around a dramatic gallery cover.", photo: "/after-dark.webp" },
] as const;

export const typography = [
  { id: "auto", name: "Template default" },
  { id: "serif", name: "Editorial serif" },
  { id: "sans", name: "Modern sans serif" },
  { id: "condensed", name: "Bold condensed" },
] as const;

export const accentPalette = [
  { color: "#333d26", name: "Olive" },
  { color: "#873c2a", name: "Terracotta" },
  { color: "#563b67", name: "Plum" },
  { color: "#204362", name: "Deep blue" },
  { color: "#b07337", name: "Amber" },
  { color: "#aa304e", name: "Rose" },
];

export type Layout = typeof layouts[number]["id"];
export type Design = { layout: Layout; font: typeof typography[number]["id"]; accent: string; headline: string; cta: string; logo: string; showMenu: boolean; showVisit: boolean };

export function defaultAccent(layout: Layout, theme: string) {
  if (layout === "after-dark") return "#e0ad74";
  if (layout === "bistro" || theme === "clay") return "#873c2a";
  return theme === "ink" ? "#292b54" : "#333d26";
}

export function defaultDesign(): Design {
  return { layout: "courtyard", font: "auto", accent: "", headline: "", cta: "", logo: "", showMenu: true, showVisit: true };
}

export function draftVenueDesign(layout: Layout, pizzeria: boolean): Design {
  const design = { ...defaultDesign(), layout };
  return pizzeria && layout === "bistro" ? { ...design, font: "serif", accent: "#354131" } : design;
}

export function readDesign(encoded: string): Design {
  const defaults = defaultDesign();
  try {
    const v = JSON.parse(encoded) as Partial<Design> | null;
    if (!v) return defaults;
    return {
      ...defaults, ...v,
      layout: layouts.find(item => item.id === v.layout)?.id ?? defaults.layout,
      font: typography.find(item => item.id === v.font)?.id ?? defaults.font,
      accent: /^#[0-9a-f]{6}$/i.test(v.accent ?? "") ? v.accent! : "",
    };
  } catch { return defaults; }
}

export function demoDesign(layout: Layout) {
  const treatment = layouts.find(item => item.id === layout) ?? layouts[0];
  const details = {
    courtyard: { headline: "A seat in the courtyard.", accent: "#333d26" },
    bistro: { headline: "The good things are made here.", accent: "#873c2a" },
    "after-dark": { headline: "Stay a little longer.", accent: "#e0ad74" },
  };
  return { photo: treatment.photo, design: { ...defaultDesign(), ...details[layout], layout } };
}

function relativeLuminance(hex: string) {
  const linear = [1, 3, 5].map(i => {
    const value = parseInt(hex.slice(i, i + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

export function venueClass(venue: Pick<Venue, "theme">, design: Design) {
  return `hosted theme-${venue.theme} venue-layout-${design.layout} venue-font-${design.font}`;
}

export function venueColors(design: Design): CSSProperties | undefined {
  if (!design.accent) return undefined;
  const lum = relativeLuminance(design.accent);
  return { "--venue-accent": design.accent, "--accent-ink": lum > 0.179 ? "#000000" : "#ffffff" } as CSSProperties;
}
