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

// picture-svg.js — what a desk surface DRAWS, as one standalone SVG.
//
// A desk is not one drawing. It is a stack of HTML layers holding hundreds of
// small SVGs — a board, a chip, the wire sheet — each placed and turned by
// CSS and coloured by the stylesheet's classes and tokens, with a few HTML
// boxes (a note, the LCD's canvas) between them. `drawPicture` walks that tree
// once, in paint order, and writes the same picture as a single SVG that needs
// no stylesheet, no class and no script:
//
//   · every small SVG becomes a group carrying the one matrix that put it
//     where it was (`getScreenCTM`, with the surface's own camera taken out);
//   · every element is written with the paint it RESOLVED to — a fill, a
//     stroke, a font — as plain attributes, and only where it differs from
//     what it would inherit, so a board's thousand holes cost one colour;
//   · what paints nothing is left out: a wire's wide transparent hit stroke, a
//     hidden badge, a tooltip. That is the rule that keeps the editor's
//     affordances out of the picture; `skip` names the few that DO paint
//     (a routed wire's bend knobs);
//   · an HTML box is redrawn: a background and border as a rect, its text as
//     real `<text>` a line at a time where the layout broke it, a canvas as an
//     embedded image.
//
// It reads layout (computed styles, boxes, matrices), so it runs against a
// rendered page — the off-screen frame, scripts/picture.js — and has no test
// under jsdom; the values it writes are model/export/picture.js's, which do.

import {
  lengthList,
  linesOf,
  matrixAttr,
  num,
  paintOf,
  urlRef,
} from "../model/export/picture.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";
const XML_NS = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";

/** Elements that draw a shape of their own. */
const SHAPES = new Set(["rect", "circle", "ellipse", "line", "path", "polygon", "polyline"]); // prettier-ignore
/** Elements that say nothing a picture needs. */
const LEFT_OUT = new Set(["title", "desc", "metadata", "script", "style", "foreignObject"]); // prettier-ignore
/** Inside these a shape is geometry, whatever it is painted with. */
const GEOMETRY_ONLY = "clipPath";

/** The paint every SVG starts from — what a drawing's root inherits. */
const INITIAL_PAINT = Object.freeze({
  fill: "#000000",
  "fill-opacity": "1",
  "fill-rule": "nonzero",
  stroke: "none",
  "stroke-opacity": "1",
  "stroke-width": "1",
  "stroke-linecap": "butt",
  "stroke-linejoin": "miter",
  "stroke-miterlimit": "4",
  "stroke-dasharray": "none",
  "stroke-dashoffset": "0",
  "paint-order": "normal",
});
const FILL_ONLY = ["fill-opacity", "fill-rule"];
const STROKE_ONLY = ["stroke-opacity", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset"]; // prettier-ignore

/** Attributes this writes from the resolved style, so the source's own are
    not copied (a class may have overridden them). */
const RESOLVED = new Set([
  ...Object.keys(INITIAL_PAINT),
  "opacity",
  "transform",
  "clip-path",
  "mask",
  "filter",
  "visibility",
  "display",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "letter-spacing",
  "text-anchor",
  "dominant-baseline",
  "text-decoration",
  "stop-color",
  "stop-opacity",
  "vector-effect",
  "color",
  "pointer-events",
  "cursor",
]);

/** Geometry a stylesheet may set in place of the attribute. */
const CSS_GEOMETRY = Object.freeze({
  rect: ["x", "y", "width", "height", "rx", "ry"],
  circle: ["cx", "cy", "r"],
  ellipse: ["cx", "cy", "rx", "ry"],
  image: ["x", "y", "width", "height"],
});

/** A lone number carrying float noise ("59.400000000000006"). */
const NOISY_NUMBER = /^-?\d*\.\d{5,}$/;

const isSvg = (node) => node.namespaceURI === SVG_NS;
const px = (text) => Number.parseFloat(text) || 0;

/**
 * Draw `surface` — a DeskView's `.desk-surface` and everything in it.
 *
 * @param {HTMLElement} surface
 * @param {object} [opts]
 * @param {string} [opts.skip] - a selector for what is left out although it
 *   paints (editor affordances, the interaction overlay).
 * @param {number} [opts.padding] - clear space around the drawing, in pixels.
 * @param {string} [opts.title] - the picture's `<title>`.
 * @returns {Promise<{svg:string, width:number, height:number}|null>} null
 *   when nothing on the surface paints.
 */
export async function drawPicture(
  surface,
  { skip = "", padding = 10, title = "" } = {},
) {
  const doc = surface.ownerDocument;
  const view = doc.defaultView;
  const make = (name) => doc.createElementNS(SVG_NS, name);

  // The surface carries the camera: a translate and one uniform zoom, about
  // its own top-left corner. Taking it out leaves WORLD pixels.
  const origin = surface.getBoundingClientRect();
  const camera = new view.DOMMatrix(view.getComputedStyle(surface).transform);
  const zoom = camera.a || 1;
  const toWorld = new view.DOMMatrix()
    .scale(1 / zoom)
    .translate(-origin.left, -origin.top);
  const worldBox = (r) => ({
    x: (r.left - origin.left) / zoom,
    y: (r.top - origin.top) / zoom,
    width: r.width / zoom,
    height: r.height / zoom,
  });

  const content = make("g");
  const images = []; // <image>s whose picture is still a URL
  let drawings = 0; // small SVGs written, for their id prefix
  let clips = 0;
  let widestStroke = 0;
  let measure = null; // a 2D context, for an HTML line's baseline

  let linked = false; // whether anything written uses xlink:href

  const skipped = (el) => Boolean(skip) && el.matches(skip);
  /** `xlink:href`, the spelling every tool that opens an SVG still reads. */
  const link = (out, value) => {
    linked = true;
    out.setAttributeNS(XLINK_NS, "xlink:href", value);
  };

  // ── SVG ────────────────────────────────────────────────────────────────

  /** The paint `cs` resolves to, in the output's terms. Where there is no
      fill (or no stroke) the properties that only describe one are whatever
      the output already inherits: nothing to say, and nothing said. */
  const paintState = (cs, inherited, ref) => {
    const fill = paintOf(cs.fill, cs.fillOpacity, ref);
    const stroke = paintOf(cs.stroke, cs.strokeOpacity, ref);
    const state = {
      fill: fill.paint,
      "fill-opacity": num(fill.opacity),
      "fill-rule": cs.fillRule,
      stroke: stroke.paint,
      "stroke-opacity": num(stroke.opacity),
      "stroke-width": num(px(cs.strokeWidth)),
      "stroke-linecap": cs.strokeLinecap,
      "stroke-linejoin": cs.strokeLinejoin,
      "stroke-miterlimit": num(cs.strokeMiterlimit),
      "stroke-dasharray": lengthList(cs.strokeDasharray),
      "stroke-dashoffset": num(px(cs.strokeDashoffset)),
      "paint-order": cs.paintOrder || "normal",
    };
    if (state.fill === "none") {
      for (const k of FILL_ONLY) state[k] = inherited[k];
    }
    if (state.stroke === "none") {
      for (const k of STROKE_ONLY) state[k] = inherited[k];
    }
    return state;
  };

  const writePaint = (out, state, inherited) => {
    for (const key of Object.keys(INITIAL_PAINT)) {
      if (state[key] !== inherited[key]) out.setAttribute(key, state[key]);
    }
  };

  /** Whether a shape with this paint leaves a mark. */
  const paints = (state) =>
    state.fill !== "none" ||
    (state.stroke !== "none" && Number(state["stroke-width"]) > 0);

  /** The properties nothing inherits. */
  const writeOwn = (el, out, cs, ref) => {
    if (cs.opacity !== "1") out.setAttribute("opacity", num(cs.opacity));
    for (const [prop, attr] of [
      ["clipPath", "clip-path"],
      ["mask", "mask"],
    ]) {
      const id = urlRef(cs[prop]);
      if (id != null) out.setAttribute(attr, `url(#${ref(id)})`);
    }
    const filter = cs.filter;
    if (filter && filter !== "none") {
      const id = urlRef(filter);
      // A filter of the document's own is a reference like any other; a CSS
      // function (drop-shadow, …) has no attribute form, so it stays a style.
      if (id != null) out.setAttribute("filter", `url(#${ref(id)})`);
      else out.style.setProperty("filter", filter);
    }
    if (cs.mixBlendMode && cs.mixBlendMode !== "normal") {
      out.style.setProperty("mix-blend-mode", cs.mixBlendMode);
    }
    if (cs.vectorEffect && cs.vectorEffect !== "none") {
      out.setAttribute("vector-effect", cs.vectorEffect);
    }
    if (el.localName === "stop") {
      const stop = paintOf(cs.stopColor, cs.stopOpacity);
      out.setAttribute("stop-color", stop.paint === "none" ? "#000000" : stop.paint); // prettier-ignore
      if (stop.paint === "none") out.setAttribute("stop-opacity", "0");
      else if (stop.opacity !== 1) out.setAttribute("stop-opacity", num(stop.opacity)); // prettier-ignore
    }
  };

  /** How text is set. A `<text>` says all of it — it is then a whole thing a
      vector editor can lift out — and a `<tspan>` only what it changes. */
  const fontState = (cs) => ({
    "font-family": cs.fontFamily,
    "font-size": num(px(cs.fontSize)),
    "font-weight": cs.fontWeight,
    "font-style": cs.fontStyle,
    "letter-spacing": cs.letterSpacing === "normal" ? "0" : num(px(cs.letterSpacing)), // prettier-ignore
    "text-anchor": cs.textAnchor,
    "dominant-baseline": cs.dominantBaseline,
    "text-decoration": cs.textDecorationLine || "none",
    "font-variant-numeric": cs.fontVariantNumeric || "normal",
  });
  const FONT_DEFAULTS = {
    "font-weight": "400",
    "font-style": "normal",
    "letter-spacing": "0",
    "text-anchor": "start",
    "dominant-baseline": "auto",
    "text-decoration": "none",
    "font-variant-numeric": "normal",
  };
  const writeFont = (out, state, inherited) => {
    for (const [key, value] of Object.entries(state)) {
      if (value === (inherited ? inherited[key] : FONT_DEFAULTS[key])) continue;
      // No attribute form: only CSS knows this one.
      if (key === "font-variant-numeric") out.style.setProperty(key, value);
      else out.setAttribute(key, value);
    }
  };

  /** An element's own transform — attribute or stylesheet, origin and all —
      as the one matrix between its parent's space and its own. */
  const localTransform = (el, cs) => {
    if (cs.transform === "none") return "";
    const mine = el.getCTM?.();
    const parents = el.parentNode?.getCTM?.();
    if (mine && parents) {
      return matrixAttr(parents.inverse().multiply(mine));
    }
    // Not rendered itself (inside a pattern, a clip path): what it says.
    return el.getAttribute("transform") ?? "";
  };

  const copyAttributes = (el, out, ref) => {
    for (const attr of el.attributes) {
      const name = attr.name;
      if (
        name === "class" ||
        name === "style" ||
        name === "id" ||
        name === "tabindex" ||
        name === "role" ||
        name === "href" ||
        name === "xlink:href" ||
        name.startsWith("data-") ||
        name.startsWith("aria-") ||
        name.startsWith("on") ||
        RESOLVED.has(name)
      ) {
        continue;
      }
      const id = urlRef(attr.value);
      if (id != null) out.setAttribute(name, `url(#${ref(id)})`);
      else if (NOISY_NUMBER.test(attr.value))
        out.setAttribute(name, num(attr.value)); // prettier-ignore
      else out.setAttribute(name, attr.value);
    }
    if (el.id) out.setAttribute("id", ref(el.id));
    const href = el.getAttribute("href") ?? el.getAttributeNS(XLINK_NS, "href");
    if (href == null) return;
    if (href.startsWith("#")) {
      link(out, `#${ref(href.slice(1))}`);
    } else if (el.localName === "image") {
      if (href.startsWith("data:")) {
        link(out, href);
      } else {
        linked = true;
        images.push({ out, url: new URL(href, doc.baseURI).href });
      }
    }
  };

  const cssGeometry = (el, out, cs) => {
    for (const prop of CSS_GEOMETRY[el.localName] ?? []) {
      const value = cs.getPropertyValue(prop);
      if (!value.endsWith("px")) continue;
      const n = px(value);
      const said = el.getAttribute(prop);
      if (said == null ? n !== 0 : Math.abs(px(said) - n) > 1e-6) {
        out.setAttribute(prop, num(n));
      }
    }
  };

  /**
   * Write `el` (an element inside a drawing) into `parent`.
   * @param {object} ctx - `{ paint, font, ref, scale, defs }`: what the
   *   output inherits here, this drawing's id prefixer, its scale to world
   *   pixels, and whether a shape here is kept whatever it paints.
   */
  const drawSvg = (el, parent, ctx) => {
    const name = el.localName;
    if (LEFT_OUT.has(name) || skipped(el)) return;
    const cs = view.getComputedStyle(el);
    if (cs.display === "none") return;
    const template = ctx.defs || name === "defs" || name === "pattern" || name === "symbol" || name === "marker" || name === "mask" || name === "linearGradient" || name === "radialGradient" || name === "filter"; // prettier-ignore
    if (!template && px(cs.opacity) === 0 && cs.opacity !== "") return;

    const state = paintState(cs, ctx.paint, ctx.ref);
    const isShape = SHAPES.has(name);
    if (isShape && !template && ctx.geometry !== true) {
      if (cs.visibility !== "visible" || !paints(state)) return;
    }
    if (name === "text" && cs.visibility !== "visible") return;

    const out = make(name);
    copyAttributes(el, out, ctx.ref);
    cssGeometry(el, out, cs);
    const transform = localTransform(el, cs);
    if (transform) out.setAttribute("transform", transform);
    writePaint(out, state, ctx.paint);
    writeOwn(el, out, cs, ctx.ref);

    let font = ctx.font;
    if (name === "text" || name === "tspan" || name === "textPath") {
      font = fontState(cs);
      writeFont(out, font, name === "text" ? null : ctx.font);
      if (cs.whiteSpace.startsWith("pre")) {
        out.setAttributeNS(XML_NS, "xml:space", "preserve");
      }
    }
    if (isShape && state.stroke !== "none") {
      widestStroke = Math.max(
        widestStroke,
        Number(state["stroke-width"]) * ctx.scale,
      );
    }

    const inner = {
      ...ctx,
      paint: state,
      font,
      defs: template,
      geometry: ctx.geometry === true || name === GEOMETRY_ONLY,
    };
    const textual = name === "text" || name === "tspan" || name === "textPath";
    for (const child of el.childNodes) {
      if (child.nodeType === 1 && isSvg(child)) drawSvg(child, out, inner);
      else if (child.nodeType === 3 && textual) {
        out.append(doc.createTextNode(child.data));
      }
    }
    // A group that ended up holding nothing says nothing.
    if ((name === "g" || name === "a") && !out.childNodes.length) return;
    if (name === "text" && !out.textContent.trim()) return;
    parent.append(out);
  };

  /** One small SVG, as a group in world pixels. */
  const drawRoot = (root, parent) => {
    const ctm = root.getScreenCTM();
    if (!ctm) return;
    const cs = view.getComputedStyle(root);
    const index = (drawings += 1);
    const ref = (id) => `d${index}-${id}`;
    const matrix = toWorld.multiply(ctm);
    const group = make("g");
    const transform = matrixAttr(matrix);
    if (transform) group.setAttribute("transform", transform);
    if (px(cs.opacity) < 1) group.setAttribute("opacity", num(cs.opacity));

    // An SVG clips to its own box unless its stylesheet says otherwise; the
    // group it becomes has no box, so the clip is said.
    if (cs.overflow !== "visible") {
      const vb = root.hasAttribute("viewBox") ? root.viewBox.baseVal : null;
      const box = vb ?? { x: 0, y: 0, width: px(cs.width), height: px(cs.height) }; // prettier-ignore
      const clip = make("clipPath");
      const id = `clip${(clips += 1)}`;
      clip.setAttribute("id", id);
      const rect = make("rect");
      for (const k of ["x", "y", "width", "height"]) {
        rect.setAttribute(k, num(box[k]));
      }
      clip.append(rect);
      group.append(clip);
      group.setAttribute("clip-path", `url(#${id})`);
    }

    const state = paintState(cs, INITIAL_PAINT, ref);
    writePaint(group, state, INITIAL_PAINT);
    const ctx = {
      paint: state,
      font: null,
      ref,
      scale: Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c)),
      defs: false,
      geometry: false,
    };
    const before = group.childNodes.length;
    for (const child of root.children) drawSvg(child, group, ctx);
    if (group.childNodes.length > before) parent.append(group);
  };

  // ── HTML ───────────────────────────────────────────────────────────────

  /** A box's background and border, as a rect. */
  const drawBox = (el, parent, cs) => {
    const fill = paintOf(cs.backgroundColor, 1);
    const edge = cs.borderTopStyle === "none" ? 0 : px(cs.borderTopWidth);
    const stroke = edge > 0 ? paintOf(cs.borderTopColor, 1) : { paint: "none" };
    if (fill.paint === "none" && stroke.paint === "none") return;
    const box = worldBox(el.getBoundingClientRect());
    if (!(box.width > 0 && box.height > 0)) return;
    const line = stroke.paint === "none" ? 0 : edge / zoom;
    const rect = make("rect");
    rect.setAttribute("x", num(box.x + line / 2));
    rect.setAttribute("y", num(box.y + line / 2));
    rect.setAttribute("width", num(Math.max(0, box.width - line)));
    rect.setAttribute("height", num(Math.max(0, box.height - line)));
    const radius = cs.borderTopLeftRadius.endsWith("%")
      ? (px(cs.borderTopLeftRadius) / 100) * Math.min(box.width, box.height)
      : px(cs.borderTopLeftRadius) / zoom;
    const r = Math.max(0, Math.min(radius, box.width / 2, box.height / 2) - line / 2); // prettier-ignore
    if (r > 0) rect.setAttribute("rx", num(r));
    rect.setAttribute("fill", fill.paint);
    if (fill.paint !== "none" && fill.opacity !== 1) {
      rect.setAttribute("fill-opacity", num(fill.opacity));
    }
    if (line > 0) {
      rect.setAttribute("stroke", stroke.paint);
      rect.setAttribute("stroke-width", num(line));
      if (stroke.opacity !== 1) {
        rect.setAttribute("stroke-opacity", num(stroke.opacity));
      }
      widestStroke = Math.max(widestStroke, line);
    }
    parent.append(rect);
  };

  /** A canvas, as the picture it holds. */
  const drawCanvas = (el, parent, cs) => {
    const box = worldBox(el.getBoundingClientRect());
    if (!(box.width > 0 && box.height > 0)) return;
    let data = "";
    try {
      data = el.toDataURL("image/png");
    } catch {
      return; // a canvas that cannot be read is left out, not a failure
    }
    const image = make("image");
    for (const k of ["x", "y", "width", "height"]) {
      image.setAttribute(k, num(box[k]));
    }
    image.setAttribute("preserveAspectRatio", "none");
    if (cs.imageRendering === "pixelated") {
      image.style.setProperty("image-rendering", "pixelated");
    }
    link(image, data);
    parent.append(image);
  };

  /** A run of HTML text, as one `<text>` per line the layout made of it. */
  const drawText = (node, parent, cs) => {
    if (!node.data.trim() || cs.visibility !== "visible") return;
    const fill = paintOf(cs.color, 1);
    if (fill.paint === "none") return;
    const chars = [...node.data];
    const range = doc.createRange();
    const boxes = [];
    let at = 0;
    for (const ch of chars) {
      range.setStart(node, at);
      range.setEnd(node, (at += ch.length));
      const r = range.getClientRects()[0];
      boxes.push(r && (r.width > 0 || !/\s/.test(ch)) ? r : null);
    }
    const lines = linesOf(chars, boxes);
    if (!lines.length) return;

    // Where the baseline sits in a line's box: the font's own ascent, with
    // whatever the box is taller than the font shared above and below.
    measure ??= doc.createElement("canvas").getContext("2d");
    let ascent = px(cs.fontSize) * 0.8;
    let descent = px(cs.fontSize) * 0.2;
    if (measure) {
      measure.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const m = measure.measureText("Hg");
      if (m.fontBoundingBoxAscent) {
        ascent = m.fontBoundingBoxAscent;
        descent = m.fontBoundingBoxDescent;
      }
    }
    const font = fontState(cs);
    font["text-anchor"] = "start";
    font["dominant-baseline"] = "auto";
    for (const line of lines) {
      const height = line.bottom - line.top;
      const baseline = line.top + (height - (ascent + descent)) / 2 + ascent;
      const text = make("text");
      text.setAttribute("x", num((line.left - origin.left) / zoom));
      text.setAttribute("y", num((baseline - origin.top) / zoom));
      text.setAttribute("fill", fill.paint);
      if (fill.opacity !== 1) text.setAttribute("fill-opacity", num(fill.opacity)); // prettier-ignore
      writeFont(text, font, null);
      text.setAttributeNS(XML_NS, "xml:space", "preserve");
      text.append(doc.createTextNode(line.text));
      parent.append(text);
    }
  };

  const drawHtml = (el, parent) => {
    if (skipped(el)) return;
    if (isSvg(el)) {
      if (el.localName === "svg") drawRoot(el, parent);
      return;
    }
    const cs = view.getComputedStyle(el);
    if (cs.display === "none") return;
    const opacity = cs.opacity === "" ? 1 : px(cs.opacity);
    if (opacity <= 0) return;
    // Everything this element holds shares its opacity, so it is said once,
    // on a group around them.
    const host = opacity < 1 ? make("g") : parent;
    if (host !== parent) host.setAttribute("opacity", num(opacity));
    const seen = cs.visibility === "visible";
    if (seen && el.localName === "canvas") drawCanvas(el, host, cs);
    else if (seen) drawBox(el, host, cs);
    for (const child of el.childNodes) {
      if (child.nodeType === 3) drawText(child, host, cs);
      else if (child.nodeType === 1) drawHtml(child, host);
    }
    if (host !== parent && host.childNodes.length) parent.append(host);
  };

  for (const child of surface.children) drawHtml(child, content);
  if (!content.childNodes.length) return null;

  // Pictures still named by URL are read in: a standalone file has nowhere
  // to fetch them from.
  await Promise.all(images.map((job) => embedImage(job, doc)));

  // The drawing's extent is the browser's own answer for what was written —
  // the output, not the source, so nothing left out can widen it. A bounding
  // box is of the geometry; the widest stroke covers what overhangs it.
  const svg = make("svg");
  if (linked) svg.setAttributeNS(XMLNS_NS, "xmlns:xlink", XLINK_NS);
  svg.append(content);
  const stage = doc.createElement("div");
  stage.style.cssText =
    "position:absolute;left:0;top:0;width:0;height:0;overflow:hidden";
  stage.append(svg);
  doc.body.append(stage);
  let box;
  try {
    box = content.getBBox();
  } finally {
    stage.remove();
  }
  if (!(box.width > 0 || box.height > 0)) return null;
  const pad = padding + widestStroke / 2;
  const width = Math.ceil(box.width + 2 * pad);
  const height = Math.ceil(box.height + 2 * pad);
  svg.setAttribute("viewBox", `${num(box.x - pad)} ${num(box.y - pad)} ${width} ${height}`); // prettier-ignore
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  if (title) {
    const label = make("title");
    label.textContent = title;
    svg.prepend(label);
  }
  const text = new view.XMLSerializer().serializeToString(svg);
  return {
    svg: `<?xml version="1.0" encoding="UTF-8"?>\n${text}\n`,
    width,
    height,
  };
}

/**
 * Replace an `<image>`'s URL with the picture itself. Read as it is where the
 * page may fetch its own files (the web build) — an SVG stays an SVG — and
 * otherwise redrawn through a canvas, which a page can always do with a
 * picture of its own. One that can be read neither way is dropped.
 */
async function embedImage({ out, url }, doc) {
  let data = null;
  try {
    const res = await fetch(url);
    if (res.ok) data = await blobUrl(await res.blob());
  } catch {
    data = null;
  }
  if (!data) {
    try {
      const img = new doc.defaultView.Image();
      img.src = url;
      await img.decode();
      // Enough pixels for print, whatever size the file says it is.
      const scale = Math.max(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight, 1)); // prettier-ignore
      const canvas = doc.createElement("canvas");
      canvas.width = Math.round((img.naturalWidth || 256) * scale);
      canvas.height = Math.round((img.naturalHeight || 256) * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      data = canvas.toDataURL("image/png");
    } catch {
      data = null;
    }
  }
  if (data) out.setAttributeNS(XLINK_NS, "xlink:href", data);
  else out.remove();
}

function blobUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
