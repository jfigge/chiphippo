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

// export-picture.test.js — Desktop ▸ Export's SVG and PDF entries, the parts
// of them that need no laid-out page: the values a drawing is written in
// (model/export/picture.js), the menu's four entries, the frame's message
// protocol (components/picture-frame.js) and the exporter's road from a
// drawing to main (components/desktop-exporter.js). The drawing itself reads
// computed styles and boxes, which jsdom has none of; it is checked in the
// running app.

import test from "node:test";
import assert from "node:assert/strict";

import { resetDom } from "./jsdom-setup.js";
import {
  PICTURES,
  lengthList,
  linesOf,
  matrixAttr,
  num,
  pageFor,
  paintOf,
  parseColor,
  pictureFor,
  urlRef,
} from "../model/export/picture.js";
import {
  DESKTOP_ACTIONS,
  SEPARATOR,
  toPopupItems,
} from "../model/menu-actions.js";

const { DesktopExporter, pictureFileName } =
  await import("../components/desktop-exporter.js");
const { drawDesktopPicture } = await import("../components/picture-frame.js");

const settle = () => new Promise((r) => setTimeout(r, 0));

// ── The values ───────────────────────────────────────────────────────────────

test("a number is written short, and never as float noise or -0", () => {
  assert.equal(num(59.400000000000006), "59.4");
  assert.equal(num(3), "3");
  assert.equal(num(0.12345678), "0.1235");
  assert.equal(num(-0.00001), "0");
  assert.equal(num("12.50"), "12.5");
  assert.equal(num(NaN), "0");
});

test("a matrix is the shortest transform that says it", () => {
  assert.equal(matrixAttr({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }), "");
  assert.equal(
    matrixAttr({ a: 1, b: 0, c: 0, d: 1, e: 12.5, f: -3 }),
    "translate(12.5 -3)",
  );
  assert.equal(
    matrixAttr({ a: 10, b: 0, c: 0, d: 10, e: -380, f: 21.02 }),
    "matrix(10 0 0 10 -380 21.02)",
  );
  // A rail turned on end: the quarter turn survives.
  assert.equal(
    matrixAttr({ a: 6.1e-16, b: 10, c: -10, d: 6.1e-16, e: 35, f: 0 }),
    "matrix(0 10 -10 0 35 0)",
  );
});

test("a computed colour is read as a hex and an alpha", () => {
  assert.deepEqual(parseColor("rgb(242, 239, 231)"), { hex: "#f2efe7", alpha: 1 }); // prettier-ignore
  assert.deepEqual(parseColor("rgba(0, 0, 0, 0.25)"), { hex: "#000000", alpha: 0.25 }); // prettier-ignore
  assert.deepEqual(parseColor("rgb(10 20 30 / 50%)"), { hex: "#0a141e", alpha: 0.5 }); // prettier-ignore
  assert.deepEqual(parseColor("color(srgb 1 0.5 0 / 0.4)"), { hex: "#ff8000", alpha: 0.4 }); // prettier-ignore
  assert.deepEqual(parseColor("transparent"), { hex: "#000000", alpha: 0 });
  assert.equal(parseColor("none"), null);
  assert.equal(parseColor('url("#grid")'), null);
});

test("a paint folds its alpha into its opacity, and nothing is 'none'", () => {
  assert.deepEqual(paintOf("rgb(255, 0, 0)", "1"), { paint: "#ff0000", opacity: 1 }); // prettier-ignore
  assert.deepEqual(paintOf("rgba(255, 0, 0, 0.5)", "0.5"), { paint: "#ff0000", opacity: 0.25 }); // prettier-ignore
  // What a hit target is painted with: there, but nothing to see.
  assert.deepEqual(paintOf("rgba(0, 0, 0, 0)", "1"), { paint: "none", opacity: 1 }); // prettier-ignore
  assert.deepEqual(paintOf("rgb(0, 0, 0)", "0"), { paint: "none", opacity: 1 });
  assert.deepEqual(paintOf("none", "1"), { paint: "none", opacity: 1 });
  // A paint server is a reference, renamed with its drawing.
  assert.deepEqual(
    paintOf('url("#holes")', "1", (id) => `d3-${id}`),
    { paint: "url(#d3-holes)", opacity: 1 },
  );
});

test("a reference is read whatever the browser wrapped it in", () => {
  assert.equal(urlRef("url(#a)"), "a");
  assert.equal(urlRef('url("#a")'), "a");
  assert.equal(urlRef('url("file:///x/index.html#a")'), "a");
  assert.equal(urlRef("none"), null);
  assert.equal(urlRef("url(pic.png)"), null);
});

test("a dash list is written as numbers", () => {
  assert.equal(lengthList("4px, 2px"), "4 2");
  assert.equal(lengthList("0.5px 1.25px"), "0.5 1.25");
  assert.equal(lengthList("none"), "none");
});

test("a page is the drawing's own size until that is too big for a PDF", () => {
  assert.deepEqual(pageFor(803, 949), { width: 803, height: 949, scale: 1 });
  const wide = pageFor(40000, 10000, 20000);
  assert.equal(wide.width, 20000);
  assert.equal(wide.height, 5000);
  assert.equal(wide.scale, 0.5);
  assert.deepEqual(pageFor(0, NaN), { width: 1, height: 1, scale: 1 });
});

test("text is broken where the layout broke it", () => {
  const text = "ab cd\nef";
  const box = (left, top) => ({ left, top, bottom: top + 16 });
  const lines = linesOf(
    [...text],
    [
      box(10, 0),
      box(18, 0),
      box(26, 0), // the space the line ends on
      box(10, 16), // wrapped
      box(18, 16),
      null, // the newline itself has no box
      box(10, 32.2),
      box(18, 32),
    ],
  );
  assert.deepEqual(
    lines.map((l) => [l.text, l.left, l.top]),
    [
      ["ab", 10, 0],
      ["cd", 10, 16],
      ["ef", 10, 32.2],
    ],
  );
  assert.deepEqual(linesOf([" ", " "], [box(0, 0), box(4, 0)]), []);
});

// ── The menu ─────────────────────────────────────────────────────────────────

test("the four pictures are the menu's four entries, by payload", () => {
  assert.deepEqual(
    PICTURES.map((p) => p.id),
    ["breadboard-svg", "breadboard-pdf", "schematic-svg", "schematic-pdf"],
  );
  assert.equal(pictureFor("schematic-pdf").view, "schematic");
  assert.equal(pictureFor("schematic-pdf").type, "pdf");
  assert.equal(pictureFor("kicad"), null);
  const exportMenu = DESKTOP_ACTIONS.find(
    (a) => a.id === "desktop-export-menu",
  ).submenu;
  const offered = exportMenu
    .filter((a) => a !== SEPARATOR && pictureFor(a.payload))
    .map((a) => [a.id, a.payload, a.event]);
  assert.deepEqual(
    offered,
    PICTURES.map((p) => [`desktop-export-${p.id}`, p.id, "desktop-export-to"]),
  );
});

test("a menu with no handler for a picture leaves it out (the web's PDFs)", () => {
  const handlers = {
    "desktop-export": () => {},
    "desktop-export-breadboard-svg": () => {},
    "desktop-export-schematic-svg": () => {},
  };
  const items = toPopupItems(DESKTOP_ACTIONS, { label: (k) => k, handlers });
  const sub = items.find((i) => i.label === "menu.desktop.exportMenu").submenu;
  assert.deepEqual(
    sub.map((i) => (i.separator ? "—" : i.label)),
    [
      "menu.desktop.exportDesktop",
      "—",
      "menu.desktop.exportBreadboardSvg",
      "menu.desktop.exportSchematicSvg",
    ],
  );
});

// ── The frame ────────────────────────────────────────────────────────────────

/** Post `data` to the page as if the frame drawing for it had. */
function fromFrame(
  data,
  source = document.querySelector("iframe").contentWindow,
) {
  window.dispatchEvent(new window.MessageEvent("message", { data, source }));
}

test("the frame is asked once it is ready, answered from, and removed", async (t) => {
  resetDom();
  t.after(() => resetDom());
  const pending = drawDesktopPicture(
    {
      view: "schematic",
      doc: { boards: [] },
      customChips: [{ id: "c" }],
      title: "T",
    },
    { document },
  );
  const frame = document.querySelector("iframe.picture-frame");
  assert.ok(frame, "the frame is in the page while it draws");
  assert.equal(frame.getAttribute("aria-hidden"), "true");
  const asked = [];
  frame.contentWindow.postMessage = (msg) => asked.push(msg);

  // A stranger's message is not the frame's.
  fromFrame({ type: "chiphippo:picture-ready" }, window);
  assert.equal(asked.length, 0);

  fromFrame({ type: "chiphippo:picture-ready" });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].type, "chiphippo:picture");
  assert.equal(asked[0].view, "schematic");
  assert.deepEqual(asked[0].customChips, [{ id: "c" }]);
  assert.ok(
    asked[0].catalog,
    "the catalog goes with the job: the frame has no bridge",
  );

  fromFrame({ type: "chiphippo:picture-done", ok: true, svg: "<svg/>", width: 4, height: 3 }); // prettier-ignore
  assert.deepEqual(await pending, { ok: true, svg: "<svg/>", width: 4, height: 3 }); // prettier-ignore
  assert.equal(document.querySelector("iframe"), null, "and gone after");
});

test("a frame that draws nothing, fails or never answers says which", async (t) => {
  resetDom();
  t.after(() => resetDom());
  const empty = drawDesktopPicture(
    { view: "breadboard", doc: {} },
    { document },
  );
  fromFrame({ type: "chiphippo:picture-done", ok: false, code: "empty" });
  assert.deepEqual(await empty, { ok: false, code: "empty", error: undefined });

  const failed = drawDesktopPicture(
    { view: "breadboard", doc: {} },
    { document },
  );
  fromFrame({ type: "chiphippo:picture-done", ok: false, code: "failed", error: "boom" }); // prettier-ignore
  assert.deepEqual(await failed, { ok: false, code: "failed", error: "boom" });

  // "ok" with no drawing in it is not a drawing.
  const hollow = drawDesktopPicture(
    { view: "breadboard", doc: {} },
    { document },
  );
  fromFrame({ type: "chiphippo:picture-done", ok: true });
  assert.equal((await hollow).ok, false);

  const silent = await drawDesktopPicture(
    { view: "breadboard", doc: {} },
    { document, timeoutMs: 5 },
  );
  assert.deepEqual(silent, { ok: false, code: "timeout" });
  assert.equal(document.querySelector("iframe"), null);
});

// ── The exporter ─────────────────────────────────────────────────────────────

test("a picture's file is the desktop's name, a schematic's saying so", () => {
  const [bbSvg, bbPdf, schSvg, schPdf] = PICTURES;
  assert.equal(pictureFileName("Counter", bbSvg), "Counter.svg");
  assert.equal(pictureFileName("Counter", bbPdf), "Counter.pdf");
  assert.equal(pictureFileName("Counter", schSvg), "Counter-schematic.svg");
  assert.equal(pictureFileName("a/b:c", schPdf), "a_b_c-schematic.pdf");
  // The base main accepts is 60 characters, suffix included.
  const long = pictureFileName("x".repeat(80), schSvg);
  assert.equal(long.length, 60 + ".svg".length);
  assert.ok(long.endsWith("-schematic.svg"));
});

function rig({ drawn, answer = { ok: true, path: "/out/Counter.svg" } } = {}) {
  const calls = [];
  const jobs = [];
  const toasts = [];
  const exporter = new DesktopExporter({
    bridge: {
      desktop: {
        exportTo: async (format, files) => {
          calls.push({ format, files });
          return answer;
        },
      },
    },
    notifications: { notify: (toast) => toasts.push(toast) },
    draw: async (job) => {
      jobs.push(job);
      return drawn ?? { ok: true, svg: "<svg/>", width: 10, height: 10 };
    },
  });
  return { exporter, calls, jobs, toasts };
}

const desktop = () => ({
  tabId: "t1",
  name: "Counter",
  doc: { components: [{ id: "c1", kind: "chip", ref: "custom-12345678" }] },
});

test("a picture is drawn from the document, then handed to main by type", async () => {
  resetDom();
  const { exporter, calls, jobs, toasts } = rig();
  const chips = [
    { id: "custom-12345678", name: "Mine" },
    { id: "custom-87654321", name: "Unused" },
  ];
  const ok = await exporter.export(desktop(), "schematic-pdf", {
    customChips: chips,
  });
  assert.equal(ok, true);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].view, "schematic");
  assert.equal(jobs[0].title, "Counter");
  assert.deepEqual(
    jobs[0].customChips.map((c) => c.id),
    ["custom-12345678"],
    "only the chips the desktop places travel",
  );
  // Main is told the FILE's type; the text is the drawing either way.
  assert.deepEqual(calls, [
    {
      format: "pdf",
      files: [{ name: "Counter-schematic.pdf", text: "<svg/>" }],
    },
  ]);
  assert.equal(toasts.length, 1);
  assert.notEqual(toasts[0].variant, "danger");
});

test("nothing to draw is said, and main is never asked", async () => {
  resetDom();
  const { exporter, calls, toasts } = rig({ drawn: { ok: false, code: "empty" } }); // prettier-ignore
  assert.equal(await exporter.export(desktop(), "breadboard-svg"), false);
  assert.equal(calls.length, 0);
  assert.equal(toasts.length, 1);
  assert.notEqual(toasts[0].variant, "danger");
});

test("a drawing that fails, a cancel and a refused write each end the export", async () => {
  resetDom();
  const broken = rig({ drawn: { ok: false, code: "timeout" } });
  assert.equal(
    await broken.exporter.export(desktop(), "breadboard-svg"),
    false,
  );
  assert.equal(broken.calls.length, 0);
  assert.equal(broken.toasts[0].variant, "danger");

  const cancelled = rig({ answer: null });
  assert.equal(
    await cancelled.exporter.export(desktop(), "breadboard-svg"),
    false,
  );
  assert.equal(cancelled.toasts.length, 0, "a cancel says nothing");

  const refused = rig({ answer: { ok: false, code: "write", error: "disk" } });
  assert.equal(
    await refused.exporter.export(desktop(), "breadboard-pdf"),
    false,
  );
  assert.equal(refused.toasts[0].variant, "danger");

  // …and each left the exporter free for the next one.
  await settle();
  const again = rig();
  assert.equal(await again.exporter.export(desktop(), "breadboard-svg"), true);
});
