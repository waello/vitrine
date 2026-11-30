/**
 * Zero-dependency binary PDF 1.4 & valid JPEG generator for opaque-box E2E fixtures.
 * Uses only Node built-in Buffer.
 *
 * Generated PDFs have:
 *  - `%PDF-1.4` header
 *  - Type1 Helvetica font with WinAnsiEncoding (supports French accents via octal escapes)
 *  - Multi-page support (Catalog, Pages, Page + Content stream per page)
 *  - Byte-accurate `xref` table, `trailer`, `startxref`, and `%%EOF`
 *  - 100% extractable by `unpdf` / PDF.js
 */

/**
 * Escapes a string into PDF WinAnsi literal string bytes.
 * Handles French diacritics (`é`, `è`, `ê`, `à`, `ç`, `ô`, `î`, `û`, `œ`->`oe`, etc.)
 * using octal WinAnsi codes so PDF.js / `unpdf` decodes them accurately.
 */
export function pdfEscapeWinAnsi(str) {
  const normalized = String(str)
    .replace(/\u0153/g, "oe")
    .replace(/\u0152/g, "OE")
    .replace(/\u2019|\u2018/g, "'")
    .replace(/\u2013|\u2014/g, "-")
    .replace(/\u20ac/g, "EUR");

  let out = "";
  for (const ch of normalized) {
    const code = ch.charCodeAt(0);
    if (ch === "\\" || ch === "(" || ch === ")") {
      out += "\\" + ch;
    } else if (code >= 32 && code <= 126) {
      out += ch;
    } else if (code >= 160 && code <= 255) {
      out += "\\" + code.toString(8).padStart(3, "0");
    } else {
      out += " ";
    }
  }
  return out;
}

/**
 * Builds a valid, byte-accurate binary PDF 1.4 Buffer from lines of text.
 *
 * @param {string[] | string[][]} pages - Either an array of lines (single page) or array of pages (each an array of lines).
 * @returns {Buffer}
 */
export function buildMinimalMenuPdf(pages) {
  const rawPages = Array.isArray(pages) && pages.length > 0 ? pages : [["Menu"]];
  const pageList = Array.isArray(rawPages[0]) ? rawPages : [rawPages];

  const objects = [];
  const pageRefs = pageList.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageRefs}] /Count ${pageList.length} >>\nendobj\n`,
  );
  objects.push(
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n",
  );

  pageList.forEach((lines, i) => {
    const pageObjNum = 4 + i * 2;
    const streamObjNum = 5 + i * 2;
    const ops = ["BT", "/F1 12 Tf", "50 760 Td", "16 TL"];
    const safeLines = Array.isArray(lines) && lines.length > 0 ? lines : [""];
    safeLines.forEach((line, idx) => {
      ops.push(`(${pdfEscapeWinAnsi(line)}) Tj${idx < safeLines.length - 1 ? " T*" : ""}`);
    });
    ops.push("ET");
    const stream = ops.join("\n") + "\n";
    const len = Buffer.byteLength(stream, "latin1");
    objects.push(
      `${pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamObjNum} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${streamObjNum} 0 obj\n<< /Length ${len} >>\nstream\n${stream}endstream\nendobj\n`,
    );
  });

  let out = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += obj;
  }
  const xrefPos = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    out += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/**
 * Structurally verifies a PDF Buffer has valid magic header, accurate xref offsets, and %%EOF.
 */
export function verifyPdfStructure(buf) {
  if (!Buffer.isBuffer(buf)) return { ok: false, reason: "not_a_buffer" };
  const text = buf.toString("latin1");
  if (!text.startsWith("%PDF-1.4\n")) return { ok: false, reason: "missing_header" };
  if (!text.trimEnd().endsWith("%%EOF")) return { ok: false, reason: "missing_eof" };
  const match = text.match(/startxref\n(\d+)\n%%EOF/);
  if (!match) return { ok: false, reason: "missing_startxref" };
  const startxref = Number(match[1]);
  const actualXref = text.indexOf("xref\n");
  if (actualXref !== startxref) {
    return { ok: false, reason: `xref_offset_mismatch:${actualXref}!=${startxref}` };
  }
  const objOffsets = [...text.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  if (objOffsets.length < 5) return { ok: false, reason: "too_few_objects" };
  for (let i = 0; i < objOffsets.length; i++) {
    const expectedPrefix = `${i + 1} 0 obj`;
    if (!text.slice(objOffsets[i], objOffsets[i] + expectedPrefix.length + 4).startsWith(expectedPrefix)) {
      return { ok: false, reason: `obj_offset_mismatch:${i + 1}` };
    }
  }
  return { ok: true, objectCount: objOffsets.length, xrefOffset: startxref };
}

/**
 * Minimal valid 1x1 baseline JPEG image buffer (starts with FFD8, ends with FFD9).
 */
export const MINIMAL_JPEG_BUFFER = Buffer.from(
  "ffd8ffe000104a46494600010101004800480000ffdb0043000302020302020303030304030304050805050404050a070706080c0a0c0c0b0a0b0b0d0e12100d0e110e0b0b1016101113141515150c0f171816141812141514ffc0000b080001000101011100ffc40014000100000000000000000000000000000009ffc40014100100000000000000000000000000000000ffda0008010100003f00d2cf20ffd9",
  "hex",
);

export function verifyJpegStructure(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  return (
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[buf.length - 2] === 0xff &&
    buf[buf.length - 1] === 0xd9
  );
}
