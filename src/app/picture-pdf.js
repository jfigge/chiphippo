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

/**
 * picture-pdf.js — an exported picture (an SVG the renderer drew,
 * web/scripts/components/picture-svg.js) as a one-page PDF.
 *
 * Chromium already knows how to print vector artwork, so there is no PDF
 * library here: the SVG is set in a bare page exactly its own size, loaded in
 * a window nobody sees, and printed (`webContents.printToPDF`). Lines stay
 * lines and text stays text, with the fonts it used subset into the file.
 *
 *   checkPicture  what main will accept as a picture at all — artwork only:
 *                 no script, no handler, nothing fetched from anywhere. The
 *                 renderer's writer produces nothing else; this is main not
 *                 taking that on trust for a file it writes or a page it loads.
 *   printPage     the page: the SVG, the bundled Inter face it names (the
 *                 print window is not the app's page, so it has to be given),
 *                 one `@page` of the picture's size.
 *   renderPdf     load, wait for the fonts, print, check, clean up.
 *
 * The page goes through a temp file because a `data:` URL the length of a
 * drawing plus a font is past what Chromium will navigate to.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");
// require(esm): dependency-free, as menu-actions.js is.
const { pageFor } = require("../web/scripts/model/export/picture.js");
const { isWebBuild } = require("./store-build");

/** The UI face every label that is not monospace is set in (web/fonts/). */
const FONT_FILE = path.join(
  __dirname,
  "..",
  "web",
  "fonts",
  "Inter-VariableFont_opsz,wght.ttf",
);
/** How long a print may take before it is given up on. */
const PRINT_TIMEOUT_MS = 60000;

/** What a picture may not hold. Each is something a drawing never needs and
    a page could be made to act on. */
const FORBIDDEN = [
  /<\s*(script|foreignObject|iframe|object|embed|audio|video|link|meta|base|style)\b/i,
  /<!(DOCTYPE|ENTITY)/i,
  /\son[a-z]+\s*=/i,
  /(javascript|vbscript)\s*:/i,
];
/** A link is to something in the file itself, or is a picture IN the file. */
const LINK = /\s(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const LOCAL_LINK = /^(#|data:image\/(png|jpeg|gif|webp|svg\+xml)[;,])/i;
/** `url(...)` — a paint server, clip or mask — names an id in the file. */
const URL_REF = /url\(\s*(["']?)([^"')]*)\1\s*\)/gi;

/**
 * The size of a picture this will take, or null: an SVG document whose root
 * states its pixel size, holding artwork and nothing else.
 * @param {unknown} svg
 * @returns {{ width:number, height:number }|null}
 */
function checkPicture(svg) {
  if (typeof svg !== "string") return null;
  const root = /^\s*(?:<\?xml[^>]*\?>\s*)?<svg\b([^>]*)>/.exec(svg);
  if (!root || !/\sxmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(root[1])) {
    return null;
  }
  const size = (name) => {
    const m = new RegExp(`\\s${name}="(\\d+(?:\\.\\d+)?)"`).exec(root[1]);
    return m ? Number(m[1]) : NaN;
  };
  const width = size("width");
  const height = size("height");
  if (!(width > 0 && height > 0)) return null;
  // The MARKUP is what is checked, never the text between it: a note may say
  // "one = 1" or quote a URL. (The writer escapes `<` and `>` everywhere, so
  // a tag is exactly what lies between a pair of them.)
  const markup = (svg.match(/<[^>]*>/g) ?? []).join("\n");
  if (FORBIDDEN.some((re) => re.test(markup))) return null;
  for (const m of markup.matchAll(LINK)) {
    if (!LOCAL_LINK.test(m[1] ?? m[2] ?? "")) return null;
  }
  for (const m of markup.matchAll(URL_REF)) {
    if (!m[2].startsWith("#")) return null;
  }
  return { width, height };
}

/**
 * The page a picture is printed from.
 * @param {string} svg - a checked picture.
 * @param {{ width:number, height:number }} page - its page, in CSS pixels.
 * @param {Buffer|null} font - the Inter face's bytes, when it could be read.
 */
function printPage(svg, page, font) {
  const face = font
    ? `@font-face{font-family:"Inter";font-weight:100 900;font-style:normal;` +
      `src:url(data:font/ttf;base64,${font.toString("base64")}) format("truetype")}`
    : "";
  const box = `width:${page.width}px;height:${page.height}px`;
  return [
    "<!doctype html>",
    '<html><head><meta charset="utf-8">',
    // Nothing loads but what is written into this file.
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">`,
    "<title>Chip Hippo</title>",
    `<style>${face}@page{size:${page.width}px ${page.height}px;margin:0}`,
    `html,body{margin:0;padding:0;${box};overflow:hidden;background:#fff}`,
    `body>svg{display:block;${box}}`,
    "*{-webkit-print-color-adjust:exact;print-color-adjust:exact}</style>",
    "</head><body>",
    svg.replace(/^\s*<\?xml[^>]*\?>\s*/, ""),
    "</body></html>",
  ].join("\n");
}

/** How many pages a PDF Chromium printed holds (its page objects are plain
    dictionaries, never inside a compressed stream). */
function pageCount(pdf) {
  return (pdf.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length;
}

/**
 * Print a picture.
 *
 * @param {string} svg
 * @param {object} deps
 * @param {typeof import("electron").BrowserWindow} deps.BrowserWindow
 * @param {string} deps.tempDir - where the page's file may live for a moment.
 * @param {(file: string) => Buffer} [deps.readFont]
 * @param {number} [deps.timeoutMs]
 * @returns {Promise<Buffer>} the PDF.
 */
async function renderPdf(svg, deps) {
  const { BrowserWindow, tempDir, timeoutMs = PRINT_TIMEOUT_MS } = deps;
  const readFont = deps.readFont ?? ((file) => fs.readFileSync(file));
  const size = checkPicture(svg);
  if (!size) throw new Error("not a picture");
  if (isWebBuild()) {
    // A browser prints through its own dialog, not a window of ours; the
    // web build's menus do not offer a PDF (components/project-tabs.js).
    throw new Error("PDF export needs the desktop app");
  }
  const page = pageFor(size.width, size.height);
  let font = null;
  if (/font-family="[^"]*\bInter\b/.test(svg)) {
    try {
      font = readFont(FONT_FILE);
    } catch {
      font = null; // the system's own sans-serif stands in
    }
  }

  const file = path.join(tempDir, `chiphippo-picture-${randomUUID()}.html`);
  fs.writeFileSync(file, printPage(svg, page, font), "utf8");
  const win = new BrowserWindow({
    show: false,
    width: 800,
    height: 600,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // A session of its own, kept nowhere.
      partition: "chiphippo-picture",
    },
  });
  let timer = null;
  try {
    const printed = (async () => {
      await win.loadFile(file);
      // A face is fetched when text first asks for it, which the load event
      // does not wait for.
      await win.webContents.executeJavaScript(
        "document.fonts.ready.then(() => true)",
      );
      return win.webContents.printToPDF({
        printBackground: true,
        preferCSSPageSize: true,
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
        pageSize: { width: page.width / 96, height: page.height / 96 },
      });
    })();
    const late = new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("printing timed out")), timeoutMs); // prettier-ignore
    });
    const pdf = Buffer.from(await Promise.race([printed, late]));
    if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") {
      throw new Error("the page did not print");
    }
    if (pageCount(pdf) !== 1) throw new Error("the picture did not fit a page");
    return pdf;
  } finally {
    clearTimeout(timer);
    if (!win.isDestroyed()) win.destroy();
    fs.rmSync(file, { force: true });
  }
}

module.exports = { checkPicture, printPage, pageCount, renderPdf, FONT_FILE };
