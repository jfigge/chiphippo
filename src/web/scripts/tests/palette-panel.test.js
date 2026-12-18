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

// jsdom tests for the parts palette panel.

import test from "node:test";
import assert from "node:assert/strict";

import fs from "node:fs";

import { resetDom } from "./jsdom-setup.js";
import { CHIP_DEFS, PALETTE_DEFS, setCustomChips } from "../catalog/index.js";
import { newCustomChip } from "../model/custom-chip.js";
import { ALL_KIT_KEYS } from "../model/board-types.js";

const { PalettePanel } = await import("../components/palette-panel.js");

// The tray's default family mode is 74LS (Feature 400): the CD4000 parts are
// hidden until Settings ▸ Data Sheets shows them, so "the whole catalog" a
// default tray lists is every part but those.
// …and Spice Lite is off, so the parts only it simulates (the speaker, the
// electronic load) are hidden too.
const SHOWN_DEFS = PALETTE_DEFS.filter(
  (d) => d.family !== "CD4000" && d.spiceOnly !== true && d.retired !== true,
);
// …and the chips the CHIPS folder holds.
const SHOWN_CHIPS = CHIP_DEFS.filter((d) => d.family !== "CD4000");
// The chip groups' order: where each first appears in the WHOLE catalog, so a
// group the 74LS tray shares with CD4000 (the 555's Timer) ranks where its
// CD4000 parts put it, ahead of the family-less groups that close the list.
const GROUP_RANK = [...new Set(PALETTE_DEFS.map((d) => d.group))];
const byRank = (a, b) => GROUP_RANK.indexOf(a) - GROUP_RANK.indexOf(b);

function typeFilter(panelEl, value) {
  const input = panelEl.querySelector(".palette-filter");
  input.value = value;
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
}

test("lists the whole catalog grouped by function; picks report the ref", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);

  const picked = [];
  const panel = new PalettePanel(host, {
    onPickChip: (ref) => picked.push(ref),
  });

  const items = host.querySelectorAll(".palette-item");
  assert.equal(items.length, SHOWN_DEFS.length);
  // The group's NAME (a limited group's header also carries its mark).
  const groups = [...host.querySelectorAll(".palette-group")].map(
    (g) => g.querySelector(".palette-group-label").textContent,
  );
  // Logic chips (in rank order, minus Memory) and the project's own CUSTOM
  // chips after them, then the COMPONENTS sub-groups in their shelf order,
  // then Memory on its own.
  const chipGroupNames = [...new Set(SHOWN_CHIPS.map((d) => d.group))]
    .filter((g) => g !== "Memory")
    .sort(byRank);
  assert.deepEqual(groups, [
    ...chipGroupNames,
    "CUSTOM",
    "Switches",
    "Resistors",
    "Capacitors",
    "Inductors",
    "Diodes",
    "Transistors",
    "Relays",
    "LEDs",
    "Displays",
    "Oscillators",
    "Regulators",
    "Power",
    "Memory",
  ]);

  host.querySelector('.palette-item[data-ref="74LS86"]').click();
  assert.deepEqual(picked, ["74LS86"]);
  assert.ok(panel.element);
});

test("logic chips nest under CHIPS; Memory + parts are their own sections", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  new PalettePanel(host, {});

  // Two folders, in order: CHIPS then COMPONENTS.
  const folders = [...host.querySelectorAll(".palette-folder")].map(
    (f) => f.textContent,
  );
  assert.deepEqual(folders, ["CHIPS", "COMPONENTS"]);

  const bodies = [...host.querySelectorAll(".palette-folder-groups")];
  const groupsIn = (root) =>
    [...root.querySelectorAll(".palette-group")].map(
      (g) => g.querySelector(".palette-group-label").textContent,
    );

  // Logic chips (minus Memory) fill the CHIPS folder, the project's own CUSTOM
  // chips last among them; the parts fill COMPONENTS.
  const chipGroupNames = [...new Set(SHOWN_CHIPS.map((d) => d.group))]
    .filter((g) => g !== "Memory")
    .sort(byRank);
  assert.deepEqual(groupsIn(bodies[0]), [...chipGroupNames, "CUSTOM"]);
  assert.deepEqual(groupsIn(bodies[1]), [
    "Switches",
    "Resistors",
    "Capacitors",
    "Inductors",
    "Diodes",
    "Transistors",
    "Relays",
    "LEDs",
    "Displays",
    "Oscillators",
    "Regulators",
    "Power",
  ]);

  // The 555 is a chip, and its shelf is CHIPS ▸ Timer — not COMPONENTS, even
  // though it is family-less and its crystal-can neighbours are there.
  const refsIn = (root) =>
    [...root.querySelectorAll(".palette-item")].map((i) => i.dataset.ref);
  assert.deepEqual(refsUnder(host, "Timer"), ["NE555"]);
  assert.ok(refsIn(bodies[0]).includes("NE555"), "NE555 under CHIPS");
  assert.ok(!refsIn(bodies[1]).includes("NE555"), "NE555 not in COMPONENTS");

  // Memory is pulled OUT of both folders into its own top-level group.
  assert.ok(!groupsIn(bodies[0]).includes("Memory"), "not under CHIPS");
  assert.ok(!groupsIn(bodies[1]).includes("Memory"), "not under COMPONENTS");
  assert.ok(groupsIn(host).includes("Memory"), "present at the top level");

  // The CHIPS folder holds exactly the non-memory chip items; memory items are
  // NOT under it (they moved to the top-level Memory group).
  const memIds = new Set(
    SHOWN_CHIPS.filter((d) => d.group === "Memory").map((d) => d.id),
  );
  const chipIds = new Set(
    SHOWN_CHIPS.map((d) => d.id).filter((id) => !memIds.has(id)),
  );
  const idsIn = (root) =>
    new Set(
      [...root.querySelectorAll(".palette-item")].map((i) => i.dataset.ref),
    );
  assert.deepEqual(idsIn(bodies[0]), chipIds);
  for (const id of memIds) {
    assert.ok(!idsIn(bodies[0]).has(id), `${id} not under CHIPS`);
  }
});

test("the 'Chips' folder starts shut and toggles the whole chip section", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  new PalettePanel(host, {});

  // Shut on arrival — the palette always opens in this one known state.
  const folder = host.querySelector(".palette-folder");
  assert.equal(folder.classList.contains("palette-folder--collapsed"), true);
  assert.equal(folder.getAttribute("aria-expanded"), "false");
  assert.equal(host.querySelector(".palette-folder-groups").hidden, true);

  // Clicking opens the whole chip section…
  folder.click();
  const opened = host.querySelector(".palette-folder");
  assert.equal(opened.classList.contains("palette-folder--collapsed"), false);
  assert.equal(opened.getAttribute("aria-expanded"), "true");
  assert.equal(host.querySelector(".palette-folder-groups").hidden, false);

  // …and clicking again shuts it.
  opened.click();
  assert.equal(host.querySelector(".palette-folder-groups").hidden, true);
});

test("filter matches id, title, and blurb (case-insensitive)", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  const ids = () =>
    [...host.querySelectorAll(".palette-item")].map((i) => i.dataset.ref);

  typeFilter(panel.element, "74LS00");
  assert.deepEqual(ids(), ["74LS00"]);

  typeFilter(panel.element, "nor"); // title match: 74LS02 + 74LS27
  assert.deepEqual(ids().sort(), ["74LS02", "74LS27"]);

  typeFilter(panel.element, "EXCLUSIVE"); // blurb-only match, case-insensitive
  assert.deepEqual(ids(), ["74LS86"]);

  typeFilter(panel.element, "zzz");
  assert.deepEqual(ids(), []);
  assert.ok(host.querySelector(".palette-empty"));

  typeFilter(panel.element, "");
  assert.equal(ids().length, SHOWN_DEFS.length);
});

test("group titles expand/collapse the parts beneath them", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  new PalettePanel(host, {});

  const firstGroup = host.querySelector(".palette-group");
  const itemsFor = (headerEl) => headerEl.nextElementSibling;

  // Shut by default, like every other section.
  assert.equal(firstGroup.classList.contains("palette-group--collapsed"), true);
  assert.equal(firstGroup.getAttribute("aria-expanded"), "false");
  assert.equal(itemsFor(firstGroup).hidden, true);

  // Clicking the header reveals the group's items (the header stays put).
  firstGroup.click();
  const openedHeader = host.querySelector(".palette-group");
  assert.equal(
    openedHeader.classList.contains("palette-group--collapsed"),
    false,
  );
  assert.equal(openedHeader.getAttribute("aria-expanded"), "true");
  assert.equal(itemsFor(openedHeader).hidden, false);

  // Clicking again shuts it.
  openedHeader.click();
  const reclosed = host.querySelector(".palette-group");
  assert.equal(reclosed.classList.contains("palette-group--collapsed"), true);
  assert.equal(itemsFor(reclosed).hidden, true);
});

test("an active filter forces collapsed groups open so matches show", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});

  // Everything starts shut, so a filter has to override that to show a hit.
  const header = host.querySelector(".palette-group");
  const groupName = header.textContent;
  const memberRef =
    header.nextElementSibling.querySelector(".palette-item").dataset.ref;
  assert.equal(header.classList.contains("palette-group--collapsed"), true);

  typeFilter(panel.element, memberRef);
  const filteredHeader = host.querySelector(".palette-group");
  assert.equal(filteredHeader.textContent, groupName);
  assert.equal(
    filteredHeader.classList.contains("palette-group--collapsed"),
    false,
  );
  assert.ok(host.querySelector(`.palette-item[data-ref="${memberRef}"]`));

  // Clearing the filter shuts it again.
  typeFilter(panel.element, "");
  assert.equal(
    host
      .querySelector(".palette-group")
      .classList.contains("palette-group--collapsed"),
    true,
  );
});

test("every section starts collapsed, and opening one is session-only", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  new PalettePanel(host, {});

  // No section — folder or group — is open on arrival.
  const sections = [
    ...host.querySelectorAll(".palette-folder, .palette-group"),
  ];
  assert.ok(sections.length > 1, "there are sections to collapse");
  assert.deepEqual(
    sections.filter((h) => h.getAttribute("aria-expanded") === "true"),
    [],
  );
  // Every group the tray shows is represented (a CD4000-only group — Timer —
  // waits for its family), plus the CUSTOM folder inside CHIPS.
  const groups = new Set(SHOWN_DEFS.map((d) => d.group));
  assert.equal(host.querySelectorAll(".palette-group").length, groups.size + 1);

  // Opening one sticks for this panel…
  host.querySelector(".palette-group").click();
  assert.equal(
    host
      .querySelector(".palette-group")
      .classList.contains("palette-group--collapsed"),
    false,
  );

  // …but a fresh panel — i.e. the next launch — is shut again.
  const host2 = document.createElement("div");
  document.body.append(host2);
  new PalettePanel(host2, {});
  assert.equal(
    host2
      .querySelector(".palette-group")
      .classList.contains("palette-group--collapsed"),
    true,
  );
});

test("the board selector is pinned at the top and reports the kit key", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const picked = [];
  new PalettePanel(host, { onPickBoard: (kit) => picked.push(kit) });

  // "BOARDS" is the palette's first entry — above the Chips folder.
  const list = host.querySelector(".palette-list");
  assert.ok(list.firstElementChild.classList.contains("palette-boards-folder"));
  assert.equal(list.firstElementChild.textContent, "BOARDS");

  // Every kit — assembled boards then loose strips — in menu order.
  const kits = [...host.querySelectorAll(".palette-board-item")].map(
    (b) => b.dataset.kit,
  );
  assert.deepEqual(kits, [...ALL_KIT_KEYS]);
  // Board entries are NOT counted as parts (distinct class).
  assert.equal(
    host.querySelectorAll(".palette-item").length,
    SHOWN_DEFS.length,
  );

  host.querySelector('.palette-board-item[data-kit="full"]').click();
  assert.deepEqual(picked, ["full"]);
});

test("the Boards section starts folded and opens on click", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  new PalettePanel(host, {});

  const header = host.querySelector(".palette-boards-folder");
  const items = () => host.querySelector(".palette-boards-items");
  // Shut on arrival — like every other section.
  assert.equal(
    header.classList.contains("palette-boards-folder--collapsed"),
    true,
  );
  assert.equal(header.getAttribute("aria-expanded"), "false");
  assert.equal(items().hidden, true);

  header.click(); // open it
  const opened = host.querySelector(".palette-boards-folder");
  assert.equal(
    opened.classList.contains("palette-boards-folder--collapsed"),
    false,
  );
  assert.equal(opened.getAttribute("aria-expanded"), "true");
  assert.equal(items().hidden, false);

  opened.click(); // and fold it away again
  assert.equal(host.querySelector(".palette-boards-items").hidden, true);
});

test("the board selector hides while a parts filter is active", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  assert.ok(host.querySelector(".palette-boards-folder"));

  typeFilter(panel.element, "74LS00");
  assert.equal(host.querySelector(".palette-boards-folder"), null);
  assert.equal(host.querySelectorAll(".palette-board-item").length, 0);

  typeFilter(panel.element, ""); // clearing restores it
  assert.ok(host.querySelector(".palette-boards-folder"));
});

test("the annotations section is pinned at the bottom and reports the kind", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const picked = [];
  const panel = new PalettePanel(host, {
    onPickAnnotation: (kind) => picked.push(kind),
  });

  // ANNOTATIONS sits below every part group, with SIGNALS (Feature 370) the
  // one section under it: its items container follows its folder header, and
  // the SIGNALS folder follows that.
  const folder = host.querySelector(".palette-annotations-folder");
  assert.ok(folder, "annotations folder present");
  assert.equal(folder.textContent, "ANNOTATIONS");
  const items = folder.nextElementSibling;
  assert.ok(items.classList.contains("palette-group-items"));
  assert.ok(
    items.nextElementSibling.classList.contains("palette-signals-folder"),
  );

  // Label + Note, each reporting its kind — and NOT counted among catalog parts.
  assert.equal(host.querySelectorAll(".palette-annotation-item").length, 2);
  host
    .querySelector('.palette-annotation-item[data-annotation="note"]')
    .click();
  assert.deepEqual(picked, ["note"]);

  // It hides while the (chip) filter is active, like the boards folder.
  typeFilter(panel.element, "74LS00");
  assert.equal(host.querySelector(".palette-annotations-folder"), null);
});

/** Drag the tray's right edge from `fromX` to `toX` and release there. The
    gesture's move/up listeners live on `window` (pointer-gesture.js), which is
    exactly what makes a release off the handle still land. */
function dragEdge(host, fromX, toX, { release = true } = {}) {
  const handle = host.querySelector(".palette-resize");
  const at = (type, clientX, target) =>
    target.dispatchEvent(
      new window.MouseEvent(type, { clientX, bubbles: true }),
    );
  at("pointerdown", fromX, handle);
  at("pointermove", toX, window);
  if (release) at("pointerup", toX, window);
  return handle;
}

test("the tray restores its width, and its right edge resizes it", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const widths = [];
  const panel = new PalettePanel(host, {
    width: 300,
    onWidthChange: (w) => widths.push(w),
  });

  // The restored width is applied, not merely remembered.
  assert.equal(panel.width, 300);
  assert.equal(panel.element.style.width, "300px");

  // Dragging the edge right widens the left-docked tray by the same delta…
  const handle = dragEdge(host, 300, 380, { release: false });
  assert.equal(panel.width, 380);
  assert.equal(panel.element.style.width, "380px");
  assert.ok(handle.classList.contains("palette-resize--active"));
  // …and nothing is persisted until the drag settles.
  assert.deepEqual(widths, []);

  window.dispatchEvent(
    new window.MouseEvent("pointerup", { clientX: 380, bubbles: true }),
  );
  assert.deepEqual(widths, [380]);
  assert.equal(handle.classList.contains("palette-resize--active"), false);
});

test("the width is clamped to a legible minimum and half the window", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, { width: 300 });
  const half = Math.floor(window.innerWidth * 0.5);

  dragEdge(host, 300, 0); // dragged shut past the minimum
  assert.equal(panel.width, 180);

  dragEdge(host, 180, 5000); // dragged out past the desk
  assert.equal(panel.width, half);

  // A width restored from a session on a wider display is clamped on arrival.
  const host2 = document.createElement("div");
  document.body.append(host2);
  assert.equal(new PalettePanel(host2, { width: 4000 }).width, half);
  // …as is a garbled one, which falls back to the shipped default.
  const host3 = document.createElement("div");
  document.body.append(host3);
  assert.equal(new PalettePanel(host3, { width: null }).width, 232);
});

test("the width survives closing and reopening the tray", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, { width: 320 });

  panel.setVisible(true);
  panel.setVisible(false); // shut: hidden, never rebuilt
  panel.setVisible(true);
  assert.equal(panel.width, 320);
  assert.equal(panel.element.style.width, "320px");
});

test("setVisible toggles the hidden attribute", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  const rail = host.querySelector(".palette-rail");
  assert.equal(panel.visible, false); // hidden until app.js applies settings
  assert.equal(rail.hidden, false); // …so it is showing its rail
  panel.setVisible(true);
  assert.equal(panel.visible, true);
  assert.equal(panel.element.hidden, false);
  assert.equal(rail.hidden, true); // exactly one of the two, ever
  panel.setVisible(false);
  assert.equal(panel.element.hidden, true);
  assert.equal(rail.hidden, false);
});

/** The tray's TOP-LEVEL section headers, in order — the ones that are direct
    children of the list (a sub-group's header sits inside its folder). */
function topLevelSections(host) {
  return [...host.querySelector(".palette-list").children]
    .filter((c) => c.dataset.section)
    .map((c) => c.dataset.section);
}

const railButtons = (host) => [...host.querySelectorAll(".palette-rail-btn")];

test("shut, the tray leaves a rail: one icon per top-level section, in tray order", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  new PalettePanel(host, {});

  // Derived from what the tray actually lists, so a new top-level section
  // with no icon on the rail fails here rather than going unnoticed.
  const sections = topLevelSections(host);
  assert.deepEqual(sections, [
    "BOARDS",
    "CHIPS",
    "COMPONENTS",
    "Memory",
    "ANNOTATIONS",
    "SIGNALS",
  ]);
  assert.deepEqual(
    railButtons(host).map((b) => b.dataset.section),
    sections,
  );

  // Labelled from the catalog (the real en.json is installed), not a raw key.
  assert.deepEqual(
    railButtons(host).map((b) => b.title),
    ["Boards", "Chips", "Components", "Memory", "Annotations", "Signals"],
  );
  for (const b of railButtons(host)) {
    assert.equal(b.getAttribute("aria-label"), b.title);
  }
  // The reopen chevron heads the strip.
  assert.ok(host.querySelector(".palette-rail-head .palette-rail-toggle"));
});

/** app.css as `selector → Map(property → value)`, comments stripped and each
    selector list normalised to `a, b`. Flat rules only — which is all the
    tray and rail use. */
function cssRules() {
  const css = fs
    .readFileSync(new URL("../../styles/app.css", import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = new Map();
  for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = sel
      .split(",")
      .map((s) => s.trim())
      .join(", ");
    const decls = new Map();
    for (const decl of body.split(";")) {
      const i = decl.indexOf(":");
      if (i > 0) {
        decls.set(decl.slice(0, i).trim(), decl.slice(i + 1).trim());
      }
    }
    rules.set(selector, decls);
  }
  return rules;
}

/** A box shorthand (`margin`/`padding`) as [top, right, bottom, left]. */
function edges(value) {
  const v = value.split(/\s+(?![^(]*\))/);
  return [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]];
}

test("the rail's icons scale with the base text size", () => {
  // An icon sized in px would sit still while Settings ▸ Editor font size moved
  // every word around it. The rail states its icon size in terms of the base
  // text size, and every glyph is drawn at that size.
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  new PalettePanel(host, {});

  for (const b of railButtons(host)) {
    const svg = b.querySelector("svg");
    assert.ok(svg, `${b.dataset.section} has an icon`);
    assert.equal(svg.getAttribute("aria-hidden"), "true");
  }
  // ONE size for the tray's headers and the rail alike.
  const rules = cssRules();
  assert.match(
    rules.get(".palette-panel, .palette-rail").get("--palette-icon"),
    /var\(--font-size\)/,
  );
  const svg = rules.get(".palette-rail-btn svg, .palette-section-icon svg");
  assert.equal(svg.get("width"), "var(--palette-icon)");
  assert.equal(svg.get("height"), "var(--palette-icon)");
});

test("a top-level header carries its rail icon, between the caret and the label", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  new PalettePanel(host, {});

  const railIcon = new Map(
    railButtons(host).map((b) => [b.dataset.section, b.innerHTML]),
  );
  const headers = [...host.querySelector(".palette-list").children].filter(
    (c) => c.dataset.section,
  );
  assert.equal(headers.length, railIcon.size);
  for (const h of headers) {
    // caret · icon · label, in that order — and the SAME glyph as the rail's.
    assert.deepEqual(
      [...h.children].map((c) => c.className),
      ["palette-group-caret", "palette-section-icon", "palette-group-label"],
      h.dataset.section,
    );
    const icon = h.querySelector(".palette-section-icon");
    assert.equal(icon.getAttribute("aria-hidden"), "true");
    assert.equal(icon.innerHTML, railIcon.get(h.dataset.section));
  }
  // The icon draws no text, so a header still reads as its name alone.
  assert.equal(
    host.querySelector(".palette-boards-folder").textContent,
    "BOARDS",
  );

  // A group NESTED in a folder is not a top-level section and carries none.
  host.querySelector('.palette-list [data-section="CHIPS"]').click();
  const nested = host.querySelector(".palette-folder-groups .palette-group");
  assert.equal(nested.querySelector(".palette-section-icon"), null);
});

test("each rail icon sits on the row its section's header occupies", () => {
  // Shutting the tray must leave every icon exactly where its label was, and
  // nothing in jsdom lays out — so this holds the rail's rows to the header
  // rules they copy. Change a header's margin, padding or text size and this
  // fails until the rail follows (measured in the real app: 0.00 px off at
  // 11, 13, 16 and 18 px text).
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  new PalettePanel(host, {});
  const rules = cssRules();
  const folder = rules.get(
    ".palette-folder, .palette-annotations-folder, .palette-signals-folder",
  );
  const boards = rules.get(".palette-boards-folder");
  const group = rules.get(".palette-group, .palette-vero-folder");
  const row = rules.get(".palette-rail-btn");

  // The column starts where the list's content does.
  assert.equal(
    edges(rules.get(".palette-rail-sections").get("padding"))[0],
    edges(rules.get(".palette-list").get("padding"))[0],
  );

  // Margins: every header collapses the same top/bottom pair between
  // neighbours, bar BOARDS, which leads and carries no top margin.
  const [top, , bottom] = edges(folder.get("margin"));
  const [rowTop, , rowBottom] = edges(row.get("margin"));
  assert.deepEqual([rowTop, rowBottom], [top, bottom]);
  assert.deepEqual(edges(group.get("margin")), edges(folder.get("margin")));
  assert.equal(edges(boards.get("margin"))[2], bottom);
  assert.equal(edges(boards.get("margin"))[0], "0");
  assert.equal(
    rules.get(".palette-rail-btn:first-child").get("margin-top"),
    "0",
  );

  // Heights: one line of the header's text plus its vertical padding. The line
  // height is the body's, inherited — a header setting its own would break it.
  const height = (h) => {
    const [padTop, , padBottom] = edges(h.get("padding"));
    assert.equal(padTop, padBottom);
    assert.equal(h.has("line-height"), false);
    return `calc(${h.get("font-size")} * var(--line-height) + 2 * ${padTop})`;
  };
  assert.equal(height(boards), height(folder));
  assert.equal(row.get("height"), height(folder));
  assert.equal(
    rules.get(".palette-rail-btn--group").get("height"),
    height(group),
  );

  // And the rows are marked to match what the tray actually mounts: Memory is
  // the one top-level GROUP header, every other a folder's.
  const kinds = railButtons(host).map((b) =>
    b.classList.contains("palette-rail-btn--group"),
  );
  const headerKinds = [...host.querySelector(".palette-list").children]
    .filter((c) => c.dataset.section)
    .map((c) => c.classList.contains("palette-group"));
  assert.deepEqual(kinds, headerKinds);
});

test("a rail icon opens the tray on that section alone", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  let toggles = 0;
  // app.js's togglePalette, minus the persistence.
  const panel = new PalettePanel(host, {
    onToggle: () => {
      toggles++;
      panel.setVisible(!panel.visible);
    },
  });
  panel.setVisible(true);
  const header = (id) =>
    host.querySelector(`.palette-list [data-section="${id}"]`);
  const expanded = () =>
    topLevelSections(host).filter(
      (id) => header(id).getAttribute("aria-expanded") === "true",
    );

  // A session's worth of state: CHIPS open with its first group open inside
  // it, BOARDS open, and a filter typed.
  header("CHIPS").click();
  const firstChipGroup = host.querySelector(
    ".palette-folder-groups .palette-group",
  ).dataset.section;
  header(firstChipGroup).click();
  header("BOARDS").click();
  typeFilter(panel.element, "74LS00");
  panel.setVisible(false);

  host.querySelector('.palette-rail-btn[data-section="COMPONENTS"]').click();

  // It asked app.js for the one toggle, which opened the tray.
  assert.equal(toggles, 1);
  assert.equal(panel.visible, true);
  assert.equal(host.querySelector(".palette-rail").hidden, true);
  // The filter is gone (it would hide BOARDS/ANNOTATIONS/SIGNALS outright).
  assert.equal(host.querySelector(".palette-filter").value, "");
  // Every other top-level entry is shut; the one asked for is open.
  assert.deepEqual(expanded(), ["COMPONENTS"]);
  // Focus landed on it (the icon that had it has just been hidden).
  assert.equal(document.activeElement, header("COMPONENTS"));

  // The groups INSIDE a folder keep their session state: reopen CHIPS by hand
  // and its first group is still open.
  header("CHIPS").click();
  assert.equal(header(firstChipGroup).getAttribute("aria-expanded"), "true");

  // Every icon — the Memory GROUP included — opens its own section.
  for (const id of topLevelSections(host)) {
    panel.setVisible(false);
    host.querySelector(`.palette-rail-btn[data-section="${id}"]`).click();
    assert.equal(panel.visible, true, id);
    assert.deepEqual(expanded(), [id]);
  }
});

test("auto-close: opening a section shuts every section not on the way to it", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  const header = (id) =>
    host.querySelector(`.palette-list [data-section="${id}"]`);
  const isOpen = (id) => header(id).getAttribute("aria-expanded") === "true";
  const open = () =>
    [...host.querySelectorAll(".palette-list [data-section]")]
      .filter((h) => h.getAttribute("aria-expanded") === "true")
      .map((h) => h.dataset.section);
  const chipGroups = () =>
    [...host.querySelectorAll(".palette-folder-groups")][0].querySelectorAll(
      ".palette-group",
    );

  // Off (the default): opening leaves everything else as it was.
  header("BOARDS").click();
  header("CHIPS").click();
  assert.deepEqual(open(), ["BOARDS", "CHIPS"]);

  panel.setAutoClose(true);
  // Switching it on closes nothing by itself…
  assert.deepEqual(open(), ["BOARDS", "CHIPS"]);

  // …the NEXT opening does. A group inside CHIPS keeps CHIPS open (it is what
  // shows the group) and shuts BOARDS.
  const [g1, g2] = [...chipGroups()].map((g) => g.dataset.section);
  header(g1).click();
  assert.deepEqual(open(), ["CHIPS", g1]);
  // A sibling group takes over from it.
  header(g2).click();
  assert.deepEqual(open(), ["CHIPS", g2]);

  // Another top-level section shuts CHIPS — and the group inside it, so
  // reopening CHIPS later shows it tidy rather than as it was left.
  header("COMPONENTS").click();
  assert.deepEqual(open(), ["COMPONENTS"]);
  header("CHIPS").click();
  assert.deepEqual(open(), ["CHIPS"]);

  // Memory is top-level (pulled OUT of CHIPS), so it shuts CHIPS too.
  header("Memory").click();
  assert.deepEqual(open(), ["Memory"]);

  // Closing is only ever closing.
  header("Memory").click();
  assert.deepEqual(open(), []);

  // Off again: back to leaving the rest alone.
  panel.setAutoClose(false);
  header("BOARDS").click();
  header("SIGNALS").click();
  assert.deepEqual(open(), ["BOARDS", "SIGNALS"]);
  assert.equal(isOpen("CHIPS"), false);
});

test("opening a folder leaves its header where it was on screen", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  const list = host.querySelector(".palette-list");
  // jsdom lays nothing out, so fake it: every section header is one 20 px
  // row in document order, less the list's scroll — and emptying the list
  // (the rebuild every toggle does) rewinds that scroll, as a real list
  // clamped to no content would.
  let scroll = 0;
  Object.defineProperty(list, "scrollTop", {
    get: () => scroll,
    set: (v) => {
      scroll = Math.max(0, v);
    },
  });
  const removeChild = list.removeChild.bind(list);
  list.removeChild = (child) => {
    const out = removeChild(child);
    if (!list.firstChild) scroll = 0;
    return out;
  };
  const ROW = 20;
  const realRect = window.Element.prototype.getBoundingClientRect;
  window.Element.prototype.getBoundingClientRect = function () {
    if (this === list) return { top: 0 };
    const i = [...list.querySelectorAll("[data-section]")].indexOf(this);
    return i < 0 ? realRect.call(this) : { top: i * ROW - scroll };
  };
  const header = (id) =>
    host.querySelector(`.palette-list [data-section="${id}"]`);
  const top = (id) => header(id).getBoundingClientRect().top;

  try {
    // COMPONENTS ▸ Power, scrolled partway down the tray: Power stays put.
    header("COMPONENTS").click();
    scroll = ROW * 3;
    const power = top("Power");
    header("Power").click();
    assert.equal(top("Power"), power);
    assert.equal(header("Power").getAttribute("aria-expanded"), "true");

    // Auto-close shutting a long CHIPS folder ABOVE the one opened: the
    // header still stays under the pointer, the list scrolling to keep it.
    panel.setAutoClose(true);
    header("CHIPS").click();
    header("COMPONENTS").click();
    header("CHIPS").click();
    scroll = ROW * 30;
    const components = top("COMPONENTS");
    header("COMPONENTS").click();
    assert.equal(header("CHIPS").getAttribute("aria-expanded"), "false");
    assert.equal(top("COMPONENTS"), components);
  } finally {
    window.Element.prototype.getBoundingClientRect = realRect;
  }
});

test("auto-close: a rail icon shuts the groups inside the section too", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {
    onToggle: () => panel.setVisible(!panel.visible),
  });
  panel.setVisible(true);
  const header = (id) =>
    host.querySelector(`.palette-list [data-section="${id}"]`);
  const open = () =>
    [...host.querySelectorAll(".palette-list [data-section]")]
      .filter((h) => h.getAttribute("aria-expanded") === "true")
      .map((h) => h.dataset.section);

  header("CHIPS").click();
  const g1 = host.querySelector(".palette-folder-groups .palette-group").dataset
    .section;
  header(g1).click();
  panel.setVisible(false);

  // Off, the rail keeps a folder's groups as the session left them…
  host.querySelector('.palette-rail-btn[data-section="CHIPS"]').click();
  assert.deepEqual(open(), ["CHIPS", g1]);

  // …on, it opens the section alone, exactly as a header click would.
  panel.setAutoClose(true);
  panel.setVisible(false);
  host.querySelector('.palette-rail-btn[data-section="CHIPS"]').click();
  assert.deepEqual(open(), ["CHIPS"]);
});

test("every section-header class the palette renders has a CSS rule behind it", () => {
  // A HEADER CLASS WITH NO RULE STILL RENDERS — as a default <button>, which
  // is a grey filled box with a border. That is how the SIGNALS folder shipped
  // looking nothing like the four sections above it, and why its caret never
  // rotated (the rotation selector is a hand-listed set too). Both halves are
  // checked, and the class list is DERIVED from what the panel actually mounts
  // rather than hand-kept here — a fifth section is caught the moment it is
  // added, not the next time someone looks at the tray.
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  new PalettePanel(host, {});

  const css = fs.readFileSync(
    new URL("../../styles/app.css", import.meta.url),
    "utf8",
  );
  // Each header is a <button> carrying the caret; its FIRST class is the base.
  const headers = [...host.querySelectorAll("button")].filter((b) =>
    b.querySelector(".palette-group-caret"),
  );
  assert.ok(headers.length >= 5, "the panel mounts its section headers");
  const bases = [...new Set(headers.map((b) => b.classList[0]))];
  for (const base of bases) {
    assert.ok(
      new RegExp(`\\.${base}[\\s,:{]`).test(css),
      `.${base} has no rule in app.css — it will render as a bare <button>`,
    );
    assert.ok(
      css.includes(`.${base}--collapsed .palette-group-caret`),
      `.${base}--collapsed is missing from the caret-rotation list`,
    );
  }
});

/** The tray's row classes — the buttons that join a folder's two columns. */
const ROW_CLASSES = [
  "palette-item",
  "palette-board-item",
  "palette-vero-item",
  "palette-annotation-item",
  "palette-signal-item",
  "palette-custom-new",
];

test("a folder's descriptions start in one column, and IDs never wrap", () => {
  // Each leaf list is a two-column grid sized to ITS longest ID, and each row
  // joins it as a subgrid — so a row cannot size its own name column again.
  const rules = cssRules();
  const lists = rules.get(
    ".palette-group-items, .palette-boards-items, .palette-vero-items",
  );
  assert.ok(lists, "the leaf lists share one grid rule");
  assert.equal(lists.get("display"), "grid");
  assert.equal(lists.get("grid-template-columns"), "max-content 1fr");
  assert.equal(lists.get("column-gap"), "var(--space-2)");

  const row = rules.get(ROW_CLASSES.map((c) => `.${c}`).join(", "));
  assert.ok(row, "every row class shares one rule");
  assert.equal(row.get("display"), "grid");
  assert.equal(row.get("grid-column"), "1 / -1");
  assert.equal(row.get("grid-template-columns"), "subgrid");
  assert.equal(rules.get(".palette-item-id").get("white-space"), "nowrap");
});

test("a leaf list holds nothing but rows, filtered or not", () => {
  // Anything else in the grid would take a cell of its own and push every
  // row after it out of step with the columns.
  resetDom();
  setCustomChips([{ ...newCustomChip([]), name: "MYNAND" }]);
  try {
    const host = document.createElement("div");
    document.body.append(host);
    const panel = new PalettePanel(host, {});
    panel.setFamilyMode("combined");
    const check = () => {
      const lists = host.querySelectorAll(
        ".palette-group-items, .palette-boards-items",
      );
      assert.ok(lists.length > 0);
      for (const list of lists) {
        for (const child of list.children) {
          assert.ok(
            ROW_CLASSES.some((c) => child.classList.contains(c)),
            `a <${child.tagName.toLowerCase()} class="${child.className}"> ` +
              "sits in a folder's grid",
          );
        }
      }
    };
    check();
    typeFilter(host, "74LS");
    check();
  } finally {
    setCustomChips([]);
  }
});

// ── Logic families (Feature 400) ───────────────────────────────────────────

/** The chip groups that belong to no family (shown in every mode). */
const FAMILY_LESS = new Set(
  CHIP_DEFS.filter((def) => !def.family).map((def) => def.group),
);

/** The palette-item refs under a section's body, in order. */
function refsUnder(host, section) {
  const header = host.querySelector(`[data-section="${section}"]`);
  const body = header?.nextElementSibling;
  return body
    ? [...body.querySelectorAll(".palette-item")].map((i) => i.dataset.ref)
    : [];
}

test("74LS mode (the default) shows no CD4000 part and no family tier", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  new PalettePanel(host, {});
  const refs = [...host.querySelectorAll(".palette-item")].map(
    (i) => i.dataset.ref,
  );
  assert.ok(!refs.some((r) => r.startsWith("CD4")), "no CD4000 part");
  assert.ok(refs.includes("74LS00"));
  assert.equal(host.querySelector(".palette-family"), null);
  // The family-less chip groups and Memory show in every mode.
  assert.ok(refs.includes("Z80A") && refs.includes("W65C22"));
  assert.ok(refs.includes("HM62256"));
});

test("CD4000 mode: the same flat tree, holding only CD4000 logic chips", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  panel.setFamilyMode("CD4000");
  assert.equal(host.querySelector(".palette-family"), null, "no family tier");
  const nand = refsUnder(host, "NAND");
  assert.ok(nand.length > 0 && nand.every((r) => r.startsWith("CD4")), nand);
  assert.ok(refsUnder(host, "NAND").includes("CD4011B"));
  // A function group CD4000 has no part in is hidden, not shown empty.
  assert.equal(host.querySelector('[data-section="Latch"]'), null);
  // …but the family-less groups stay.
  assert.ok(refsUnder(host, "PROCESSOR").includes("Z80A"));
  // The 555 shares the CD4000 RC timers' Timer group, after them.
  assert.deepEqual(refsUnder(host, "Timer"), [
    "CD4047B",
    "CD4098B",
    "CD4528B",
    "CD4538B",
    "CD4541B",
    "NE555",
  ]);
});

test("Combined mode inserts a 74LS and a CD4000 folder under CHIPS", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  panel.setFamilyMode("combined");
  const families = [...host.querySelectorAll(".palette-family")].map(
    (h) => h.textContent,
  );
  assert.deepEqual(families, ["74LS", "CD4000"]);
  assert.deepEqual(refsUnder(host, "74LS/NAND").slice(0, 1), ["74LS00"]);
  assert.ok(refsUnder(host, "CD4000/NAND").includes("CD4011B"));
  assert.ok(!refsUnder(host, "CD4000/NAND").includes("74LS00"));
  // Empty function folders are hidden per family.
  assert.ok(host.querySelector('[data-section="74LS/Latch"]'));
  assert.equal(host.querySelector('[data-section="CD4000/Latch"]'), null);
  // CUSTOM — the project's own chips — stands beside the two family folders,
  // and the family-less groups sit straight under CHIPS after them — the
  // 555's Timer among them, apart from the CD4000 folder's own Timer.
  const chipsBody = host.querySelector(
    '[data-section="CHIPS"]',
  ).nextElementSibling;
  const kids = [...chipsBody.children]
    .filter((c) => c.dataset.section)
    .map((c) => c.dataset.section);
  assert.deepEqual(kids, [
    "74LS",
    "CD4000",
    "CUSTOM",
    "Timer",
    "Op-amps",
    "Interface",
    "PROCESSOR",
  ]);
  assert.deepEqual(refsUnder(host, "Timer"), ["NE555"]);
  assert.ok(!refsUnder(host, "CD4000/Timer").includes("NE555"));
  assert.ok(refsUnder(host, "CD4000/Timer").includes("CD4047B"));
});

test("Memory is ONE group in every mode; its 74LS part comes and goes with the family", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  // Catalog order: the generic parts, then the real ones from the smallest.
  const all = [
    "rom-8k",
    "ram-8k",
    "74LS189",
    "28C16",
    "HM62256",
    "AT28C256",
    "AS6C1024",
    "AM27C1024",
  ];
  assert.deepEqual(refsUnder(host, "Memory"), all, "74LS mode");
  // With two families up the 74LS189 groups under a key of its own; it still
  // belongs to the one Memory group, beside the family-less memories.
  panel.setFamilyMode("combined");
  assert.deepEqual(refsUnder(host, "Memory"), all, "Combined mode");
  assert.equal(host.querySelector('[data-section="74LS/Memory"]'), null);
  // It is a 74LS part, so a CD4000-only tray leaves it out — and only it.
  panel.setFamilyMode("CD4000");
  assert.deepEqual(
    refsUnder(host, "Memory"),
    all.filter((ref) => ref !== "74LS189"),
    "CD4000 mode",
  );
});

test("a CD4000 tray lists its groups in the 74LS tray's order", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  /** The section keys directly under `key`'s body, in order. */
  const sectionsUnder = (key) =>
    [
      ...host.querySelector(`[data-section="${key}"]`).nextElementSibling
        .children,
    ]
      .map((c) => c.dataset.section)
      .filter(Boolean);
  /** A family's function groups: not the family-less ones, and not CUSTOM
      (the project's own chips, which shelve beside the families). */
  const functionGroups = (keys) =>
    keys.filter((g) => !FAMILY_LESS.has(g) && g !== "CUSTOM");
  const ls = functionGroups(sectionsUnder("CHIPS"));
  // The catalog numbers the CD4000 parts from the CD4001B, a NOR — so the
  // part-number order would open the tray on NOR. It must not.
  panel.setFamilyMode("CD4000");
  const cmos = functionGroups(sectionsUnder("CHIPS"));
  assert.equal(cmos[0], "NAND");
  assert.deepEqual(
    cmos.filter((g) => ls.includes(g)),
    ls.filter((g) => cmos.includes(g)),
    "CD4000 groups in the 74LS order",
  );
  // Combined: each family folder in that same order.
  panel.setFamilyMode("combined");
  const strip = (family) =>
    sectionsUnder(family).map((k) => k.slice(family.length + 1));
  assert.deepEqual(strip("74LS"), ls);
  // A group only CD4000 has (the RC timers) falls after every shared one. Only
  // the family folder shows it as CD4000's alone: a single-family tray shares
  // the Timer group with the family-less 555.
  assert.deepEqual(strip("CD4000"), [...cmos, "Timer"]);
  // The family-less groups still close the list, in every mode.
  assert.deepEqual(sectionsUnder("CHIPS").slice(-2), [
    "Interface",
    "PROCESSOR",
  ]);
});

test("Combined mode: the two NAND groups open and shut independently", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  panel.setFamilyMode("combined");
  const header = (key) => host.querySelector(`[data-section="${key}"]`);
  header("CD4000/NAND").click();
  assert.equal(header("CD4000/NAND").getAttribute("aria-expanded"), "true");
  assert.equal(header("74LS/NAND").getAttribute("aria-expanded"), "false");
  // Switching modes keeps each layout's remembered state.
  panel.setFamilyMode("74LS");
  assert.equal(header("NAND").getAttribute("aria-expanded"), "false");
  panel.setFamilyMode("combined");
  assert.equal(header("CD4000/NAND").getAttribute("aria-expanded"), "true");
});

test("auto-close keeps the whole path to a family's group open", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  panel.setAutoClose(true);
  panel.setFamilyMode("combined");
  const expanded = (key) =>
    host
      .querySelector(`[data-section="${key}"]`)
      ?.getAttribute("aria-expanded");
  host.querySelector('[data-section="CHIPS"]').click();
  host.querySelector('[data-section="CD4000"]').click();
  host.querySelector('[data-section="CD4000/NAND"]').click();
  assert.equal(expanded("CD4000/NAND"), "true");
  assert.equal(expanded("CD4000"), "true");
  assert.equal(expanded("CHIPS"), "true");
  assert.equal(expanded("74LS"), "false");
});

test("Combined filter: matches from both families, each under its own folder", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  panel.setFamilyMode("combined");
  typeFilter(panel.element, "quad 2-input nand");
  const refs = [...host.querySelectorAll(".palette-item")].map(
    (i) => i.dataset.ref,
  );
  assert.ok(refs.includes("74LS00") && refs.includes("CD4011B"), refs);
  assert.ok(refsUnder(host, "CD4000/NAND").includes("CD4011B"));
});

test("a filter matching only a hidden family says where the part is", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  typeFilter(panel.element, "CD4011B");
  assert.equal(host.querySelectorAll(".palette-item").length, 0);
  const empty = host.querySelector(".palette-empty").textContent;
  assert.match(empty, /CD4011B/);
  assert.match(empty, /Settings/);
  // Several hidden matches are counted rather than listed.
  typeFilter(panel.element, "CD40");
  assert.match(host.querySelector(".palette-empty").textContent, /\d+ CD4000/);
  typeFilter(panel.element, "zzz");
  assert.doesNotMatch(host.querySelector(".palette-empty").textContent, /CD4/);
});

test("a part only Spice Lite simulates is offered only while it is on", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  const ids = () =>
    [...host.querySelectorAll(".palette-item")].map((i) => i.dataset.ref);
  const spiceOnly = PALETTE_DEFS.filter((d) => d.spiceOnly === true);
  assert.deepEqual(spiceOnly.map((d) => d.id).sort(), ["ac", "adapter", "load", "meter", "speaker", "transformer"]); // prettier-ignore
  for (const def of spiceOnly) assert.ok(!ids().includes(def.id), def.id);
  // Looked for, it says where it is.
  typeFilter(panel.element, "speaker");
  assert.deepEqual(ids(), []);
  assert.match(host.querySelector(".palette-empty").textContent, /Spice Lite/); // prettier-ignore
  // On, it is there — the speaker on a shelf of its own.
  panel.setSpiceLite({ enabled: true });
  assert.deepEqual(ids(), ["speaker"]);
  typeFilter(panel.element, "");
  // (The multimeter is never in the tray: the toolbar takes it out.)
  for (const def of spiceOnly) assert.equal(ids().includes(def.id), def.trayless !== true, def.id); // prettier-ignore
  assert.ok(refsUnder(host, "Audio").includes("speaker"));
  // And off again, gone.
  panel.setSpiceLite({ enabled: false });
  for (const def of spiceOnly) assert.ok(!ids().includes(def.id), def.id);
});

test("a family the open project uses is shown whatever the mode, until reset", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  panel.noteProjectFamilies(["CD4000"]);
  // Shown as if Combined: both family folders.
  assert.equal(host.querySelectorAll(".palette-family").length, 2);
  assert.ok(refsUnder(host, "CD4000/NAND").includes("CD4011B"));
  // Sticky: noting nothing new keeps it.
  panel.noteProjectFamilies([]);
  assert.equal(host.querySelectorAll(".palette-family").length, 2);
  // A new project forgets it.
  panel.resetProjectFamilies(["74LS"]);
  assert.equal(host.querySelector(".palette-family"), null);
  assert.equal(host.querySelector('.palette-item[data-ref="CD4011B"]'), null);
});

test("an unknown family mode reads as the default", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  panel.setFamilyMode("combined");
  panel.setFamilyMode("bogus");
  assert.equal(host.querySelector(".palette-family"), null);
  assert.equal(host.querySelector('.palette-item[data-ref="CD4011B"]'), null);
});

// ── The discretes: four flat groups, marked as limited ──────────────────────

/** A section's header by its identity. */
const sectionHeader = (host, id) =>
  host.querySelector(`[data-section="${id}"]`);

test("the discretes are four flat COMPONENTS groups, capacitors where they were", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  new PalettePanel(host, {});

  // No umbrella folder: each group's header sits straight in COMPONENTS.
  const components = sectionHeader(host, "COMPONENTS").nextElementSibling;
  for (const group of ["Capacitors", "Inductors", "Diodes", "Transistors"]) {
    assert.equal(sectionHeader(host, group)?.parentElement, components, group);
  }
  const refsOf = (group) =>
    [
      ...sectionHeader(host, group).nextElementSibling.querySelectorAll(
        ".palette-item",
      ),
    ].map((i) => i.dataset.ref);
  assert.deepEqual(refsOf("Capacitors"), ["cap-ceramic", "cap-electrolytic"]);
  assert.deepEqual(refsOf("Inductors"), ["inductor"]);
  assert.deepEqual(refsOf("Diodes"), ["diode", "zener", "bridge-rectifier"]);
  // One entry per transistor, as Resistors holds one per part.
  assert.deepEqual(refsOf("Transistors"), ["npn", "pnp", "nmos", "pmos"]);
});

test("those four groups — and only those — carry a red (i)", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  new PalettePanel(host, {});

  const marked = [...host.querySelectorAll(".palette-group")]
    .filter((h) => h.querySelector(".info-btn"))
    .map((h) => h.dataset.section);
  assert.deepEqual(marked, [
    "Capacitors",
    "Inductors",
    "Diodes",
    "Transistors",
  ]);
  const NOTE =
    "These components have limited functionality but exist for the purpose " +
    "of export and design completeness.";
  for (const group of marked) {
    const header = sectionHeader(host, group);
    // Beside the NAME: the label, then the (i) — and no asterisk, which Jason
    // dropped as redundant beside it.
    const label = header.querySelector(".palette-group-label");
    const info = header.querySelector(".info-btn");
    assert.equal(label.nextElementSibling, info);
    assert.equal(info.nextElementSibling, null);
    assert.ok(!header.textContent.includes("*"));
    // The app's own (i), recoloured — and a mark, not a second button inside
    // the header's: its tooltip is the note, word for word.
    assert.ok(info.classList.contains("info-btn--danger"));
    assert.equal(info.tagName, "SPAN");
    assert.equal(info.title, NOTE);
    assert.equal(info.getAttribute("aria-label"), NOTE);
    assert.ok(info.querySelector("svg"), "the (i) glyph");
  }
  // The header still folds its group on a click.
  sectionHeader(host, "Diodes").click();
  assert.equal(
    sectionHeader(host, "Diodes").getAttribute("aria-expanded"),
    "true",
  );
});

test("Spice Lite drops the (i): it simulates what the note says is missing", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host, {});
  const marked = () =>
    [...host.querySelectorAll(".palette-group")]
      .filter((h) => h.querySelector(".info-btn"))
      .map((h) => h.dataset.section);

  panel.setSpiceLite({ enabled: true });
  assert.deepEqual(marked(), []);
  // Back on the digital engine, the four are marked again.
  panel.setSpiceLite({ enabled: false });
  assert.deepEqual(marked(), [
    "Capacitors",
    "Inductors",
    "Diodes",
    "Transistors",
  ]);
});

test("the mark is red: the (i) takes the danger colour", () => {
  const rules = cssRules();
  const danger = rules.get(".info-btn--danger");
  assert.equal(danger?.get("color"), "var(--color-danger)");
  assert.equal(danger?.get("border-color"), "var(--color-danger)");
});

// ── CUSTOM: the project's own chips (the chip designer) ─────────────────────

test("the CUSTOM folder offers New chip…, then each designed chip by its part number", () => {
  resetDom();
  const nand = { ...newCustomChip([]), name: "MYNAND", description: "my gate" };
  const other = {
    ...newCustomChip([nand]),
    id: "custom-00000002",
    name: "XYZ",
  };
  setCustomChips([nand, other]);
  try {
    const host = document.createElement("div");
    document.body.append(host);
    const picked = [];
    const menus = [];
    let created = 0;
    const panel = new PalettePanel(host, {
      onPickChip: (ref) => picked.push(ref),
      onNewCustomChip: () => (created += 1),
      onCustomChipMenu: (ref) => menus.push(ref),
    });

    // It is a chip shelf: inside CHIPS, never a top-level section of its own
    // (so the shut tray's rail has no icon for it).
    const chipsBody = () =>
      host.querySelector('[data-section="CHIPS"]').nextElementSibling;
    const customHeader = () => host.querySelector('[data-section="CUSTOM"]');
    assert.equal(customHeader().parentElement, chipsBody());
    assert.ok(customHeader().classList.contains("palette-custom-folder"));

    const rows = [...host.querySelectorAll(".palette-item--custom")];
    assert.deepEqual(
      rows.map((r) => r.querySelector(".palette-item-id").textContent),
      ["MYNAND", "XYZ"],
    );
    // The glyph a library chip never carries — the same mark as on the desk.
    assert.ok(rows[0].querySelector(".palette-custom-glyph svg"));

    host.querySelector(".palette-custom-new").click();
    assert.equal(created, 1);
    rows[0].click();
    assert.deepEqual(picked, [nand.id], "a click places it like any chip");
    rows[1].dispatchEvent(
      new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );
    assert.deepEqual(menus, [other.id]);

    // The filter finds a designed chip by the part number printed on it, and
    // offers no "New chip…" among the results.
    typeFilter(host, "mynand");
    assert.deepEqual(
      [...host.querySelectorAll(".palette-item--custom")].map(
        (r) => r.dataset.ref,
      ),
      [nand.id],
    );
    assert.equal(host.querySelector(".palette-custom-new"), null);
    // Matching no library part, the CHIPS folder still comes up to hold it.
    assert.equal(customHeader().parentElement, chipsBody());

    // In a Combined tray it stands beside the family folders.
    typeFilter(host, "");
    panel.setFamilyMode("combined");
    const beside = [...chipsBody().children]
      .map((c) => c.dataset.section)
      .filter(Boolean)
      .slice(0, 3);
    assert.deepEqual(beside, ["74LS", "CD4000", "CUSTOM"]);
    panel.setFamilyMode("74LS");

    // A chip designed later reaches the tray without a rebuild of anything else.
    typeFilter(host, "");
    setCustomChips([nand]);
    panel.refreshCustomChips();
    assert.equal(host.querySelectorAll(".palette-item--custom").length, 1);
  } finally {
    setCustomChips([]);
  }
});

test("a RETIRED part is never offered, filtered for or not — the new digit is", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const panel = new PalettePanel(host);
  const ids = () =>
    [...host.querySelectorAll(".palette-item")].map((i) => i.dataset.ref);
  assert.ok(!ids().includes("seg8cc") && !ids().includes("seg8ca"));
  assert.ok(ids().includes("seg7cc") && ids().includes("seg7ca"));
  typeFilter(panel.element, "seg8");
  assert.deepEqual(ids(), []);
});

test("SIGNALS: Signal, Data, Output, Input — Data arms its own placement and fills on its own cap", () => {
  resetDom();
  const host = document.createElement("div");
  document.body.append(host);
  const picked = [];
  const panel = new PalettePanel(host, {
    onPickIntegration: (kind) => picked.push(kind),
  });
  const rows = [...host.querySelectorAll(".palette-signal-item")];
  assert.deepEqual(
    rows.map((r) => r.querySelector(".palette-item-title").textContent),
    ["Signal", "Data", "Output", "Input"],
  );
  const data = host.querySelector('[data-integration="data"]');
  assert.equal(data.querySelector(".palette-item-id").textContent, "⇉");
  data.click();
  assert.deepEqual(picked, ["data"]);
  panel.setIntegrationsFull(true);
  assert.equal(data.disabled, false, "a full serial rail leaves Data alone");
  panel.setDataFull(true);
  assert.equal(data.disabled, true);
  assert.match(data.title, /7 data buses/);
  panel.setDataFull(false);
  assert.equal(data.disabled, false);
});
