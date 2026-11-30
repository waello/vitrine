import type { SVGProps } from "react";

const shapes = {
  link: <><path d="M10 13a4 4 0 0 0 6 .5l4-4a4 4 0 0 0-6-5l-2 2"/><path d="M14 11a4 4 0 0 0-6-.5l-4 4a4 4 0 0 0 6 5l2-2"/></>,
  window: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18m-13 0v11"/></>,
  grid: <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
  calendar: <><rect x="4" y="6" width="16" height="15" rx="2"/><path d="M4 11h16M8 3v6m8-6v6m-7 6h2m3 0h2"/></>,
  book: <><path d="M4 19V5a2 2 0 0 1 2-2h14v18H6a2 2 0 0 1 0-4h14M8 7h8m-8 4h5"/></>,
  table: <><rect x="5" y="7" width="14" height="10" rx="2"/><path d="M9 3h6m-6 18h6M2 10v4m20-4v4"/></>,
  pin: <><path d="M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2"/></>,
  instagram: <><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5h.01"/></>,
  music: <><path d="M14 4v12a4 4 0 1 1-4-4m4-8c.5 3 2.5 5 6 5"/></>,
  check: <path d="m5 12 4 4L19 6"/>,
  plus: <path d="M12 5v14M5 12h14"/>,
  eye: <><path d="M2 12s3.5-6.5 10-6.5 10 6.5 10 6.5-3.5 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/></>,
  chevron: <path d="m7 10 5 5 5-5"/>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  settings: <><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.5" fill="currentColor"/><circle cx="15" cy="17" r="2.5" fill="currentColor"/></>,
  edit: <><path d="m14 5 5 5M4 20l4.5-1L20 7.5a2.5 2.5 0 0 0-3.5-3.5L5 15.5 4 20Z"/></>,
  phone: <path d="m6 4 3-1 2 5-2 2a14 14 0 0 0 5 5l2-2 5 2-1 3c-.3 1.2-1.4 2-2.6 1.8C9.5 18.6 5.4 14.5 4.2 6.6 4 5.4 4.8 4.3 6 4Z"/>,
  upload: <><path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></>,
  globe: <><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></>,
  people: <><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-15a3 3 0 0 1 0 6m2 3a4 4 0 0 1 3 4v2"/></>,
  qr: <><path d="M3 3h6v6H3zm12 0h6v6h-6zM3 15h6v6H3zm9 0h3v3h-3zm6 0h3v6h-3zm-6-3h6m-6 9h3m6-9v1"/><path d="M6 6h.01M18 6h.01M6 18h.01"/></>,
  bell: <><path d="M18 8a6 6 0 0 0-12 0c0 6-2 7-2 8h16c0-1-2-2-2-8m-8 12a2 2 0 0 0 4 0"/></>,
  receipt: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3zm3 5h6m-6 4h6"/></>,
  spark: <><path d="M12 2c0 6 4 10 10 10-6 0-10 4-10 10 0-6-4-10-10-10 6 0 10-4 10-10Z"/></>,
  search: <><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></>,
  download: <path d="M12 4v11m-4-4 4 4 4-4M5 17v3h14v-3"/>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
};

export function Icon({ name, ...props }: SVGProps<SVGSVGElement> & { name: keyof typeof shapes }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{shapes[name]}</svg>;
}

export function Brand({ small = false }: { small?: boolean }) {
  return <a href="/" className={small ? "brand brand-small" : "brand"} aria-label="Vitrine home"><span className="brand-mark"><img src="/vitrine.svg" width="34" height="34" alt=""/></span>Vitrine<span className="brand-period">.</span></a>;
}
