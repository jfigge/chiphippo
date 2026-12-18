/*
 * Copyright 2026 Jason Figge
 *
 * This file is part of Chip Hippo.
 *
 * Chip Hippo is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free
 * Software Foundation, either version 3 of the License, or (at your option)
 * any later version.
 *
 * Chip Hippo is distributed in the hope that it will be useful, but WITHOUT
 * ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or
 * FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public License for
 * more details.
 *
 * You should have received a copy of the GNU General Public License along
 * with Chip Hippo. If not, see <https://www.gnu.org/licenses/>.
 */

// picture.js — a desktop as a PICTURE: the pure half of Desktop ▸ Export's
// SVG and PDF entries. The other formats here turn a document into another
// tool's file; these two keep it as Chip Hippo draws it, as vector artwork,
// for a page, a README or a print.
//
// There are two things to draw — the breadboard and the derived schematic —
// and two files to draw them into, so four menu entries, each a PICTURE id:
//
//   breadboard-svg  breadboard-pdf  schematic-svg  schematic-pdf
//
// The drawing itself needs a laid-out page (components/picture-svg.js, run in
// an off-screen frame by components/picture-frame.js). What is HERE needs no
// DOM: which pictures there are, the values a computed style is written as,
// how references are kept apart when many drawings become one, and how big a
// page a drawing gets. Main turns an SVG into a PDF (app/picture-pdf.js).

/** The pictures, in menu order. `view` is what is drawn, `type` the file. */
export const PICTURES = Object.freeze(
  ["breadboard", "schematic"].flatMap((view) =>
    ["svg", "pdf"].map((type) =>
      Object.freeze({ id: `${view}-${type}`, view, type }),
    ),
  ),
);

/** The picture an Export To payload names, or null (another tool's format). */
export function pictureFor(id) {
  return PICTURES.find((p) => p.id === id) ?? null;
}

// ── Numbers ───────────────────────────────────────────────────────────────────

/** A coordinate as it is written: four decimals at most, no trailing zeros,
    and never "-0". A hundredth of a world unit is the document's own grid, so
    four places of a pixel loses nothing that was drawn. */
export function num(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0";
  const text = n.toFixed(4).replace(/\.?0+$/, "");
  return text === "-0" ? "0" : text;
}

/** A 2×3 matrix `{a,b,c,d,e,f}` as a transform attribute — or "" for the
    identity, which is no attribute at all. */
export function matrixAttr(m, eps = 1e-6) {
  const near = (v, to) => Math.abs(v - to) < eps;
  if (near(m.a, 1) && near(m.b, 0) && near(m.c, 0) && near(m.d, 1)) {
    if (near(m.e, 0) && near(m.f, 0)) return "";
    return `translate(${num(m.e)} ${num(m.f)})`;
  }
  // Six places for the linear part: a scale is small and multiplies every
  // coordinate under it.
  const lin = (v) => String(Number(v.toFixed(6)));
  return `matrix(${lin(m.a)} ${lin(m.b)} ${lin(m.c)} ${lin(m.d)} ${num(m.e)} ${num(m.f)})`;
}

// ── Colours ───────────────────────────────────────────────────────────────────

const hex2 = (v) =>
  Math.max(0, Math.min(255, Math.round(v)))
    .toString(16)
    .padStart(2, "0");

/**
 * A computed colour as `{ hex, alpha }`, or null when it is not one this
 * reads (a paint server, a keyword). A browser reports every colour it has
 * resolved as `rgb()`/`rgba()`, or as `color(srgb …)` when it came out of a
 * `color-mix()`. Written apart — a hex and an opacity — because that pair is
 * what every tool that opens an SVG understands; `rgba()` in a fill is not.
 */
export function parseColor(text) {
  const value = String(text ?? "").trim();
  if (value === "transparent") return { hex: "#000000", alpha: 0 };
  let m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(value); // prettier-ignore
  let scale = 1;
  if (!m) {
    m = /^color\(\s*srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(value); // prettier-ignore
    scale = 255;
  }
  if (!m) return null;
  const alpha =
    m[4] == null
      ? 1
      : m[4].endsWith("%")
        ? parseFloat(m[4]) / 100
        : parseFloat(m[4]);
  return {
    hex: `#${hex2(m[1] * scale)}${hex2(m[2] * scale)}${hex2(m[3] * scale)}`,
    alpha: Math.max(0, Math.min(1, alpha)),
  };
}

/** The `#id` a `url(...)` value points at within its own document, or null. */
export function urlRef(text) {
  const m = /^url\(\s*["']?([^"')]*)["']?\s*\)/.exec(String(text ?? "").trim());
  if (!m) return null;
  const hash = m[1].indexOf("#");
  return hash < 0 ? null : m[1].slice(hash + 1);
}

/**
 * A computed PAINT (fill or stroke) with its opacity folded in:
 * `{ paint, opacity }` where `paint` is "none", a hex, or `url(#id)` with the
 * id passed through `ref` (so one drawing's `#grid` cannot answer another's).
 * A colour that is wholly transparent is "none": it paints nothing, and saying
 * so is what lets a shape that only catches the pointer be left out.
 */
export function paintOf(value, opacity, ref = (id) => id) {
  const text = String(value ?? "").trim();
  const own = Number.parseFloat(opacity);
  const factor = Number.isFinite(own) ? Math.max(0, Math.min(1, own)) : 1;
  if (!text || text === "none") return { paint: "none", opacity: 1 };
  const id = urlRef(text);
  if (id != null) return { paint: `url(#${ref(id)})`, opacity: factor };
  const colour = parseColor(text);
  if (!colour) return { paint: text, opacity: factor };
  const alpha = colour.alpha * factor;
  if (alpha <= 0) return { paint: "none", opacity: 1 };
  return { paint: colour.hex, opacity: Number(alpha.toFixed(4)) };
}

/** A computed length list ("4px, 2px", "none") as an attribute ("4 2"). */
export function lengthList(text) {
  const value = String(text ?? "").trim();
  if (!value || value === "none") return "none";
  return value
    .split(/[\s,]+/)
    .map((part) => (part.endsWith("%") ? part : num(parseFloat(part))))
    .join(" ");
}

// ── Pages ─────────────────────────────────────────────────────────────────────

/** A PDF page's longest side, in CSS pixels: the format's own limit is 200
    inches, and this stays a little inside it. */
export const MAX_PAGE_PX = 19000;

/**
 * The page a drawing of `width` × `height` pixels is printed on: its own
 * size, a pixel to a pixel — scaled down, both ways alike, only when it would
 * not fit the largest page a PDF may have.
 * @returns {{ width:number, height:number, scale:number }}
 */
export function pageFor(width, height, max = MAX_PAGE_PX) {
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const scale = Math.min(1, max / w, max / h);
  return {
    width: Math.ceil(w * scale),
    height: Math.ceil(h * scale),
    scale,
  };
}

/**
 * Group the boxes of a run of text into its LINES: each `{ text, left, top,
 * bottom }`, in reading order. `boxes[i]` is character i's box (`null` for one
 * the layout dropped — a collapsed space, the newline itself); a character
 * whose box starts above or below the line being built starts the next one.
 * @param {string[]} chars
 * @param {Array<{left:number, top:number, bottom:number}|null>} boxes
 */
export function linesOf(chars, boxes) {
  const lines = [];
  let line = null;
  chars.forEach((ch, i) => {
    const box = boxes[i];
    if (!box) return;
    const height = box.bottom - box.top;
    if (line && Math.abs(box.top - line.top) < height / 2) {
      line.text += ch;
      return;
    }
    line = { text: ch, left: box.left, top: box.top, bottom: box.bottom };
    lines.push(line);
  });
  for (const l of lines) l.text = l.text.replace(/\s+$/, "");
  return lines.filter((l) => l.text.length > 0);
}
