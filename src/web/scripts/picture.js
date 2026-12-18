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

// picture.js — the picture frame's script (picture.html): draw one desktop
// off screen and answer with it as an SVG.
//
// The frame is a page of its own so that the desk it builds shares NOTHING
// with the one on screen: its own modules (the catalog's custom chips, the
// i18n catalog), its own document (a pattern's `id` on one board cannot
// answer the other's), its own listeners — all of which go when the frame is
// removed. It has no bridge, so everything it needs arrives in ONE message
// from the page that made it (components/picture-frame.js):
//
//   → { type: "chiphippo:picture", view, doc, customChips, catalog, title }
//   ← { type: "chiphippo:picture-done", ok, svg, width, height }
//     or { …, ok: false, code: "empty" | "failed", error? }
//
// and it says `chiphippo:picture-ready` once, when it can be asked. It draws
// the DOCUMENT — a stopped desk, as a file holds it — so a picture never
// depends on what is running, selected or scrolled to on screen.

import { applyCatalog } from "./i18n.js";
import { setCustomChips } from "./catalog/index.js";
import { DeskDoc } from "./model/desk-doc.js";
import { DeskView } from "./components/desk-view.js";
import { DeskController } from "./components/desk-controller.js";
import { NetlistCache } from "./components/netlist-cache.js";
import { SchematicView } from "./components/schematic-view.js";
import { drawPicture } from "./components/picture-svg.js";

/** What paints on a desk and is the editor's, not the circuit's: the
    interaction overlay (rings, the tooltip, outlines), a routed wire's bend
    knobs and a bus's end handles. Everything else of the editor's paints
    nothing at rest and is left out by that alone (picture-svg.js). */
const DESK_SKIP = [".layer-overlay", ".wire-point", ".bus-end-handle"].join(
  ",",
);
/** …and on a schematic, the controls laid over the diagram. */
const SCHEMATIC_SKIP = [".schematic-hint", ".schematic-tools", ".desk-zoom"].join(","); // prettier-ignore

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

function stage() {
  const viewport = document.createElement("section");
  viewport.className = "desk-viewport picture-stage";
  document.body.replaceChildren(viewport);
  return viewport;
}

async function draw({ view, doc, customChips, catalog, title }) {
  applyCatalog(catalog ?? {});
  // Before the document: a part whose ref resolves to nothing is dropped on
  // load (catalog/index.js `setCustomChips`).
  setCustomChips(customChips ?? []);
  const deskDoc = new DeskDoc(doc ?? null);
  const viewport = stage();
  let surface;
  let skip;
  if (view === "schematic") {
    const schematic = new SchematicView(viewport, {
      doc: deskDoc,
      // By wiring alone, as the schematic on screen is drawn (app.js).
      netlist: new NetlistCache(deskDoc, { bridges: false }),
    });
    schematic.setVisible(true);
    surface = viewport.querySelector(".desk-surface");
    skip = SCHEMATIC_SKIP;
  } else {
    const deskView = new DeskView(viewport, {
      panOnEmptyDrag: false,
      camera: { cx: 0, cy: 0, zoom: 1 },
    });
    new DeskController({ viewport, deskView, deskDoc });
    surface = deskView.surface;
    skip = DESK_SKIP;
  }
  // The fonts a label is measured and set in, then a frame for the layout
  // every view has asked for to have happened.
  await document.fonts.ready;
  await nextFrame();
  await nextFrame();
  return drawPicture(surface, { skip, title });
}

window.addEventListener("message", async (event) => {
  if (event.source !== window.parent) return;
  const job = event.data;
  if (job?.type !== "chiphippo:picture") return;
  let answer;
  try {
    const picture = await draw(job);
    answer = picture ? { ok: true, ...picture } : { ok: false, code: "empty" };
  } catch (err) {
    console.error("[picture] drawing failed:", err);
    answer = { ok: false, code: "failed", error: String(err?.message ?? err) };
  }
  window.parent.postMessage({ type: "chiphippo:picture-done", ...answer }, "*");
});

window.parent.postMessage({ type: "chiphippo:picture-ready" }, "*");
