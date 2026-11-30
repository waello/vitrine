"use client";

import { useEffect, useRef, useState } from "react";
import type { Table } from "../lib/vitrine";
import { Icon } from "./vitrine-ui";

type Graphic = { size: number; path: string };

const xml = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[character]!);

function printableCard(graphic: Graphic, business: string, table: string) {
  const brandSize = Math.min(52, Math.floor(855 / Math.max(10, business.length) * 1.55));
  const tableSize = Math.min(38, Math.floor(855 / Math.max(10, table.length) * 1.55));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1240" width="100mm" height="124mm">
    <rect width="1000" height="1240" fill="white"/><rect x="32" y="32" width="936" height="1176" rx="30" fill="none" stroke="#172234" stroke-width="3"/>
    <g text-anchor="middle" fill="#172234" font-family="Arial, sans-serif"><text x="500" y="151" font-size="${brandSize}" font-weight="700">${xml(business)}</text>
    <text x="500" y="218" font-size="${tableSize}">${xml(table)}</text><text x="500" y="1110" font-size="42" font-weight="700">Scan to view the menu</text></g>
    <svg x="126" y="273" width="748" height="748" viewBox="0 0 ${graphic.size} ${graphic.size}" shape-rendering="crispEdges"><path d="${graphic.path}" fill="#000"/></svg>
  </svg>`;
}

export function TableQrDialog({ table, slug, business, published, onClose }: {
  table: Table; slug: string; business: string; published: boolean; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [link, setLink] = useState("");
  const [graphic, setGraphic] = useState<Graphic | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const route = `/s/${slug}/table/${table.id}`;

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    let cancelled = false;
    const absolute = new URL(route, window.location.origin).href;
    setLink(absolute);
    import("qrcode").then(qr => {
      if (cancelled) return;
      const { modules } = qr.create(absolute, { errorCorrectionLevel: "M" });
      const size = modules.size;
      const commands: string[] = [];
      for (let row = 0; row < size; row++) {
        for (let column = 0; column < size; column++) {
          if (modules.get(row, column)) commands.push(`M${column + 4} ${row + 4}h1v1h-1z`);
        }
      }
      setGraphic({ size: size + 8, path: commands.join("") });
    }).catch(() => { if (!cancelled) setError("The QR code could not be generated."); });
    return () => { cancelled = true; };
  }, [route]);

  function download() {
    if (!graphic) return;
    const file = new Blob([printableCard(graphic, business, table.name)], { type: "image/svg+xml" });
    const address = URL.createObjectURL(file);
    const anchor = document.createElement("a");
    anchor.href = address;
    anchor.download = `${slug}-${table.id.slice(0, 8)}-table-card.svg`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(address), 6000);
  }

  return <dialog className="qr-dialog" ref={dialog} aria-labelledby="qr-dialog-title" onClose={onClose}>
    <div className="qr-dialog-head"><div><p className="eyebrow"><span/> TABLE QR CODE</p><h2 id="qr-dialog-title">{table.name}</h2><p>{table.area}</p></div><form method="dialog"><button className="button button-neutral" aria-label="Close QR code"><Icon name="close"/></button></form></div>
    <div className="qr-ticket">
      <b>{business}</b><span>{table.name}</span>
      {graphic ? <svg role="img" aria-label={`QR code for ${table.name}`} viewBox={`0 0 ${graphic.size} ${graphic.size}`} shapeRendering="crispEdges"><path d={graphic.path} fill="#000"/></svg> : <p>{error || "Generating QR code…"}</p>}
      <strong>Scan to view the menu</strong>
    </div>
    {!published && <p className="form-help">Publish the venue website before sharing this table code with guests.</p>}
    <div className="qr-actions"><button className="button button-primary" type="button" onClick={download} disabled={!graphic}><Icon name="download"/> Download print card</button><a className="button button-neutral" href={route} target="_blank" rel="noreferrer">Open table menu</a></div>
    <div className="qr-link"><label><span className="sr-only">Table link</span><input readOnly value={link} onFocus={event => event.target.select()}/></label><button type="button" className="text-button" onClick={async () => {
      try { await navigator.clipboard.writeText(link); setNotice("Link copied."); }
      catch { setNotice("Select the address to copy it."); }
    }} disabled={!link}>Copy link</button></div>
    {notice && <p className="form-help" role="status">{notice}</p>}
  </dialog>;
}
