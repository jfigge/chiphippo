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

// site-meta.mjs — what every generated page of the website says about itself
// to a link preview, a search engine or an AI assistant: the share card (the
// Open Graph and Twitter image tags) and the description a guide page is
// given. Shared by build-docs.mjs, build-chips-page.mjs and
// build-release-notes.mjs so the pages cannot disagree; website/index.html
// writes the same card by hand, and tests/website-nav.test.js holds both to
// the picture's real size.
//
// Plain Node with no dependencies (build-chips-page.mjs must not need marked).
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** The guide's pictures — copied to website/docs/images/ by build-docs.mjs. */
const IMAGES = resolve(ROOT, "src/web/docs/images");

export const SITE_URL = "https://chiphippo.com";

/** The site's own share picture: the guide's overview screenshot, the whole window with a circuit on the desk. */
export const SHARE_IMAGE = "overview.png";
export const SHARE_IMAGE_ALT =
  "Chip Hippo's window: the parts tray beside a breadboard holding a 74LS161 4-bit counter, wired to a 5 V supply and a 2 Hz clock, with a row of LEDs on its outputs.";

const esc = (s) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/**
 * A PNG's pixel size, read from its IHDR (width and height, big-endian, at
 * bytes 16 and 20). Null for a file that is missing or not a PNG.
 * @param {string} file
 * @returns {{width: number, height: number} | null}
 */
export function pngSize(file) {
  let png;
  try {
    png = readFileSync(file);
  } catch {
    return null;
  }
  if (png.length < 24 || png.toString("latin1", 1, 4) !== "PNG") return null;
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/**
 * The share-card tags for a page: one of the guide's pictures by file name
 * (the site's own when none is named, or the one named is not there), with
 * the size the file really has — a client reserves that space — and a
 * description of what it shows.
 * @param {{image?: string, alt?: string, indent?: string}} [opts]
 * @returns {string} the `<meta>` lines, no trailing newline.
 */
export function shareCard({ image, alt, indent = "  " } = {}) {
  let name = image;
  let size = name ? pngSize(resolve(IMAGES, name)) : null;
  let says = alt;
  if (!size) {
    name = SHARE_IMAGE;
    size = pngSize(resolve(IMAGES, name));
    says = SHARE_IMAGE_ALT;
  }
  if (!size) throw new Error(`site-meta: ${name} is not a PNG in ${IMAGES}`);
  const url = `${SITE_URL}/docs/images/${name}`;
  const text = esc(says || SHARE_IMAGE_ALT);
  return [
    `<meta property="og:image" content="${url}" />`,
    `<meta property="og:image:width" content="${size.width}" />`,
    `<meta property="og:image:height" content="${size.height}" />`,
    `<meta property="og:image:alt" content="${text}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:image" content="${url}" />`,
    `<meta name="twitter:image:alt" content="${text}" />`,
  ]
    .map((line) => indent + line)
    .join("\n");
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " }; // prettier-ignore

/** Rendered HTML as the plain words it shows. */
export function plainText(html) {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_m, k) => ENTITIES[k])
    .replace(/\s+/g, " ")
    .trim();
}

/** The longest a description runs before a search result cuts it. */
export const DESCRIPTION_MAX = 160;

/**
 * A page's description: its opening paragraph in plain words — the whole
 * sentences that fit, or, when the first alone is too long, its words up to
 * the limit and an ellipsis. Empty for a page that opens with no prose.
 * @param {string} bodyHtml - the page's rendered body.
 * @param {number} [max]
 */
export function describe(bodyHtml, max = DESCRIPTION_MAX) {
  let text = "";
  for (const [, inner] of bodyHtml.matchAll(/<p>([\s\S]*?)<\/p>/g)) {
    text = plainText(inner);
    if (text) break;
  }
  if (text.length <= max) return text;
  // Whole sentences, as many as fit.
  let end = 0;
  for (const m of text.matchAll(/[.!?](?=\s)/g)) {
    if (m.index + 1 > max) break;
    end = m.index + 1;
  }
  if (end >= 60) return text.slice(0, end);
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(" ")).replace(/[\s,;:—–-]+$/, "")}…`;
}

/** A page's first picture from the guide's own images: `{image, alt}`. */
export function firstImage(bodyHtml) {
  const m = /<img\b[^>]*\bsrc="images\/([\w.-]+\.png)"[^>]*>/.exec(bodyHtml);
  if (!m) return {};
  const alt = /\balt="([^"]*)"/.exec(m[0]);
  return { image: m[1], alt: alt ? plainText(alt[1]) : "" };
}
