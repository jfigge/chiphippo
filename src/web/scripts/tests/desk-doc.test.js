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

// Tests for the desk document model (model/desk-doc.js).

import test from "node:test";
import assert from "node:assert/strict";

import {
  DOC_VERSION,
  DeskDoc,
  MAX_WIRE_POINTS,
  emptyDocument,
  isEmptyDocument,
  normalizeDocument,
} from "../model/desk-doc.js";
import { buildOccupancy } from "../model/occupancy.js";
import { MAX_SIGNALS, SIGNAL_COLORS } from "../model/signals.js";
import { boardSize, spec } from "../model/breadboard.js";

// Strip heights are MEASURED, not whole pitches (board-types.js): a rail is
// 3.70 units tall (9.4 mm) and a pin-board 14.02 (35.6), so a kit stacks at
// y 0 · 3.70 · 17.72 and stands 21.42 tall. Every fixture below stacks by
// these rather than by a literal, and `q` is the 0.01 grid a board origin is
// stored on — a sum of two measured heights is not exactly representable, and
// the document quantizes what it stores.
const q = (n) => Math.round(n * 100) / 100;
const RAIL_H = spec("rail-full").height;
const PINS_H = spec("pins-full").height;
const TINY_H = spec("pins-tiny").height;
const KIT_H = q(2 * RAIL_H + PINS_H);

test("a fresh DeskDoc serializes to the empty document shape", () => {
  assert.deepEqual(new DeskDoc(null).toJSON(), {
    version: DOC_VERSION,
    boards: [],
    components: [],
    wires: [],
    buses: [],
    netNames: [],
    annotations: [],
    scopeChannels: [],
    signals: [],
    integrations: [],
    nextBoardId: 1,
    nextGroupId: 1,
    nextComponentId: 1,
    nextPsuId: 1,
    nextClockId: 1,
    nextWireId: 1,
    nextBusId: 1,
    nextAnnotationId: 1,
    nextScopeChannelId: 1,
    nextSignalId: 1,
    nextOutputId: 1,
    nextInputId: 1,
    nextDataId: 1,
  });
  assert.deepEqual(new DeskDoc(null).toJSON(), emptyDocument());
});

test("isEmptyDocument: nothing on the desk, whatever the counters say", () => {
  assert.equal(isEmptyDocument(emptyDocument()), true);
  assert.equal(isEmptyDocument(null), true, "no document is no content");
  assert.equal(isEmptyDocument({}), true, "and neither is a junk one");

  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  assert.equal(isEmptyDocument(doc.toJSON()), false);

  // The counters remember bb1, but the desk itself is bare again.
  doc.removeBoard("bb1");
  const bare = doc.toJSON();
  assert.equal(bare.nextBoardId, 2, "the id is spent");
  assert.equal(isEmptyDocument(bare), true, "and the desk is empty regardless");
});

test("addBoard: fresh bb<n> ids, x on the lattice, y to two decimals", () => {
  const doc = new DeskDoc(null);
  // The axes snap differently and deliberately: a column IS a pitch, so x is
  // whole; vertically there is no lattice to snap to (a rail is 3.70 tall), so
  // y keeps the 0.01 grid the document stores boards on.
  const b1 = doc.addBoard("pins-full", 3.4, -2.6);
  assert.deepEqual(b1, {
    id: "bb1",
    type: "pins-full",
    x: 3,
    y: -2.6,
    rot: 0,
    group: null, // a strip added on its own is loose
    name: "bb1", // born named after its id — the one messages quote
  });
  const b2 = doc.addBoard("pins-tiny", 0.2, 30);
  assert.equal(b2.id, "bb2");
  assert.equal(b2.name, "bb2");
  assert.deepEqual(
    doc.boards.map((b) => b.id),
    ["bb1", "bb2"],
  );
});

test("setBoardParams: sets, clears, and round-trips Name/Description", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  assert.equal(doc.getBoard("bb1").name, "bb1", "born named after its id");
  assert.equal("description" in doc.getBoard("bb1"), false, "omitted until set"); // prettier-ignore

  const set = doc.setBoardParams("bb1", {
    name: "Main board",
    description: "holds the CPU",
  });
  assert.equal(set.name, "Main board");
  assert.equal(set.description, "holds the CPU");
  assert.deepEqual(doc.getBoard("bb1"), {
    id: "bb1",
    type: "pins-full",
    x: 0,
    y: 0,
    rot: 0,
    group: null,
    name: "Main board",
    description: "holds the CPU",
  });

  // It survives serialization AND a reload through normalizeDocument.
  const reloaded = normalizeDocument(doc.toJSON());
  assert.equal(reloaded.boards[0].name, "Main board");
  assert.equal(reloaded.boards[0].description, "holds the CPU");

  // An empty string clears the field back to omitted.
  doc.setBoardParams("bb1", { name: "", description: "" });
  assert.equal("name" in doc.getBoard("bb1"), false);
  assert.equal("description" in doc.getBoard("bb1"), false);
  assert.ok(!("name" in normalizeDocument(doc.toJSON()).boards[0]));

  assert.throws(() => doc.setBoardParams("nope", { name: "x" }), {
    code: "NOT_FOUND",
  });
});

test("addBoard: rejects junk types and non-finite positions", () => {
  const doc = new DeskDoc(null);
  assert.throws(() => doc.addBoard("mega", 0, 0), { code: "INVALID_TYPE" });
  assert.throws(() => doc.addBoard("full", 0, 0), { code: "INVALID_TYPE" }); // a kit
  assert.throws(() => doc.addBoard("pins-full", NaN, 0), {
    code: "INVALID_ARG",
  });
});

test("addBoard: rejects overlap with an existing board's outline", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0); // 65 × 14 at (0,0)
  assert.throws(() => doc.addBoard("pins-tiny", 10, 10), { code: "OVERLAP" });
  // Snapping happens BEFORE the check: 64.7 snaps to 65 → touching, allowed.
  const beside = doc.addBoard("pins-half", 64.7, 0);
  assert.deepEqual([beside.x, beside.y], [65, 0]);
  // Edge-to-edge below: a pin-board is 14.02 tall, so that is where a rail
  // dovetails onto it — 14 would be a hundredth of a pitch INTO it.
  doc.addBoard("rail-full", 0, PINS_H);
  assert.equal(doc.boards.length, 3);
});

test("removed ids are never reused, even across serialize + reload", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-tiny", 0, 0); // bb1
  doc.addBoard("pins-tiny", 30, 0); // bb2
  doc.removeBoard("bb2");
  assert.equal(doc.addBoard("pins-tiny", 60, 0).id, "bb3");

  // Round-trip through the persisted form: the counter survives.
  const reloaded = new DeskDoc(doc.toJSON());
  reloaded.removeBoard("bb3");
  assert.equal(reloaded.addBoard("pins-tiny", 90, 0).id, "bb4");
});

test("moveBoard: snaps, ignores its own footprint, rejects other overlaps", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-tiny", 0, 0);
  doc.addBoard("pins-tiny", 40, 0);
  // Nudge within its own footprint — fine.
  assert.deepEqual(doc.moveBoard("bb1", 1.2, 0.4), {
    id: "bb1",
    type: "pins-tiny",
    x: 1,
    y: 0.4,
    rot: 0,
    group: null,
    name: "bb1",
  });
  // Onto the other board — rejected, position unchanged.
  assert.throws(() => doc.moveBoard("bb1", 39, 0), { code: "OVERLAP" });
  assert.deepEqual(doc.getBoard("bb1"), {
    id: "bb1",
    type: "pins-tiny",
    x: 1,
    y: 0.4,
    rot: 0,
    group: null,
    name: "bb1",
  });
  assert.throws(() => doc.moveBoard("bb9", 0, 0), { code: "NOT_FOUND" });
});

test("moveBoard tears a grouped strip out and regroups the remainder", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // bb1 rail@0 · bb2 pins@3 · bb3 rail@16, one group
  const orig = doc.getBoard("bb2").group;
  assert.ok(orig != null, "kit strips start grouped");

  doc.moveBoard("bb1", 200, 200); // drag the top rail far off on its own

  const group = Object.fromEntries(doc.boards.map((b) => [b.id, b.group]));
  assert.equal(group.bb1, null, "the moved strip goes loose");
  assert.equal(
    group.bb2,
    group.bb3,
    "the still-flush remainder shares a group",
  );
  assert.ok(group.bb2 != null, "and it is a real group, not loose");
  assert.notEqual(group.bb2, orig, "a FRESH id, never the stale spanning one");
});

test("moveBoard: an upright rail is collision-checked at its TURNED size", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("rail-full", 0, 0, 90); // bb1: 3 wide × 64 tall
  doc.addBoard("pins-full", 10, 30); // bb2: 64 × 13, clear to the right
  // Sliding the upright rail so its 64-tall sweep crosses the pin-board must
  // be rejected. Checked flat (64×3) the boxes miss and it would wrongly pass,
  // writing an overlap into the document.
  assert.throws(() => doc.moveBoard("bb1", 8, 20), { code: "OVERLAP" });
  assert.deepEqual(doc.getBoard("bb1"), {
    id: "bb1",
    type: "rail-full",
    x: 0,
    y: 0,
    rot: 90,
    group: null,
    name: "bb1",
  });
});

test("removeBoard: NOT_FOUND on unknown ids", () => {
  const doc = new DeskDoc(null);
  assert.throws(() => doc.removeBoard("bb1"), { code: "NOT_FOUND" });
});

test("removeBoard: pulling the middle strip re-derives the survivors' groups", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // bb1 rail@0 · bb2 pins@3 · bb3 rail@16, all g1
  doc.removeBoard("bb2"); // the two rails are now 13 pitch apart

  // They no longer touch, so they must no longer be one draggable unit — each
  // is loose, and a grab moves only itself.
  assert.equal(doc.getBoard("bb1").group, null);
  assert.equal(doc.getBoard("bb3").group, null);
  assert.deepEqual(
    doc.groupMembers("bb1").map((b) => b.id),
    ["bb1"],
  );
});

test("removeBoard: a still-mated run keeps a group; a lone survivor goes loose", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // bb1 rail@0 · bb2 pins@3 · bb3 rail@16, g1

  // Remove the TOP rail. The pin-board and bottom rail are still flush, so the
  // survivors stay one unit — under a freshly-derived id, not the old g1.
  doc.removeBoard("bb1");
  const g = doc.getBoard("bb2").group;
  assert.ok(g != null);
  assert.equal(doc.getBoard("bb3").group, g);
  assert.deepEqual(
    doc.groupMembers("bb2").map((b) => b.id),
    ["bb2", "bb3"],
  );

  // Remove the pin-board too: the last rail stands alone and goes loose.
  doc.removeBoard("bb2");
  assert.equal(doc.getBoard("bb3").group, null);
});

test("canPlace mirrors the add/move overlap rule", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  assert.equal(doc.canPlace("pins-tiny", 5, 5), false);
  assert.equal(doc.canPlace("pins-tiny", 0, PINS_H), true);
  assert.equal(doc.canPlace("pins-full", 0.4, 0, { ignoreId: "bb1" }), true);
});

test("normalizeDocument: junk → empty; bad boards dropped; coords quantized", () => {
  assert.deepEqual(normalizeDocument(null), emptyDocument());
  assert.deepEqual(normalizeDocument("junk"), emptyDocument());
  assert.deepEqual(normalizeDocument([1, 2]), emptyDocument());

  const doc = normalizeDocument({
    version: DOC_VERSION,
    boards: [
      { id: "bb2", type: "pins-half", x: 3.6, y: 1.2 },
      { id: "bb2", type: "pins-tiny", x: 0, y: 0 }, // duplicate id — dropped
      { id: "nope", type: "pins-tiny", x: 0, y: 0 }, // bad id — dropped
      { id: "bb3", type: "mega", x: 0, y: 0 }, // bad type — dropped
      { id: "bb4", type: "full", x: 0, y: 0 }, // a kit, not a strip — dropped
      { id: "bb5", type: "pins-tiny", x: NaN, y: 0 }, // bad coords — dropped
    ],
    components: [
      { id: "c2", kind: "chip", ref: "74LS00", board: "bb2", anchor: "e3" },
      { id: "c2", kind: "chip", ref: "74LS04", board: "bb2", anchor: "e12" }, // dup id
      { id: "c3", kind: "chip", ref: "9999", board: "bb2", anchor: "e3" }, // bad ref
      { id: "c4", kind: "chip", ref: "74LS00", board: "bb9", anchor: "e3" }, // no board
      { id: "c5", kind: "blob", ref: "74LS00", board: "bb2", anchor: "e3" }, // bad kind
    ],
    wires: "not-an-array",
  });
  // Quantized to the storage grid, NOT re-snapped to whole pitches: a strip
  // dovetailed against an upright rail (3.70 wide) legitimately sits on a
  // fraction, and rounding on the way in would shove it out of its own joint.
  assert.deepEqual(doc.boards, [
    { id: "bb2", type: "pins-half", x: 3.6, y: 1.2, rot: 0, group: null },
  ]);
  assert.deepEqual(doc.components, [
    {
      id: "c2",
      kind: "chip",
      ref: "74LS00",
      board: "bb2",
      anchor: "e3",
      params: {},
    },
  ]);
  assert.deepEqual(doc.wires, []);
  // Counters advance past the max surviving ids.
  assert.equal(doc.nextBoardId, 3);
  assert.equal(doc.nextComponentId, 3);
});

test("normalizeDocument: an explicit larger nextBoardId wins (never reuse)", () => {
  const doc = normalizeDocument({
    boards: [{ id: "bb1", type: "pins-tiny", x: 0, y: 0 }],
    nextBoardId: 9,
  });
  assert.equal(doc.nextBoardId, 9);
});

test("normalizeDocument: group ids survive; junk groups degrade to loose", () => {
  const doc = normalizeDocument({
    boards: [
      { id: "bb1", type: "rail-full", x: 0, y: 0, rot: 0, group: "g4" },
      { id: "bb2", type: "pins-full", x: 0, y: 4, rot: 0, group: "g4" },
      { id: "bb3", type: "pins-tiny", x: 0, y: 40, rot: 0, group: "nope" }, // → loose
    ],
  });
  assert.deepEqual(
    doc.boards.map((b) => b.group),
    ["g4", "g4", null],
  );
  assert.equal(doc.nextGroupId, 5); // a group id is never reused either
});

test("normalizeDocument drops a wire whose endpoint sits on a chip pin", () => {
  const doc = normalizeDocument({
    boards: [{ id: "bb1", type: "pins-full", x: 0, y: 0 }],
    components: [
      { id: "c1", kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" },
    ],
    wires: [
      // bb1.e5 is c1's pin-1 hole — a wire may not share it (one lead/point).
      { id: "w1", from: "bb1.e5", to: "bb1.a20", color: "red" },
      { id: "w2", from: "bb1.a10", to: "bb1.a20", color: "red" }, // clean → kept
    ],
  });
  assert.deepEqual(
    doc.wires.map((w) => w.id),
    ["w2"],
    "the pin-colliding wire is dropped, the clean one survives",
  );
});

test("normalizeDocument keeps only the first of two wires sharing a hole", () => {
  const doc = normalizeDocument({
    boards: [{ id: "bb1", type: "pins-full", x: 0, y: 0 }],
    wires: [
      { id: "w1", from: "bb1.a5", to: "bb1.a10", color: "red" },
      { id: "w2", from: "bb1.a5", to: "bb1.a20", color: "red" }, // shares a5 → dropped
    ],
  });
  assert.deepEqual(
    doc.wires.map((w) => w.id),
    ["w1"],
  );
});

test("normalizeDocument drops a part that does not seat on its board", () => {
  // A DIP-14 needs 7 columns. Anchored at e60 on a 63-column pin-board its
  // last three pins hang off the end — they resolve to nothing, so the chip is
  // electrically dead while still LOOKING present. Counts used to match, which
  // is exactly what made this invisible.
  const doc = normalizeDocument({
    boards: [{ id: "bb1", type: "pins-full", x: 0, y: 0 }],
    components: [
      { id: "c1", kind: "chip", ref: "74LS00", board: "bb1", anchor: "e60" },
      { id: "c2", kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" },
    ],
  });
  assert.deepEqual(
    doc.components.map((c) => c.id),
    ["c2"],
    "the overhanging chip is dropped, the seated one survives",
  );
});

test("normalizeDocument drops a board that overlaps one already loaded", () => {
  // The one invariant the loader used to skip. `canPlace` refuses an overlap
  // at placement time and `canMoveBoardsBy` at drop time, so the app cannot
  // produce this — but a hand-edited file could, and the result was a DEADLOCK:
  // every drag of either strip re-checked against the other and was refused,
  // so neither could ever be moved, with no cue but a drop that would not take.
  const doc = normalizeDocument({
    boards: [
      { id: "bb1", type: "pins-full", x: 0, y: 0 },
      { id: "bb2", type: "pins-full", x: 1, y: 1 }, // straight through bb1
      { id: "bb3", type: "pins-full", x: 0, y: 20 }, // clear of both
    ],
  });
  assert.deepEqual(
    doc.boards.map((b) => b.id),
    ["bb1", "bb3"],
    "first wins, as every other dedupe here does",
  );
  // And the desk it leaves behind is one you can actually rearrange.
  const live = new DeskDoc(doc);
  assert.equal(live.canMoveBoardsBy(["bb1"], 0, 1), true);
});

test("normalizeDocument drops a part seated in holes another already claims", () => {
  // The same rule as the board check above, one level down — and the half the
  // seating check could not see. That one proves each pin's hole EXISTS; this
  // proves it is FREE. `addComponent` has always refused an overlap, so only a
  // hand-edited file carries one, and it loaded clean: `buildOccupancy` is
  // last-writer-wins, so the loser's pins were masked ENTIRELY and the hover
  // readout, the probe and the build guide all named one chip where two sat.
  const doc = normalizeDocument({
    boards: [{ id: "bb1", type: "pins-full", x: 0, y: 0 }],
    components: [
      { id: "c1", kind: "chip", ref: "74LS00", board: "bb1", anchor: "e10" },
      { id: "c2", kind: "chip", ref: "74LS02", board: "bb1", anchor: "e10" }, // dead on top
      { id: "c3", kind: "chip", ref: "74LS04", board: "bb1", anchor: "e16" }, // pin 1 on c1's pin 7
      { id: "c4", kind: "chip", ref: "74LS08", board: "bb1", anchor: "e30" }, // clear
    ],
  });
  assert.deepEqual(
    doc.components.map((c) => c.id),
    ["c1", "c4"],
    "first wins, and a PARTIAL overlap counts",
  );
  assert.equal(
    buildOccupancy(doc).size,
    28,
    "14 pins per surviving chip — nothing masked",
  );
});

test("normalizeDocument: a rotated part's BENT lead claims its hole too", () => {
  // A bent lead resolves geometrically against whatever strip lies under it,
  // which is as real a claim on that hole as a footprint pin's — so the check
  // reads addresses, not the footprint's own holes.
  const seed = new DeskDoc(null);
  seed.addBoard("pins-full", 0, 0);
  seed.addComponent({
    kind: "discrete",
    ref: "resistor",
    board: "bb1",
    anchor: "a10",
    params: { rot: 90, end: { dx: 0, dy: -3 } }, // a10 -> d10
  });
  const raw = seed.toJSON();
  assert.equal(normalizeDocument(raw).components.length, 1, "it round-trips");

  // A second part reaching for d10 — the FREE end of the first — is refused.
  raw.components.push({
    id: "c2",
    kind: "discrete",
    ref: "resistor",
    board: "bb1",
    anchor: "d10",
    params: { rot: 90, end: { dx: 0, dy: -3 } },
  });
  assert.deepEqual(
    normalizeDocument(raw).components.map((c) => c.id),
    ["c1"],
  );
});

test("normalizeDocument: a part whose bend ends in its OWN anchor's hole is dropped", () => {
  // 0.3 along is still a10's hole: both leads of one resistor in one hole,
  // a part `canPlacePart` refuses, and loaded it was shorted across itself.
  const raw = {
    boards: [{ id: "bb1", type: "pins-full", x: 0, y: 0 }],
    components: [
      { id: "c1", kind: "discrete", ref: "resistor", board: "bb1", anchor: "a10", params: { rot: 90, end: { dx: 0.3, dy: 0 } } }, // prettier-ignore
      { id: "c2", kind: "discrete", ref: "resistor", board: "bb1", anchor: "a20", params: { rot: 90, end: { dx: 3, dy: 0 } } }, // prettier-ignore
    ],
    wires: [],
  };
  assert.deepEqual(normalizeDocument(raw).components.map((c) => c.id), ["c2"]); // prettier-ignore
});

test("normalizeDocument: flush boards are NOT an overlap — that is a mating", () => {
  // The whole dovetail rule depends on strips touching edge-to-edge, so a
  // shared edge must never read as an intersection. A kit is three strips
  // stacked flush; treating that as an overlap would eat every saved desk.
  const kit = new DeskDoc(null);
  kit.addKit("full", 0, 0);
  const raw = kit.toJSON();
  assert.equal(raw.boards.length, 3);
  assert.equal(
    normalizeDocument(raw).boards.length,
    3,
    "a placed kit round-trips whole",
  );
});

test("normalizeDocument: a flush joint survives WHEREVER the kit sits", () => {
  // THE ONE ABOVE PASSED THROUGHOUT THE BUG, because a kit at y 0 happens to
  // add up exactly. Vertical geometry is MEASURED, not lattice — a rail is 3.50
  // and a pin-board 14.02 — so at most offsets the sums are not exactly
  // representable: a rail at -9.03 ends at -5.529999999999999 against a board
  // starting at -5.53, and the strict `<` called that an overlap and DELETED
  // the board, with everything seated on it. It struck roughly one joint in
  // six, and Fit's whole-desk recentre re-rolled the dice on every load.
  //
  // So the assertion is a SWEEP, not a placement: every offset a desk can
  // actually be at, including the fractional ones a dovetailed stack produces.
  const failures = [];
  for (let i = -60; i <= 60; i++) {
    for (const frac of [0, 0.01, 0.49, 0.5, 0.51, 0.99]) {
      const y = i + frac;
      const doc = new DeskDoc(null);
      doc.addKit("full", 0, y);
      const kept = normalizeDocument(doc.toJSON()).boards.length;
      if (kept !== 3) failures.push(`y=${y} kept ${kept}/3`);
    }
  }
  assert.deepEqual(
    failures.slice(0, 10),
    [],
    `a flush kit lost strips at ${failures.length} offsets — see rectsOverlap`,
  );
});

test("normalizeDocument: the desk this was REPORTED on loads whole", () => {
  // Three 830 kits down the desk — a real saved project (an error-correcting
  // Hamming circuit), at the exact coordinates it was saved at. Eight of its
  // nine strips round harmlessly; the rail at -9.03 ends at -5.529999999999999
  // against the pin-board starting at -5.53, and that one joint took the board
  // out and 17 parts and 35 wires with it. Kept as literal numbers rather than
  // rebuilt from the kit table, because the point is these values.
  const boards = [
    ["bb14", "rail-full", -32.53],
    ["bb7", "pins-full", -29.03],
    ["bb25", "rail-full", -15.01],
    ["bb22", "rail-full", -9.03],
    ["bb23", "pins-full", -5.53], // ← the one that disappeared
    ["bb24", "rail-full", 8.49],
    ["bb29", "rail-full", 15],
    ["bb30", "pins-full", 18.5],
    ["bb31", "rail-full", 32.52],
  ];
  const raw = {
    ...emptyDocument(),
    boards: boards.map(([id, type, y]) => ({ id, type, x: -32, y, rot: 0 })),
    nextBoardId: 32,
  };
  const kept = normalizeDocument(raw).boards.map((b) => b.id);
  assert.deepEqual(
    kept,
    boards.map(([id]) => id),
    "every strip of a saved three-kit stack survives the loader",
  );
});

test("rectsOverlap still catches a REAL overlap, at the document's own quantum", () => {
  // The tolerance must not become a licence. A board coordinate is held to 0.01
  // (boardCoord), so the smallest overlap that can be expressed is 0.01 — four
  // orders of magnitude above FLUSH_EPS — and it must still be refused, or the
  // deadlock normalizeDocument exists to prevent comes straight back.
  const doc = new DeskDoc(null);
  const a = doc.addBoard("pins-full", 0, 0);
  const h = boardSize("pins-full", 0).height;
  assert.equal(doc.canPlace("pins-full", 0, h), true, "flush below is legal");
  assert.equal(
    doc.canPlace("pins-full", 0, h - 0.01),
    false,
    "one quantum INTO it is an overlap",
  );
  assert.ok(a);
});

test("normalizeDocument: an overlapping board takes its own contents with it", () => {
  // Dropping the strip has to drop what was seated on it and wired to it too,
  // or the document comes back referring to a board that is not there. That
  // falls out of the existing machinery (`boardIds`, `validEndpoint`) — this
  // pins that it really does.
  const doc = normalizeDocument({
    boards: [
      { id: "bb1", type: "pins-full", x: 0, y: 0 },
      { id: "bb2", type: "pins-full", x: 2, y: 2 },
    ],
    components: [
      { id: "c1", kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" },
      { id: "c2", kind: "chip", ref: "74LS00", board: "bb2", anchor: "e5" },
    ],
    wires: [
      { id: "w1", from: "bb1.a1", to: "bb1.a2", color: "red" },
      { id: "w2", from: "bb2.a1", to: "bb2.a2", color: "red" },
      { id: "w3", from: "bb1.a3", to: "bb2.a3", color: "red" },
    ],
  });
  assert.deepEqual(
    doc.boards.map((b) => b.id),
    ["bb1"],
  );
  assert.deepEqual(
    doc.components.map((c) => c.id),
    ["c1"],
    "the chip on the dropped strip goes with it",
  );
  assert.deepEqual(
    doc.wires.map((w) => w.id),
    ["w1"],
    "and so does every wire with an end on it, crossing ones included",
  );
});

test("normalizeDocument drops a part whose anchor defies its footprint", () => {
  // A DIP straddles the trench, so its anchor is a row-e hole. Row a is not a
  // seat a chip can take, and `typeof anchor === "string"` never noticed.
  const doc = normalizeDocument({
    boards: [{ id: "bb1", type: "pins-full", x: 0, y: 0 }],
    components: [
      { id: "c1", kind: "chip", ref: "74LS00", board: "bb1", anchor: "a5" },
      { id: "c2", kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" },
    ],
  });
  assert.deepEqual(
    doc.components.map((c) => c.id),
    ["c2"],
  );
});

test("normalizeDocument drops a part seated on the wrong board type", () => {
  // A rail strip has no grid rows, so a linear discrete cannot seat on one —
  // and pins-tiny is 17 columns, so column 25 does not exist.
  const doc = normalizeDocument({
    boards: [
      { id: "bb1", type: "rail-full", x: 0, y: 0 },
      { id: "bb2", type: "pins-tiny", x: 0, y: 4 },
    ],
    components: [
      {
        id: "c1",
        kind: "discrete",
        ref: "resistor",
        board: "bb1",
        anchor: "a3",
      },
      {
        id: "c2",
        kind: "discrete",
        ref: "resistor",
        board: "bb2",
        anchor: "a25",
      },
      {
        id: "c3",
        kind: "discrete",
        ref: "resistor",
        board: "bb2",
        anchor: "a5",
      },
    ],
  });
  assert.deepEqual(
    doc.components.map((c) => c.id),
    ["c3"],
  );
});

test("normalizeDocument KEEPS a rotated part whose bent lead floats", () => {
  // The seating rule must not swallow the documented floating-lead state: pull
  // a rail out from under a stood-up resistor and its far lead touches nothing.
  // That is a state a document legally falls into (addComponent refuses to
  // CREATE it, which is a different question), so a reload must preserve the
  // part exactly where it sits rather than quietly deleting it.
  const doc = normalizeDocument({
    boards: [{ id: "bb1", type: "pins-full", x: 0, y: 0 }],
    components: [
      {
        id: "c1",
        kind: "discrete",
        ref: "resistor",
        board: "bb1",
        anchor: "j20",
        params: { rot: 90, end: { dx: 0, dy: -8 } }, // bent onto bare desk
      },
    ],
  });
  assert.deepEqual(
    doc.components.map((c) => c.id),
    ["c1"],
    "a floating bent lead is preserved, not dropped",
  );
  assert.deepEqual(doc.components[0].params.end, { dx: 0, dy: -8 });
});

test("toJSON is a deep copy — later mutations don't leak into it", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-tiny", 0, 0);
  const snapshot = doc.toJSON();
  doc.moveBoard("bb1", 5, 5);
  assert.deepEqual(snapshot.boards[0], {
    id: "bb1",
    type: "pins-tiny",
    x: 0,
    y: 0,
    rot: 0,
    group: null,
    name: "bb1",
  });
});

// ── Breadboard kits & strip groups ───────────────────────────────────────────

test("kitPlacements / kitOutline describe a kit without touching the desk", () => {
  assert.deepEqual(DeskDoc.kitPlacements("half", 10.4, -2.6), [
    { type: "rail-half", x: 10, y: -2.6, rot: 0 },
    { type: "pins-half", x: 10, y: q(-2.6 + RAIL_H), rot: 0 },
    { type: "rail-half", x: 10, y: q(-2.6 + RAIL_H + PINS_H), rot: 0 },
  ]);
  // Rail (9.4 mm) + pin-board (35.6) + rail (9.4) stacked = a real 830.
  assert.deepEqual(DeskDoc.kitOutline("full"), { width: 64, height: KIT_H });
  assert.deepEqual(DeskDoc.kitOutline("tiny"), { width: 18, height: TINY_H });
  assert.throws(() => DeskDoc.kitPlacements("mega", 0, 0), {
    code: "INVALID_TYPE",
  });
});

test("canFlipKitRails: only an assembled kit with rails may flip them", () => {
  assert.equal(DeskDoc.canFlipKitRails("full"), true);
  assert.equal(DeskDoc.canFlipKitRails("half"), true);
  assert.equal(DeskDoc.canFlipKitRails("tiny"), false, "no rails at all");
  assert.equal(
    DeskDoc.canFlipKitRails("rail-full"),
    false,
    "a loose rail already owns R for its own whole-kit rotation",
  );
});

test("kitPlacements(flipRails: true) turns only the rail strips, 180°, same footprint", () => {
  const flat = DeskDoc.kitPlacements("full", 2, 5);
  const flipped = DeskDoc.kitPlacements("full", 2, 5, 0, true);
  assert.deepEqual(flipped, [
    { type: "rail-full", x: 2, y: 5, rot: 180 },
    { type: "pins-full", x: 2, y: q(5 + RAIL_H), rot: 0 },
    { type: "rail-full", x: 2, y: q(5 + RAIL_H + PINS_H), rot: 180 },
  ]);
  // Position of every strip is untouched by the flip — only `rot` differs.
  assert.deepEqual(
    flipped.map(({ rot, ...rest }) => rest),
    flat.map(({ rot, ...rest }) => rest),
  );
  // A kit with no rails (or a loose rail, which already owns whole-kit
  // rotation) ignores the flag rather than mis-turning its pin-board.
  assert.deepEqual(
    DeskDoc.kitPlacements("tiny", 0, 0, 0, true),
    DeskDoc.kitPlacements("tiny", 0, 0),
  );
});

test("addKit(flipRails: true) stores 180° on the rails only, and still mates", () => {
  const doc = new DeskDoc(null);
  const [railTop, pins, railBottom] = doc.addKit("full", 2, 5, 0, true);
  assert.equal(railTop.rot, 180);
  assert.equal(pins.rot, 0);
  assert.equal(railBottom.rot, 180);
  // A flipped kit dovetails with a second one exactly as an unflipped one
  // would — boardSize doesn't change, so mating is blind to the flip.
  const below = doc.addKit("full", 2, q(5 + KIT_H), 0, true);
  // railBottom dovetails with its OWN pin-board above it and the new kit's
  // top rail below it — both edge-to-edge, both the same width.
  assert.equal(doc.matingStrips(railBottom.id).length, 2, "still mates below");
  assert.equal(below[0].rot, 180);
});

test("addKit: seats every strip at its preset offset, sharing one group", () => {
  const doc = new DeskDoc(null);
  assert.deepEqual(doc.addKit("full", 2, 5), [
    // Every strip is named after its OWN id — a kit is three boards.
    { id: "bb1", type: "rail-full", x: 2, y: 5, rot: 0, group: "g1", name: "bb1" }, // prettier-ignore
    {
      id: "bb2",
      type: "pins-full",
      x: 2,
      y: q(5 + RAIL_H),
      rot: 0,
      group: "g1",
      name: "bb2",
    },
    { id: "bb3", type: "rail-full", x: 2, y: q(5 + RAIL_H + PINS_H), rot: 0, group: "g1", name: "bb3" }, // prettier-ignore
  ]);
  // The next kit is its own rigid unit, with its own group id.
  assert.deepEqual(
    doc.addKit("half", 0, 40).map((b) => [b.id, b.type, b.group]),
    [
      ["bb4", "rail-half", "g2"],
      ["bb5", "pins-half", "g2"],
      ["bb6", "rail-half", "g2"],
    ],
  );
});

test("addKit: a tiny breadboard is a single loose strip", () => {
  const doc = new DeskDoc(null);
  // The real 170-point part is a bare pin-board — nothing to group it with.
  assert.deepEqual(doc.addKit("tiny", 0.4, -0.4), [
    { id: "bb1", type: "pins-tiny", x: 0, y: -0.4, rot: 0, group: null, name: "bb1" }, // prettier-ignore
  ]);
  assert.equal(doc.toJSON().nextGroupId, 1); // no group id burned
});

test("addKit: all-or-nothing — nothing is added when one strip overlaps", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-tiny", 0, 20); // where the kit's pin-board would land
  assert.equal(doc.canPlaceKit("full", 0, 16), false);
  assert.throws(() => doc.addKit("full", 0, 16), { code: "OVERLAP" });
  // Not even the strips that WOULD have fitted are seated, and no id is spent.
  assert.deepEqual(
    doc.boards.map((b) => b.id),
    ["bb1"],
  );
  assert.equal(doc.toJSON().nextBoardId, 2);
  assert.equal(doc.toJSON().nextGroupId, 1);
  // Clear of it, the same kit seats fine.
  assert.equal(doc.canPlaceKit("full", 0, 40), true);
  assert.equal(doc.addKit("full", 0, 40).length, 3);
  assert.throws(() => doc.addKit("mega", 0, 0), { code: "INVALID_TYPE" });
  assert.throws(() => doc.addKit("full", NaN, 0), { code: "INVALID_ARG" });
});

test("addKit: a loose strip is placeable on its own, ungrouped", () => {
  const doc = new DeskDoc(null);
  // The bare parts out of the bag — each kit is exactly one strip.
  assert.deepEqual(doc.addKit("pins-full", 0, 0), [
    { id: "bb1", type: "pins-full", x: 0, y: 0, rot: 0, group: null, name: "bb1" }, // prettier-ignore
  ]);
  assert.deepEqual(doc.addKit("rail-half", 0, 40), [
    { id: "bb2", type: "rail-half", x: 0, y: 40, rot: 0, group: null, name: "bb2" }, // prettier-ignore
  ]);
  assert.equal(doc.toJSON().nextGroupId, 1); // no group id burned
});

test("matingStrips: same width and left edge, edge-to-edge in y", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 4); // bb1 — spans y 4…18.02
  doc.addBoard("rail-full", 0, q(4 - RAIL_H)); // bb2 — abuts bb1's top edge
  doc.addBoard("rail-full", 0, q(4 + PINS_H)); // bb3 — abuts bb1's bottom edge
  doc.addBoard("rail-full", 0, q(4 + PINS_H + RAIL_H + 1)); // bb4 — a pitch of daylight below bb3 // prettier-ignore
  doc.addBoard("rail-half", 70, 4); // bb5 — elsewhere entirely
  assert.deepEqual(
    doc.matingStrips("bb1").map((b) => b.id),
    ["bb2", "bb3"],
  );
  assert.deepEqual(
    doc.matingStrips("bb4").map((b) => b.id),
    [], // a gap is a gap, however small
  );
  // Width has to match, as the real dovetail does.
  doc.addBoard("pins-half", 0, q(4 - RAIL_H - PINS_H)); // bb6 — abuts bb2's top, wrong width // prettier-ignore
  assert.deepEqual(doc.matingStrips("bb6"), []);
  assert.deepEqual(doc.matingStrips("bb9"), []);
});

test("joinMatedGroup: a loose strip adopts the group it dovetails into", () => {
  const doc = new DeskDoc(null);
  doc.addKit("half", 0, 0); // bb1..bb3, group g1 — spans y 0…21.42
  doc.addBoard("rail-half", 0, KIT_H); // bb4 — flush under the kit's bottom rail
  assert.equal(doc.joinMatedGroup("bb4"), "g1");
  assert.deepEqual(
    doc.groupMembers("bb4").map((b) => b.id),
    ["bb1", "bb2", "bb3", "bb4"], // it drags with the whole board now
  );
  assert.equal(doc.toJSON().nextGroupId, 2); // the existing group was reused
});

test("joinMatedGroup: loose strips mint a group; touching nothing is a no-op", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 4); // bb1, loose
  doc.addBoard("rail-full", 0, q(4 - RAIL_H)); // bb2, loose — flush above it
  doc.addBoard("rail-full", 40, 40); // bb3 — off on its own
  assert.equal(doc.joinMatedGroup("bb2"), "g1");
  assert.deepEqual(
    doc.groupMembers("bb1").map((b) => b.group),
    ["g1", "g1"],
  );
  assert.equal(doc.joinMatedGroup("bb3"), null);
  assert.equal(doc.getBoard("bb3").group, null);
  assert.equal(doc.toJSON().nextGroupId, 2); // no id burned on the no-op
});

test("joinMatedGroup: a strip bridging two groups merges them into one", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // bb1..bb3, g1 — spans y 0…21.42
  doc.addKit("full", 0, q(KIT_H + RAIL_H)); // bb4..bb6, g2 — one rail lower
  doc.addBoard("rail-full", 0, KIT_H); // bb7 — fills the gap, touching both
  const group = doc.joinMatedGroup("bb7");
  assert.deepEqual(
    doc.groupMembers("bb7").map((b) => b.id),
    ["bb1", "bb2", "bb3", "bb4", "bb5", "bb6", "bb7"],
  );
  assert.equal(group, "g1"); // the oldest group absorbs the rest
  assert.equal(doc.toJSON().nextGroupId, 3); // and none is minted
});

test("matingStrips: boards dovetail side by side too, not just stacked", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0); // bb1 — 64 wide, 14.02 tall (spans x 0…64)
  doc.addBoard("pins-full", 64, 0); // bb2 — flush against bb1's right edge
  doc.addBoard("pins-full", 129, 0); // bb3 — a pitch of daylight past bb2
  doc.addBoard("pins-half", 0, PINS_H); // bb4 — below bb1 but half the width
  assert.deepEqual(
    doc.matingStrips("bb1").map((b) => b.id),
    ["bb2"], // bb4 is flush below, but too narrow to dovetail
  );
  // Side-by-side mating needs matching HEIGHT, as stacking needs matching
  // width — a rail never dovetails onto a pin-board's end.
  doc.addBoard("rail-full", 193, 0); // flush right of bb3, but 3.70 tall
  assert.deepEqual(doc.matingStrips("bb3"), []);
});

test("snapBoardsBy: the pull that lands a dragged set flush", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0); // bb1 — spans x 0…64
  doc.addBoard("pins-full", 100, 1); // bb2 — the one being dragged

  // Dragged to x = 66, y = 0: two pitch of gap, and now aligned in y.
  assert.deepEqual(doc.snapBoardsBy(["bb2"], -34, -1), { dx: -2, dy: 0 });
  // Dropped exactly flush, there is nothing left to pull.
  assert.deepEqual(doc.snapBoardsBy(["bb2"], -36, -1), { dx: 0, dy: 0 });
  // Still four pitch out — beyond the magnet's reach.
  assert.deepEqual(doc.snapBoardsBy(["bb2"], -32, -1), { dx: 0, dy: 0 });
  // A strip is never pulled towards a board moving WITH it.
  assert.deepEqual(doc.snapBoardsBy(["bb1", "bb2"], -34, -1), { dx: 0, dy: 0 });
});

test("snapKitAt: the same pull, for a kit that is not placed yet", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // bb1…bb3, spanning y 0…21.42

  assert.deepEqual(doc.snapKitAt("full", 0, q(KIT_H + 2)), { dx: 0, dy: -2 });
  assert.deepEqual(doc.snapKitAt("full", 0, KIT_H), { dx: 0, dy: 0 });
  assert.deepEqual(doc.snapKitAt("full", 0, 40), { dx: 0, dy: 0 });
  // A tiny board is the wrong width to stack under a full one.
  assert.deepEqual(doc.snapKitAt("tiny", 0, q(KIT_H + 2)), { dx: 0, dy: 0 });
});

test("matedChain: walks one way only, and never leaves the group", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // bb1 rail@0 · bb2 pins@3 · bb3 rail@16, g1
  // Grabbing the pin-board takes what hangs BELOW it, or what sits ABOVE it.
  assert.deepEqual(
    doc.matedChain("bb2", "forward").map((b) => b.id),
    ["bb2", "bb3"],
  );
  assert.deepEqual(
    doc.matedChain("bb2", "backward").map((b) => b.id),
    ["bb1", "bb2"],
  );
  // The end of a stack takes nothing with it.
  assert.deepEqual(
    doc.matedChain("bb3", "forward").map((b) => b.id),
    ["bb3"],
  );
  // A strip resting flush but never snapped is NOT part of the chain.
  doc.addBoard("rail-full", 0, KIT_H); // loose, mated geometrically to bb3
  assert.deepEqual(
    doc.matedChain("bb3", "forward").map((b) => b.id),
    ["bb3"],
  );
  assert.throws(() => doc.matedChain("bb2", "sideways"), {
    code: "INVALID_ARG",
  });
  assert.deepEqual(doc.matedChain("bb9", "forward"), []);
});

test("matedChain: forward means down AND right across a joined pair", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // bb1..bb3, g1 — the left board
  doc.addKit("full", 64, 0); // bb4..bb6, g2 — flush to its right
  assert.equal(doc.joinMatedGroup("bb5"), "g1"); // one six-strip unit

  // From the left pin-board: down to its own bottom rail, right to the other
  // board's pin-board, and on down to that one's bottom rail. The two TOP
  // rails are above, so they stay.
  assert.deepEqual(
    doc.matedChain("bb2", "forward").map((b) => b.id),
    ["bb2", "bb3", "bb5", "bb6"],
  );
  assert.deepEqual(
    doc.matedChain("bb5", "backward").map((b) => b.id),
    ["bb1", "bb2", "bb4", "bb5"],
  );
});

test("moveBoardsBy: a partial move tears the snap and re-groups both halves", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // bb1 rail@0 · bb2 pins@3 · bb3 rail@16, g1
  const chain = doc.matedChain("bb2", "forward").map((b) => b.id);

  doc.moveBoardsBy(chain, 0, 30);
  assert.deepEqual(
    doc.boards.map((b) => [b.id, b.y]),
    [
      ["bb1", 0], // left behind, exactly where it was
      ["bb2", q(RAIL_H + 30)],
      ["bb3", q(RAIL_H + PINS_H + 30)],
    ],
  );
  // Both halves are re-derived from what is still mated. The pair that
  // travelled stays a unit under a FRESH id; the strip left alone goes loose.
  assert.equal(doc.getBoard("bb1").group, null);
  assert.equal(doc.getBoard("bb2").group, "g2");
  assert.equal(doc.getBoard("bb3").group, "g2");
  assert.deepEqual(
    doc.groupMembers("bb2").map((b) => b.id),
    ["bb2", "bb3"],
  );
});

test("moveBoardsBy: a torn group never leaves both halves sharing an id", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // bb1..bb3, g1
  doc.addBoard("rail-full", 0, KIT_H); // bb4
  doc.joinMatedGroup("bb4"); // a four-strip stack, still g1

  // Tear it in the middle: two strips travel, two stay — and each pair is
  // still internally mated, so BOTH come out as groups of two.
  doc.moveBoardsBy(["bb3", "bb4"], 0, 40);
  const groups = doc.boards.map((b) => b.group);
  assert.equal(groups[0], groups[1]); // bb1 + bb2 still one unit
  assert.equal(groups[2], groups[3]); // bb3 + bb4 too
  assert.notEqual(groups[0], groups[2]); // but NOT the same unit
  assert.equal(doc.groupMembers("bb1").length, 2);
  assert.equal(doc.groupMembers("bb3").length, 2);
});

test("moveBoardsBy: moving a whole group leaves its id alone", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // bb1..bb3, g1
  doc.moveBoardsBy(["bb1", "bb2", "bb3"], 5, 5);
  assert.deepEqual(
    doc.boards.map((b) => b.group),
    ["g1", "g1", "g1"], // nothing was torn, so no id is burned
  );
  assert.equal(doc.toJSON().nextGroupId, 2);
});

test("moveBoardsBy: guards unknown ids, junk deltas, and overlaps", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // bb1..bb3
  doc.addBoard("pins-tiny", 0, 40); // bb4
  assert.throws(() => doc.moveBoardsBy(["bb1", "nope"], 0, 1), {
    code: "NOT_FOUND",
  });
  assert.throws(() => doc.moveBoardsBy([], 0, 1), { code: "NOT_FOUND" });
  assert.throws(() => doc.moveBoardsBy(["bb1"], NaN, 0), {
    code: "INVALID_ARG",
  });
  assert.throws(() => doc.moveBoardsBy(["bb3"], 0, 24), { code: "OVERLAP" });
  // A failed move changes nothing — not the positions, not the groups.
  assert.deepEqual(
    doc.boards.map((b) => [b.y, b.group]),
    [
      [0, "g1"],
      [RAIL_H, "g1"],
      [q(RAIL_H + PINS_H), "g1"],
      [40, null],
    ],
  );
});

/** Two full kits, well clear of one another, and one routed wire whose four
    bends sit over four different things: the pin-board it is wired to, the
    bare desk, that kit's bottom rail, and the OTHER kit entirely. It runs
    from the first kit to the second, so a move of either kit STRETCHES it and
    its bends are judged one by one. */
function docWithRoutedBends() {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // bb1 rail y0..3 · bb2 pins y3..16 · bb3 rail y16..19
  doc.addKit("full", 0, 30); // bb4 y30..33 · bb5 pins y33..46 · bb6 y46..49
  doc.addWire({
    from: "bb2.a1",
    to: "bb5.a5",
    layout: "routed",
    points: [
      { x: 20, y: 8 }, // over bb2
      { x: 100, y: 8 }, // out in the free desk to the right — over nothing
      { x: 20, y: 17 }, // over bb3, the same kit's bottom rail
      { x: 20, y: 34 }, // over bb5, the other kit
    ],
  });
  return doc;
}

test("wirePointsOverBoards: the bends drawn over a set ride it, PER POINT", () => {
  const doc = docWithRoutedBends();

  // Only the two over the named strips — a wire carries some of its bends and
  // not others, which is the whole point of the rule being geometric.
  assert.deepEqual([...doc.wirePointsOverBoards(["bb2", "bb3"])], [["w1", [0, 2]]]); // prettier-ignore
  assert.deepEqual([...doc.wirePointsOverBoards(["bb5"])], [["w1", [3]]]);
  // A strip with nothing drawn over it carries nothing, and neither does an
  // empty set. Wires with no riders are left out of the map entirely.
  assert.equal(doc.wirePointsOverBoards(["bb1"]).size, 0);
  assert.equal(doc.wirePointsOverBoards([]).size, 0);
});

test("moveBoardsBy: a bend over the moving strips travels with them", () => {
  const doc = docWithRoutedBends();
  doc.moveBoardsBy(["bb1", "bb2", "bb3"], 5, 7);

  assert.deepEqual(doc.wires[0].points, [
    { x: 25, y: 15 }, // rode bb2
    { x: 100, y: 8 }, // over nothing: the gap changed size, the bend stays
    { x: 25, y: 24 }, // rode bb3
    { x: 20, y: 34 }, // over the kit that did NOT move
  ]);
});

test("wirePointsOverBoards: a wire whose ends BOTH ride carries every bend", () => {
  const doc = docWithRoutedBends();
  // Both kits move: nothing about the wire changes relative to anything, so
  // the bend out in the gap travels too (a Select-All drag tore it before).
  const all = ["bb1", "bb2", "bb3", "bb4", "bb5", "bb6"];
  assert.deepEqual([...doc.wirePointsOverBoards(all)], [["w1", [0, 1, 2, 3]]]);
  // An end on a moving BRICK counts as riding when the caller names it.
  assert.deepEqual(
    [...doc.wirePointsOverBoards(["bb2"], { owners: ["bb5"] })],
    [["w1", [0, 1, 2, 3]]],
  );
  // A wire the caller moves some other way is left out.
  assert.equal(
    doc.wirePointsOverBoards(all, { exclude: new Set(["w1"]) }).size,
    0,
  );
  doc.moveBoardsBy(all, 0, 60);
  assert.deepEqual(doc.wires[0].points, [
    { x: 20, y: 68 },
    { x: 100, y: 68 },
    { x: 20, y: 77 },
    { x: 20, y: 94 },
  ]);
});

test("moveBoardsBy: a frozen `carried` set is used as given, never re-read", () => {
  const doc = docWithRoutedBends();
  // The gesture froze "nothing rides" at its press; the drop must not
  // re-derive the set from the document it is about to change.
  doc.moveBoardsBy(["bb1", "bb2", "bb3"], 5, 7, { carried: new Map() });
  assert.deepEqual(doc.wires[0].points[0], { x: 20, y: 8 });
});

test("moveBoardsBy: the riders are read BEFORE the strips move", () => {
  const doc = docWithRoutedBends();
  // Slide the first kit RIGHT, far enough that it lands on top of the bend
  // that was out in the free desk. A bend rides because of where it sat when
  // the move began, never because of where the strip ends up — otherwise a
  // board could scoop up routing it was never under.
  doc.moveBoardsBy(["bb1", "bb2", "bb3"], 40, 0); // bb2 now spans x40..104
  assert.deepEqual(doc.wires[0].points, [
    { x: 60, y: 8 }, // rode bb2
    { x: 100, y: 8 }, // the strip arrived under it — it still stays
    { x: 60, y: 17 }, // rode bb3
    { x: 20, y: 34 },
  ]);
});

test("groupMembers: the whole kit for a grouped strip, itself for a loose one", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // bb1..bb3, group g1
  doc.addBoard("pins-tiny", 70, 0); // bb4, loose
  assert.deepEqual(
    doc.groupMembers("bb2").map((b) => b.id),
    ["bb1", "bb2", "bb3"],
  );
  assert.deepEqual(doc.groupMembers("bb4"), [
    { id: "bb4", type: "pins-tiny", x: 70, y: 0, rot: 0, group: null, name: "bb4" }, // prettier-ignore
  ]);
  assert.deepEqual(doc.groupMembers("bb9"), []);
});

test("moveBoardBy: translates every member, preserving relative offsets", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // strips at y 0 / 3.70 / 17.72
  // Dragging ANY member drags the kit. The delta is NOT rounded here — the
  // gesture rounds its own (that is what makes a drag step pitch by pitch),
  // and a magnetic pull onto a measured strip is fractional by nature.
  assert.deepEqual(doc.moveBoardBy("bb2", 4, -3.4), [
    { id: "bb1", type: "rail-full", x: 4, y: -3.4, rot: 0, group: "g1", name: "bb1" }, // prettier-ignore
    { id: "bb2", type: "pins-full", x: 4, y: q(RAIL_H - 3.4), rot: 0, group: "g1", name: "bb2" }, // prettier-ignore
    { id: "bb3", type: "rail-full", x: 4, y: q(RAIL_H + PINS_H - 3.4), rot: 0, group: "g1", name: "bb3" }, // prettier-ignore
  ]);
  // The stack stays assembled — same offsets from the top strip as before.
  assert.deepEqual(
    doc.boards.map((b) => q(b.y - doc.getBoard("bb1").y)),
    [0, RAIL_H, q(RAIL_H + PINS_H)],
  );
  // A loose strip moves alone.
  doc.addBoard("pins-tiny", 70, 0); // bb4
  assert.deepEqual(
    doc.moveBoardBy("bb4", 1, 1).map((b) => b.id),
    ["bb4"],
  );
  assert.throws(() => doc.moveBoardBy("bb9", 1, 1), { code: "NOT_FOUND" });
  assert.throws(() => doc.moveBoardBy("bb1", NaN, 0), { code: "INVALID_ARG" });
});

test("canMoveBoardBy: fellow members never collide; outsiders do", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0); // bb1..bb3 at y 0 / 3.70 / 17.72
  doc.addBoard("pins-tiny", 0, 30); // bb4, loose, y 30…44.02
  // A one-unit nudge slides each strip over a fellow member's OLD outline —
  // allowed, because the group translates as one rigid unit.
  assert.equal(doc.canMoveBoardBy("bb1", 0, 1), true);
  assert.deepEqual(
    doc.moveBoardBy("bb3", 0, 1).map((b) => b.y),
    [1, q(RAIL_H + 1), q(RAIL_H + PINS_H + 1)],
  );
  // …but sliding the kit down onto the loose strip is rejected, unmoved.
  assert.equal(doc.canMoveBoardBy("bb2", 0, 12), false);
  assert.throws(() => doc.moveBoardBy("bb2", 0, 12), { code: "OVERLAP" });
  assert.deepEqual(
    doc.boards.map((b) => b.y),
    [1, q(RAIL_H + 1), q(RAIL_H + PINS_H + 1), 30],
  );
  assert.equal(doc.canMoveBoardBy("bb9", 0, 0), false);
});

// ── Components (Feature 40) ──────────────────────────────────────────────────

// bb1 is the full pin-board; tests that need rails add a rail strip as bb2.
function docWithFull() {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  return doc;
}

test("addComponent: seats a chip with a fresh c<n> id", () => {
  const doc = docWithFull();
  const chip = doc.addComponent({
    kind: "chip",
    ref: "74LS00",
    board: "bb1",
    anchor: "e5",
  });
  assert.deepEqual(chip, {
    id: "c1",
    kind: "chip",
    ref: "74LS00",
    board: "bb1",
    anchor: "e5",
    params: {},
  });
  assert.equal(
    doc.addComponent({
      kind: "chip",
      ref: "74LS04",
      board: "bb1",
      anchor: "e20",
    }).id,
    "c2",
  );
  assert.equal(doc.components.length, 2);
});

test("a stored `damaged` flag never loads back in", () => {
  // 12 V damage is RUN state that happens to live in the document, because the
  // pure engine reads the document to keep a dead chip dead. Two ways one can
  // be in a file — a project saved mid-run, and any document written before a
  // stop started clearing them — and neither may put a permanently dead chip on
  // the desk. `rot: 180` rides along to prove only `damaged` is dropped.
  const doc = docWithFull();
  const raw = doc.toJSON();
  raw.components = [
    {
      id: "c1",
      kind: "chip",
      ref: "74LS00",
      board: "bb1",
      anchor: "e5",
      params: { damaged: true, rot: 180 },
    },
  ];
  raw.nextComponentId = 2;

  const loaded = new DeskDoc(raw);
  assert.deepEqual(loaded.getComponent("c1").params, { rot: 180 });
  assert.equal(loaded.toJSON().components[0].params.damaged, undefined);
});

test("Spice Lite's brown smoke never loads back in either", () => {
  const doc = docWithFull();
  const raw = doc.toJSON();
  raw.components = [
    {
      id: "c1",
      kind: "chip",
      ref: "74LS00",
      board: "bb1",
      anchor: "e5",
      params: { overloaded: true, rot: 180 },
    },
  ];
  raw.nextComponentId = 2;
  const loaded = new DeskDoc(raw);
  assert.deepEqual(loaded.getComponent("c1").params, { rot: 180 });
  // …while the run's latch still gets in.
  loaded.setComponentParams("c1", { overloaded: true });
  assert.equal(loaded.getComponent("c1").params.overloaded, true);
  loaded.setComponentParams("c1", { overloaded: false });
  assert.equal(loaded.getComponent("c1").params.overloaded, undefined);
});

test("the run's own latch still gets in while it matters", () => {
  // The complement: the load path drops it, but setComponentParams must not —
  // that is how a chip stays dead from the tick it burnt to the end of the run.
  const doc = docWithFull();
  doc.addComponent({ kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" });
  doc.setComponentParams("c1", { damaged: true });
  assert.equal(doc.getComponent("c1").params.damaged, true);
});

test("setSchematicPos: sets, clears, and round-trips a Feature 150 nudge", () => {
  const doc = docWithFull();
  doc.addComponent({ kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" });

  const set = doc.setSchematicPos("c1", 12.5, -8);
  assert.deepEqual(set.schematicPos, { x: 12.5, y: -8 });
  assert.deepEqual(doc.getComponent("c1").schematicPos, { x: 12.5, y: -8 });

  // It survives serialization AND a reload through normalizeDocument.
  const reloaded = normalizeDocument(doc.toJSON());
  assert.deepEqual(reloaded.components[0].schematicPos, { x: 12.5, y: -8 });

  // A non-finite coordinate clears the hint (resets the symbol to auto-layout).
  doc.setSchematicPos("c1", NaN, 0);
  assert.equal(doc.getComponent("c1").schematicPos, undefined);
  assert.ok(!("schematicPos" in normalizeDocument(doc.toJSON()).components[0]));

  assert.throws(() => doc.setSchematicPos("nope", 1, 1), /no component/);
});

test("clearSchematicPositions: drops every nudge and reports the count", () => {
  const doc = docWithFull();
  doc.addComponent({ kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" });
  doc.addComponent({
    kind: "chip",
    ref: "74LS04",
    board: "bb1",
    anchor: "e20",
  });
  doc.setSchematicPos("c1", 1, 2);
  doc.setSchematicPos("c2", 3, 4);
  assert.equal(doc.clearSchematicPositions(), 2);
  assert.equal(doc.getComponent("c1").schematicPos, undefined);
  assert.equal(doc.getComponent("c2").schematicPos, undefined);
  assert.equal(doc.clearSchematicPositions(), 0); // idempotent
});

test("setComponentMeta: sets, clears, and round-trips Name/Description", () => {
  const doc = docWithFull();
  doc.addComponent({ kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" });
  assert.equal("name" in doc.getComponent("c1"), false, "omitted until set");

  const set = doc.setComponentMeta("c1", { name: "U1", description: "NAND" });
  assert.equal(set.name, "U1");
  assert.equal(set.description, "NAND");
  // Params (the def's own contract) stay untouched by meta — a separate bag.
  assert.deepEqual(doc.getComponent("c1").params, {});

  // It survives serialization AND a reload through normalizeDocument.
  const reloaded = normalizeDocument(doc.toJSON());
  assert.equal(reloaded.components[0].name, "U1");
  assert.equal(reloaded.components[0].description, "NAND");

  // An empty string clears the field back to omitted.
  doc.setComponentMeta("c1", { name: "", description: "" });
  assert.equal("name" in doc.getComponent("c1"), false);
  assert.equal("description" in doc.getComponent("c1"), false);
  assert.ok(!("name" in normalizeDocument(doc.toJSON()).components[0]));

  assert.throws(() => doc.setComponentMeta("nope", { name: "x" }), {
    code: "NOT_FOUND",
  });
});

test("addComponent: rejects bad kinds/refs/boards and illegal seats", () => {
  const doc = docWithFull();
  assert.throws(
    () =>
      doc.addComponent({
        kind: "psu",
        ref: "74LS00",
        board: "bb1",
        anchor: "e5",
      }),
    { code: "INVALID_KIND" },
  );
  assert.throws(
    () =>
      doc.addComponent({
        kind: "chip",
        ref: "9999",
        board: "bb1",
        anchor: "e5",
      }),
    { code: "INVALID_REF" },
  );
  assert.throws(
    () =>
      doc.addComponent({
        kind: "chip",
        ref: "74LS00",
        board: "bb9",
        anchor: "e5",
      }),
    { code: "NOT_FOUND" },
  );
  doc.addComponent({ kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" });
  assert.throws(
    () =>
      doc.addComponent({
        kind: "chip",
        ref: "74LS04",
        board: "bb1",
        anchor: "e8",
      }),
    { code: "ILLEGAL_PLACEMENT" },
  );
  // Rails / wrong rows are illegal anchors.
  assert.throws(
    () =>
      doc.addComponent({
        kind: "chip",
        ref: "74LS04",
        board: "bb1",
        anchor: "f20",
      }),
    { code: "ILLEGAL_PLACEMENT" },
  );
});

test("moveComponent: re-seats (same or other board), self-overlap allowed", () => {
  const doc = docWithFull();
  doc.addBoard("pins-tiny", 0, 30);
  doc.addComponent({ kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" });
  // Shift one column into its own footprint.
  assert.deepEqual(doc.moveComponent("c1", "bb1", "e6").anchor, "e6");
  // Cross-board re-seat.
  const moved = doc.moveComponent("c1", "bb2", "e2");
  assert.equal(moved.board, "bb2");
  assert.throws(() => doc.moveComponent("c9", "bb1", "e5"), {
    code: "NOT_FOUND",
  });
  doc.addComponent({ kind: "chip", ref: "74LS04", board: "bb1", anchor: "e5" });
  assert.throws(() => doc.moveComponent("c1", "bb1", "e6"), {
    code: "ILLEGAL_PLACEMENT",
  });
});

test("moveComponentWithWires: the part and its wiring are ONE mutation", () => {
  const doc = docWithFull();
  doc.addComponent({ kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" });
  doc.addWire({ from: "bb1.a5", to: "bb1.a40" }); // rides by `from`
  doc.addWire({ from: "bb1.j11", to: "bb1.j40" }); // rides by `from`

  const riding = doc.wiresRidingPart("c1");
  const plan = doc.planPartMove("c1", { board: "bb1", anchor: "e3", riding });
  const { component, wires } = doc.moveComponentWithWires(
    "c1",
    "bb1",
    "e3",
    plan,
  );
  assert.equal(component.anchor, "e3");
  assert.equal(wires.length, 2);
  assert.equal(doc.getWire("w1").from, "bb1.a3");
  assert.equal(doc.getWire("w2").from, "bb1.j9");
  assert.equal(doc.getWire("w1").to, "bb1.a40", "the far end never moves");
});

test("moveComponentWithWires: a refused batch rolls the WHOLE move back", () => {
  const doc = docWithFull();
  doc.addComponent({ kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" });
  doc.addWire({ from: "bb1.a11", to: "bb1.a40" }); // rides
  doc.addWire({ from: "bb1.a13", to: "bb1.a41" }); // in the way, and not riding
  const before = doc.toJSON();

  const riding = doc.wiresRidingPart("c1");
  const plan = doc.planPartMove("c1", { board: "bb1", anchor: "e7", riding });
  assert.throws(() => doc.moveComponentWithWires("c1", "bb1", "e7", plan), {
    code: "ILLEGAL_PLACEMENT",
  });
  // Half a move would have left the chip re-seated with its wires behind it —
  // exactly the silent rewiring the feature exists to prevent.
  assert.deepEqual(doc.toJSON(), before);
});

test("moveComponentWithWires: a routed rider's bend translates with it", () => {
  const doc = docWithFull();
  doc.addComponent({ kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" });
  doc.addWire({
    from: "bb1.a5",
    to: "bb1.d9", // both ends in the chip's own nodes → rigid
    layout: "routed",
    points: [{ x: 10, y: 20 }],
  });
  const riding = doc.wiresRidingPart("c1");
  const plan = doc.planPartMove("c1", { board: "bb1", anchor: "e7", riding });
  doc.moveComponentWithWires("c1", "bb1", "e7", plan);
  assert.deepEqual(doc.getWire("w1").points, [{ x: 12, y: 20 }]);
});

test("canMoveBoardsBy: a strip slid under a bent lead may not land it on a taken hole", () => {
  const doc = docWithFull();
  doc.addBoard("rail-full", 0, -4); // bb2 — a rail strip above the pin-board
  doc.addComponent({
    kind: "discrete",
    ref: "resistor",
    board: "bb1",
    anchor: "j10",
    params: { rot: 90, end: { dx: 0, dy: -3 } }, // reaches the rail's −7
  });
  doc.addWire({ from: "bb2.-8", to: "bb1.a30", color: "red" }); // one pitch along
  assert.equal(doc.isHoleFree("bb2.-7"), false);
  // Left by one: −8 slides under the bent lead, which already holds the wire.
  assert.equal(doc.canMoveBoardsBy(["bb2"], -1, 0), false);
  assert.throws(() => doc.moveBoardsBy(["bb2"], -1, 0), { code: "OVERLAP" });
  // Right by one: the lead lands on −6, free — and the move goes through.
  assert.equal(doc.canMoveBoardsBy(["bb2"], 1, 0), true);
  doc.moveBoardsBy(["bb2"], 1, 0);
  assert.equal(doc.isHoleFree("bb2.-6"), false);
  // The other way round: the part's OWN strip moved, its lead swept along
  // the rail onto the wire.
  assert.equal(doc.canMoveBoardsBy(["bb1"], 2, 0), false);
});

test("canMoveBoardsBy: with EVERY strip moving no bent lead re-lands — the whole desk translates", () => {
  // The fast path: a lead resolves against strips alone, so when every one
  // moves, each lead keeps its hole. The same lead and wire as above.
  const doc = docWithFull();
  doc.addBoard("rail-full", 0, -4); // bb2
  doc.addComponent({
    kind: "discrete",
    ref: "resistor",
    board: "bb1",
    anchor: "j10",
    params: { rot: 90, end: { dx: 0, dy: -3 } }, // reaches the rail's −7
  });
  doc.addWire({ from: "bb2.-8", to: "bb1.a30", color: "red" });
  assert.equal(doc.canMoveBoardsBy(["bb2"], -1, 0), false, "the rail alone");
  assert.equal(doc.canMoveBoardsBy(["bb1", "bb2"], -1, 0), true, "the desk");
  doc.moveBoardsBy(["bb1", "bb2"], -1, 0);
  assert.equal(doc.isHoleFree("bb2.-7"), false, "the lead kept its hole");
  assert.equal(doc.isHoleFree("bb2.-8"), false, "and the wire its own");
});

test("prepareClusterMove: with EVERY strip moving the staying leads keep their claims", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0); // bb1
  doc.addBoard("rail-full", 0, 14.02); // bb2 — flush below
  doc.addComponent({
    kind: "discrete",
    ref: "resistor",
    board: "bb1",
    anchor: "a9",
    params: { rot: 90, end: { dx: 0, dy: 2.76 } }, // stays; lead on the rail
  });
  const q = doc.addComponent({
    kind: "discrete",
    ref: "resistor",
    board: "bb1",
    anchor: "b6",
    params: { rot: 90, end: { dx: 0, dy: 3.76 } }, // moves; lead on the rail
  });
  const check = doc.prepareClusterMove({ componentIds: [q.id] });
  const all = { ids: new Set(["bb1", "bb2"]), dx: 3, dy: 0 };
  const at = (anchor) => [{ id: q.id, board: "bb1", anchor }];
  assert.equal(check(at("b6"), [], all), true, "riding its strip");
  // Onto the staying resistor's own hole: still claimed, still refused.
  assert.equal(check(at("a9"), [], all), false);
});

test("prepareClusterMove: a staying bent lead re-landed by a moving strip is judged where it lands", () => {
  // A STAYING resistor's bent lead in a rail that moves re-lands
  // geometrically; a selected resistor moving with the rail lands its own lead
  // on that same hole. The batch check must see the staying lead where it is
  // GOING (the commit's board check, run after the movers move, does), or the
  // preview shows green and the drop is refused.
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0); // bb1 — stays
  doc.addBoard("rail-full", 0, 14.02); // bb2 — flush below; it moves
  doc.addComponent({
    kind: "discrete",
    ref: "resistor",
    board: "bb1",
    anchor: "a9",
    params: { rot: 90, end: { dx: 0, dy: 2.76 } }, // stays
  });
  const q = doc.addComponent({
    kind: "discrete",
    ref: "resistor",
    board: "bb1",
    anchor: "b6",
    params: { rot: 90, end: { dx: 0, dy: 3.76 } }, // moves with bb2
  });
  const verdict = (shift) => {
    const boardShift = { ids: new Set(["bb2"]), dx: shift, dy: 0 };
    const placements = [{ id: q.id, board: "bb1", anchor: `b${6 + shift}` }];
    return (
      doc.canMoveBoardsBy(["bb2"], shift, 0, { movers: new Set([q.id]) }) &&
      doc.prepareClusterMove({ componentIds: [q.id] })(placements, [], boardShift) // prettier-ignore
    );
  };
  assert.equal(verdict(3), false); // both leads would land in one hole
  assert.equal(verdict(4), true);
  // …and the commit agrees with each verdict.
  const commit = (shift) => {
    const boardShift = { ids: new Set(["bb2"]), dx: shift, dy: 0 };
    const placements = [{ id: q.id, board: "bb1", anchor: `b${6 + shift}` }];
    const before = doc.snapshot();
    try {
      doc.moveClusterWithWires(placements, { boardShift });
      doc.moveBoardsBy(["bb2"], shift, 0);
      return true;
    } catch {
      doc.restore(before);
      return false;
    }
  };
  assert.equal(commit(3), false);
  assert.equal(commit(4), true);
});

test("canProbeAt: a meter probe cannot rest on a hole under a 600-mil chip's body", () => {
  // A wire end is refused there (the body claims the hole); a probe tip can
  // no more reach it. Either side of the body — the pin rows — is fine.
  const doc = docWithFull();
  doc.addComponent({
    kind: "chip",
    ref: "AT28C256",
    board: "bb1",
    anchor: "d5",
  }); // rows d/h, body e–g
  const meter = doc.addBrick("meter", 80, 0);
  assert.equal(doc.canProbeAt("bb1.f6"), false, "under the body");
  assert.equal(doc.canProbeAt("bb1.f6", { covered: doc.coveredAddresses() }), false); // prettier-ignore
  assert.equal(doc.canProbeAt("bb1.d6"), true, "a pin's own hole");
  assert.equal(doc.canProbeAt("bb1.c6"), true);
  assert.throws(() => doc.setMeterProbe(meter.id, "red", { at: "bb1.f6" }), {
    code: "INVALID_ARG",
  });
  doc.setMeterProbe(meter.id, "red", { at: "bb1.c6" });
});

test("addComponent: seats a rotated resistor by an anchor plus a lead bend", () => {
  const doc = docWithFull();
  doc.addBoard("rail-full", 0, -4); // bb2 — a rail strip above the pin-board
  const r = doc.addComponent({
    kind: "discrete",
    ref: "resistor",
    board: "bb1",
    anchor: "j7", // pin 1 above the trench, world (7, 1)
    params: { rot: 90, end: { dx: 0, dy: 11 } }, // the lead bends down to a7
  });
  assert.equal(r.params.rot, 90);
  assert.deepEqual(r.params.end, { dx: 0, dy: 11 });
  assert.equal(doc.isHoleFree("bb1.j7"), false); // both ends occupied
  assert.equal(doc.isHoleFree("bb1.a7"), false);
  // The lead may bend onto a NEIGHBOURING strip. The part stays seated on the
  // pin-board; 3 up from j10 (world 10, 1) is the rail strip's `-` hole 7.
  const rail = doc.addComponent({
    kind: "discrete",
    ref: "resistor",
    board: "bb1",
    anchor: "j10",
    params: { rot: 90, end: { dx: 0, dy: -3 } },
  });
  assert.equal(rail.board, "bb1"); // seated here, only REACHING the rail
  assert.deepEqual(rail.params.end, { dx: 0, dy: -3 });
  assert.equal(doc.isHoleFree("bb1.j10"), false);
  assert.equal(doc.isHoleFree("bb2.-7"), false);
  // A lead bent onto bare desk would float — legal as a leftover when a strip
  // is pulled away, never as a deliberate placement.
  assert.throws(
    () =>
      doc.addComponent({
        kind: "discrete",
        ref: "resistor",
        board: "bb1",
        anchor: "j20",
        params: { rot: 90, end: { dx: 0, dy: -8 } }, // clear above the rail
      }),
    { code: "ILLEGAL_PLACEMENT" },
  );
  // Coincident ends (a zero bend) are nonsense.
  assert.throws(
    () =>
      doc.addComponent({
        kind: "discrete",
        ref: "resistor",
        board: "bb1",
        anchor: "c5",
        params: { rot: 90, end: { dx: 0, dy: 0 } },
      }),
    { code: "ILLEGAL_PLACEMENT" },
  );
  // An off-lattice bend never survives normalization.
  assert.throws(
    () =>
      doc.addComponent({
        kind: "discrete",
        ref: "resistor",
        board: "bb1",
        anchor: "c8",
        params: { rot: 90, end: { dx: 0.5, dy: 3 } },
      }),
    { code: "ILLEGAL_PLACEMENT" },
  );
});

test("movePartEnds: repositions BOTH ends atomically; guards bad targets", () => {
  const doc = docWithFull();
  doc.addBoard("rail-full", 0, -4); // bb2 — a rail strip above the pin-board
  doc.addComponent({
    kind: "discrete",
    ref: "resistor",
    board: "bb1",
    anchor: "e10", // e10 ── e13
  });

  // Stand it up at j5 (world 5, 1) with the lead 3 up onto the rail strip's
  // `-` hole 3 (world 5, −2); both old holes are released.
  const moved = doc.movePartEnds("c1", "bb1", "j5", { dx: 0, dy: -3 });
  assert.equal(moved.board, "bb1");
  assert.equal(moved.anchor, "j5");
  assert.equal(moved.params.rot, 90);
  assert.deepEqual(moved.params.end, { dx: 0, dy: -3 });
  assert.equal(doc.isHoleFree("bb1.e10"), true);
  assert.equal(doc.isHoleFree("bb1.e13"), true);
  assert.equal(doc.isHoleFree("bb1.j5"), false);
  assert.equal(doc.isHoleFree("bb2.-3"), false);
  // Re-bending while keeping the anchor it already owns is fine (it ignores
  // itself): 1 across lands on the rail's next hole, `-4`.
  assert.deepEqual(
    doc.movePartEnds("c1", "bb1", "j5", { dx: 1, dy: -3 }).params.end,
    { dx: 1, dy: -3 },
  );
  assert.equal(doc.isHoleFree("bb2.-3"), true); // the old rail hole released
  assert.equal(doc.isHoleFree("bb2.-4"), false);

  // Unknown component / board.
  assert.throws(() => doc.movePartEnds("c9", "bb1", "a1", { dx: 3, dy: 0 }), {
    code: "NOT_FOUND",
  });
  assert.throws(() => doc.movePartEnds("c1", "bb9", "a1", { dx: 3, dy: 0 }), {
    code: "NOT_FOUND",
  });
  // Coincident ends, and a bend reaching nothing at all.
  assert.throws(() => doc.movePartEnds("c1", "bb1", "a1", { dx: 0, dy: 0 }), {
    code: "ILLEGAL_PLACEMENT",
  });
  assert.throws(() => doc.movePartEnds("c1", "bb1", "a1", { dx: 0, dy: 20 }), {
    code: "ILLEGAL_PLACEMENT",
  });
  // An end occupied by another part.
  doc.addComponent({
    kind: "discrete",
    ref: "led",
    board: "bb1",
    anchor: "a1", // a1, a2
  });
  assert.throws(() => doc.movePartEnds("c1", "bb1", "a1", { dx: 4, dy: 0 }), {
    code: "ILLEGAL_PLACEMENT",
  });
  // Non-rotatable parts don't have two free ends to move.
  doc.addComponent({
    kind: "discrete",
    ref: "sw-push",
    board: "bb1",
    anchor: "j1",
  });
  assert.throws(() => doc.movePartEnds("c3", "bb1", "a5", { dx: 3, dy: 0 }), {
    code: "INVALID_REF",
  });
});

test("rotateComponent: swings pin 2's lead 90° around pin 1; guards non-rotatable", () => {
  const doc = docWithFull();
  // Horizontal resistor: pin 1 at e10, pin 2 at e13 (offsets 0, 3).
  doc.addComponent({
    kind: "discrete",
    ref: "resistor",
    board: "bb1",
    anchor: "e10",
  });
  const rotated = doc.rotateComponent("c1");
  assert.equal(rotated.params.rot, 90);
  assert.equal(rotated.anchor, "e10"); // pin 1 fixed
  // The (3, 0) lead swings to (0, 3) — three rows down the same column, b10.
  assert.deepEqual(rotated.params.end, { dx: 0, dy: 3 });
  assert.equal(doc.isHoleFree("bb1.e10"), false);
  assert.equal(doc.isHoleFree("bb1.b10"), false);
  assert.equal(doc.isHoleFree("bb1.e13"), true); // old pin-2 hole freed

  // Unknown id and non-rotatable parts are guarded.
  assert.throws(() => doc.rotateComponent("c9"), { code: "NOT_FOUND" });
  doc.addComponent({
    kind: "discrete",
    ref: "sw-push",
    board: "bb1",
    anchor: "j1",
  });
  assert.throws(() => doc.rotateComponent("c2"), { code: "INVALID_REF" });
});

test("rotateComponent: a reversible part turns end-for-end, and nothing can block it", () => {
  const doc = docWithFull();
  doc.addComponent({
    kind: "discrete",
    ref: "rnet9",
    board: "bb1",
    anchor: "a10",
  });
  // Wire something into the hole the common bus is about to leave, and into
  // the one it is about to arrive at: the flip occupies the SAME nine holes,
  // so neither is disturbed and the turn cannot be refused. (A DIP's half lap
  // has the same property, which is why neither is checked against occupancy.)
  const turned = doc.rotateComponent("c1");
  assert.equal(turned.params.rot, 180);
  assert.equal(turned.anchor, "a10", "the anchor does not move");
  assert.equal(doc.isHoleFree("bb1.a10"), false);
  assert.equal(doc.isHoleFree("bb1.a18"), false);

  // A toggle, not a cycle — pressing R again puts it back, and the flag is
  // dropped rather than stored as 0.
  const back = doc.rotateComponent("c1");
  assert.equal(back.params.rot, undefined);
  assert.deepEqual(back.params, { ohms: 10000 });
});

test("rotateComponent: a swung lead reaches a NEIGHBOURING strip's rail", () => {
  const doc = docWithFull();
  doc.addBoard("rail-full", 0, -4); // bb2 — a rail strip above the pin-board
  // Horizontal at j5 ── j8 (row j is world y 1, right under the rail strip),
  // with g5 — where the CW swing would land — already taken.
  doc.addComponent({
    kind: "discrete",
    ref: "sw-push",
    board: "bb1",
    anchor: "g5", // g5 and g7
  });
  doc.addComponent({
    kind: "discrete",
    ref: "resistor",
    board: "bb1",
    anchor: "j5",
  });
  // So the CCW swing wins, and it takes the lead clean OFF this strip: (0, −3)
  // from row j reaches the rail strip's `-` hole 3 — and is stored as the
  // vector to that hole's CENTRE, 3.26 up (the rail's rows are measured, not
  // on the pin-board's lattice), so the lead is drawn in the hole it is in.
  const rotated = doc.rotateComponent("c2");
  assert.deepEqual(rotated.params.end, { dx: 0, dy: -3.26 });
  assert.equal(rotated.board, "bb1"); // still seated on the pin-board
  assert.equal(doc.isHoleFree("bb1.j5"), false);
  assert.equal(doc.isHoleFree("bb2.-3"), false);
  assert.equal(doc.isHoleFree("bb1.j8"), true); // the old pin-2 hole freed
});

test("rotateComponent: an oscillator can spins in place around its own centre — 180° per call for the non-square full-can, 90° for the square half-can", () => {
  const doc = docWithFull();
  // Full-can (6×3) at e10, rot 0 — see occupancy.test.js for the full corner
  // layout (e10/e16/f16/f10). One call jumps straight to the diagonally
  // opposite corner (where pin 3 sat) instead of stopping at 90°.
  doc.addComponent({
    kind: "discrete",
    ref: "osc-full",
    board: "bb1",
    anchor: "e10",
  });
  let rotated = doc.rotateComponent("c1");
  assert.equal(rotated.params.rot, 180);
  assert.equal(rotated.anchor, "f16");
  rotated = doc.rotateComponent("c1");
  assert.equal(rotated.params.rot, 0); // and back — never stops at 90/270
  assert.equal(rotated.anchor, "e10");

  // Half-can (3×3, square) at g10, rot 0 — a plain quarter-turn each call.
  doc.addComponent({
    kind: "discrete",
    ref: "osc-half",
    board: "bb1",
    anchor: "g10",
  });
  rotated = doc.rotateComponent("c2");
  assert.equal(rotated.params.rot, 90);
  assert.equal(rotated.anchor, "j10");
  rotated = doc.rotateComponent("c2");
  assert.equal(rotated.params.rot, 180);
});

test("removeComponent: removes; ids never reused across reload", () => {
  const doc = docWithFull();
  doc.addComponent({ kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" });
  doc.removeComponent("c1");
  assert.deepEqual(doc.components, []);
  assert.throws(() => doc.removeComponent("c1"), { code: "NOT_FOUND" });
  const reloaded = new DeskDoc(doc.toJSON());
  assert.equal(
    reloaded.addComponent({
      kind: "chip",
      ref: "74LS00",
      board: "bb1",
      anchor: "e5",
    }).id,
    "c2",
  );
});

test("removeBoard cascades its seated components", () => {
  const doc = docWithFull();
  doc.addBoard("pins-tiny", 0, 30);
  doc.addComponent({ kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" });
  doc.addComponent({ kind: "chip", ref: "74LS04", board: "bb2", anchor: "e2" });
  assert.equal(doc.componentsOnBoard("bb1").length, 1);
  doc.removeBoard("bb1");
  assert.deepEqual(
    doc.components.map((c) => c.id),
    ["c2"],
  );
});

test("removeBoard leaves a part REACHING into it alone — the lead just floats", () => {
  const doc = docWithFull();
  doc.addBoard("rail-full", 0, -4); // bb2 — a rail strip above the pin-board
  // A rotated LED seated on the pin-board with its cathode lead bent 3 up onto
  // the rail strip: world (10, 1) → (10, −2), which is bb2.−7.
  const led = doc.addComponent({
    kind: "discrete",
    ref: "led",
    board: "bb1",
    anchor: "j10",
    params: { color: "green", rot: 90, end: { dx: 0, dy: -3 } },
  });
  assert.equal(doc.isHoleFree("bb2.-7"), false);

  doc.removeBoard("bb2");

  // Removal keys on where a part is SEATED, never on where a lead lands: the
  // LED is untouched — same id, board, anchor and bend, so it keeps its exact
  // position and span. Only the connection is gone.
  assert.deepEqual(
    doc.components.map((c) => c.id),
    [led.id],
  );
  const after = doc.getComponent(led.id);
  assert.equal(after.board, "bb1");
  assert.equal(after.anchor, "j10");
  assert.deepEqual(after.params.end, { dx: 0, dy: -3 });
  assert.equal(after.params.color, "green");
  // The seated pin still occupies its hole; the floating lead occupies nothing.
  assert.equal(doc.isHoleFree("bb1.j10"), false);
  // …and floating is a leftover, not something you can place INTO: the same
  // bend is rejected now that there is nothing under it.
  assert.throws(
    () =>
      doc.addComponent({
        kind: "discrete",
        ref: "led",
        board: "bb1",
        anchor: "j20",
        params: { rot: 90, end: { dx: 0, dy: -3 } },
      }),
    { code: "ILLEGAL_PLACEMENT" },
  );
});

test("canPlacePart mirrors occupancy through the document", () => {
  const doc = docWithFull();
  doc.addComponent({ kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" });
  assert.equal(doc.canPlacePart("74LS04", "bb1", "e8"), false);
  assert.equal(doc.canPlacePart("74LS04", "bb1", "e12"), true);
  assert.equal(
    doc.canPlacePart("74LS00", "bb1", "e6", { ignoreId: "c1" }),
    true,
  );
});

// ── Wires (Feature 50) ───────────────────────────────────────────────────────

test("addWire: connects two free holes with a fresh w<n> id", () => {
  const doc = docWithFull();
  doc.addBoard("rail-full", 0, -4); // bb2 — a rail strip above the pin-board
  // A jumper from the pin-board up to a rail strip: wires cross strips freely.
  const wire = doc.addWire({ from: "bb1.a1", to: "bb2.+3", color: "blue" });
  assert.deepEqual(wire, {
    id: "w1",
    from: "bb1.a1",
    to: "bb2.+3",
    color: "blue",
  });
  assert.equal(doc.addWire({ from: "bb1.a2", to: "bb1.a6" }).id, "w2");
  assert.equal(doc.wires.length, 2);
  // Both endpoints are now occupied.
  assert.equal(doc.isHoleFree("bb1.a1"), false);
  assert.equal(doc.isHoleFree("bb2.+3"), false);
});

test("addWire: rejects occupied/self/unreal endpoints and junk colors", () => {
  const doc = docWithFull();
  doc.addComponent({ kind: "chip", ref: "74LS00", board: "bb1", anchor: "e5" });
  doc.addWire({ from: "bb1.a1", to: "bb1.a5" });
  // A chip pin's hole…
  assert.throws(() => doc.addWire({ from: "bb1.e5", to: "bb1.b1" }), {
    code: "ILLEGAL_PLACEMENT",
  });
  // …an existing wire end…
  assert.throws(() => doc.addWire({ from: "bb1.a1", to: "bb1.b1" }), {
    code: "ILLEGAL_PLACEMENT",
  });
  // …the same hole twice…
  assert.throws(() => doc.addWire({ from: "bb1.b1", to: "bb1.b1" }), {
    code: "ILLEGAL_PLACEMENT",
  });
  // …a hole that doesn't exist / a board that doesn't exist…
  assert.throws(() => doc.addWire({ from: "bb1.a99", to: "bb1.b1" }), {
    code: "ILLEGAL_PLACEMENT",
  });
  assert.throws(() => doc.addWire({ from: "bb9.a1", to: "bb1.b1" }), {
    code: "ILLEGAL_PLACEMENT",
  });
  // …and a color outside the palette.
  assert.throws(
    () => doc.addWire({ from: "bb1.b1", to: "bb1.b5", color: "cyan" }),
    { code: "INVALID_ARG" },
  );
});

test("self-wires within one internal node are allowed (a1 → b1)", () => {
  const doc = docWithFull();
  const wire = doc.addWire({ from: "bb1.a1", to: "bb1.b1" });
  assert.equal(wire.id, "w1"); // same node c1L — harmless, real boards do it
});

test("recolorWire / removeWire; ids never reused across reload", () => {
  const doc = docWithFull();
  doc.addWire({ from: "bb1.a1", to: "bb1.a5" });
  assert.equal(doc.recolorWire("w1", "purple").color, "purple");
  assert.throws(() => doc.recolorWire("w1", "cyan"), { code: "INVALID_ARG" });
  assert.throws(() => doc.recolorWire("w9", "red"), { code: "NOT_FOUND" });

  doc.removeWire("w1");
  assert.deepEqual(doc.wires, []);
  assert.equal(doc.isHoleFree("bb1.a1"), true); // hole freed
  assert.throws(() => doc.removeWire("w1"), { code: "NOT_FOUND" });

  const reloaded = new DeskDoc(doc.toJSON());
  assert.equal(reloaded.addWire({ from: "bb1.a1", to: "bb1.a5" }).id, "w2");
});

// ── Wire layout: direct (the sagging curve) vs routed (bend it yourself) ────

test("a wire is DIRECT by default, and says so by carrying nothing at all", () => {
  const doc = docWithFull();
  const wire = doc.addWire({ from: "bb1.a1", to: "bb1.a5" });
  assert.equal("layout" in wire, false, "omit-when-default");
  assert.equal("points" in wire, false);
  assert.throws(
    () => doc.addWire({ from: "bb1.b1", to: "bb1.b5", layout: "orthogonal" }),
    { code: "INVALID_ARG" },
  );
});

test("setWireLayout: routed keeps its bends, direct throws them away", () => {
  const doc = docWithFull();
  doc.addWire({ from: "bb1.a1", to: "bb1.a5" }); // w1
  assert.equal(doc.setWireLayout("w1", "routed").layout, "routed");
  doc.addWirePoint("w1", 0, { x: 3, y: 20 });
  assert.deepEqual(doc.getWire("w1").points, [{ x: 3, y: 20 }]);

  // Back to direct: a curve between two holes has nowhere to keep a bend, so
  // the waypoints go rather than lying in wait for the next switch.
  const back = doc.setWireLayout("w1", "direct");
  assert.equal("layout" in back, false);
  assert.equal("points" in back, false);
  assert.equal("points" in doc.setWireLayout("w1", "routed"), false);

  assert.throws(() => doc.setWireLayout("w1", "curvy"), {
    code: "INVALID_ARG",
  });
  assert.throws(() => doc.setWireLayout("w9", "routed"), { code: "NOT_FOUND" });
});

test("waypoints: insert at a segment, move one, merge one away", () => {
  const doc = docWithFull();
  doc.addWire({ from: "bb1.a1", to: "bb1.a5" });
  doc.setWireLayout("w1", "routed");

  doc.addWirePoint("w1", 0, { x: 2, y: 20 });
  doc.addWirePoint("w1", 1, { x: 4, y: 20 }); // after the first
  doc.addWirePoint("w1", 0, { x: 1.5, y: 18 }); // before both
  assert.deepEqual(
    doc.getWire("w1").points,
    [
      { x: 1.5, y: 18 },
      { x: 2, y: 20 },
      { x: 4, y: 20 },
    ],
    "the index is the position in the run, not the order they were added",
  );

  doc.moveWirePoint("w1", 1, { x: 2.125, y: 21.5 });
  assert.deepEqual(
    doc.getWire("w1").points[1],
    { x: 2.13, y: 21.5 },
    "a waypoint is a free point, kept to two decimals",
  );

  doc.removeWirePoint("w1", 1);
  assert.equal(doc.getWire("w1").points.length, 2);
  doc.removeWirePoint("w1", 0);
  doc.removeWirePoint("w1", 0);
  assert.equal("points" in doc.getWire("w1"), false, "omitted when empty");
});

test("waypoints: a direct wire has none, and a routed one is capped at 20", () => {
  const doc = docWithFull();
  doc.addWire({ from: "bb1.a1", to: "bb1.a5" });
  assert.throws(() => doc.addWirePoint("w1", 0, { x: 1, y: 1 }), {
    code: "INVALID_ARG",
  });

  doc.setWireLayout("w1", "routed");
  assert.throws(() => doc.addWirePoint("w1", 1, { x: 1, y: 1 }), {
    code: "INVALID_ARG",
  }); // past the end of an empty run
  assert.throws(() => doc.addWirePoint("w1", 0, { x: 1, y: NaN }), {
    code: "INVALID_ARG",
  });

  for (let i = 0; i < MAX_WIRE_POINTS; i += 1) {
    doc.addWirePoint("w1", i, { x: i, y: 20 });
  }
  assert.throws(() => doc.addWirePoint("w1", 0, { x: 0, y: 0 }), {
    code: "ILLEGAL_PLACEMENT",
  });
  assert.equal(doc.getWire("w1").points.length, MAX_WIRE_POINTS);
});

test("a routed wire round-trips, and junk waypoints are dropped not refused", () => {
  const doc = docWithFull();
  doc.addWire({ from: "bb1.a1", to: "bb1.a5" });
  doc.setWireLayout("w1", "routed");
  doc.addWirePoint("w1", 0, { x: 3, y: 20 });

  const reloaded = new DeskDoc(doc.toJSON());
  assert.equal(reloaded.getWire("w1").layout, "routed");
  assert.deepEqual(reloaded.getWire("w1").points, [{ x: 3, y: 20 }]);

  // A hand-edited document loses the bad bend, never its wire — and a wire
  // that never said "routed" keeps no points at all.
  const raw = doc.toJSON();
  raw.wires[0].points = [{ x: 1, y: 2 }, { x: "3", y: 4 }, null, { y: 5 }];
  assert.deepEqual(new DeskDoc(raw).getWire("w1").points, [{ x: 1, y: 2 }]);
  raw.wires[0].layout = "direct";
  assert.equal("points" in new DeskDoc(raw).getWire("w1"), false);
});

test("a wire's waypoints are copies — a caller cannot reach into the document", () => {
  const doc = docWithFull();
  doc.addWire({ from: "bb1.a1", to: "bb1.a5" });
  doc.setWireLayout("w1", "routed");
  doc.addWirePoint("w1", 0, { x: 3, y: 20 });

  doc.getWire("w1").points[0].x = 999;
  doc.wires[0].points[0].y = 999;
  assert.deepEqual(doc.getWire("w1").points, [{ x: 3, y: 20 }]);
});

test("translateAll carries waypoints — they are the one part that isn't an address", () => {
  const doc = docWithFull();
  doc.addWire({ from: "bb1.a1", to: "bb1.a5" });
  doc.setWireLayout("w1", "routed");
  doc.addWirePoint("w1", 0, { x: 3, y: 20 });

  doc.translateAll(-10, 5);
  assert.deepEqual(doc.getWire("w1").points, [{ x: -7, y: 25 }]);
});

test("setWireMeta: sets, clears, and round-trips Name/Description", () => {
  const doc = docWithFull();
  doc.addWire({ from: "bb1.a1", to: "bb1.a5" }); // w1
  assert.equal("name" in doc.getWire("w1"), false, "omitted until set");

  const set = doc.setWireMeta("w1", {
    name: "reset line",
    description: "pulls SR low on power-up",
  });
  assert.equal(set.name, "reset line");
  assert.equal(set.description, "pulls SR low on power-up");
  // Color (its own setter, recolorWire) is untouched by meta.
  assert.equal(doc.getWire("w1").color, "red");

  // It survives serialization AND a reload through normalizeDocument.
  const reloaded = normalizeDocument(doc.toJSON());
  assert.equal(reloaded.wires[0].name, "reset line");
  assert.equal(reloaded.wires[0].description, "pulls SR low on power-up");

  // An empty string clears the field back to omitted.
  doc.setWireMeta("w1", { name: "", description: "" });
  assert.equal("name" in doc.getWire("w1"), false);
  assert.equal("description" in doc.getWire("w1"), false);
  assert.ok(!("name" in normalizeDocument(doc.toJSON()).wires[0]));

  assert.throws(() => doc.setWireMeta("nope", { name: "x" }), {
    code: "NOT_FOUND",
  });
});

test("setWireEndpoint: re-addresses one end; frees the old hole", () => {
  const doc = docWithFull();
  doc.addWire({ from: "bb1.a1", to: "bb1.a10", color: "blue" }); // w1

  // Move the `from` end to a free hole; the wire keeps its id/color/other end.
  const moved = doc.setWireEndpoint("w1", "from", "bb1.a2");
  assert.deepEqual(moved, {
    id: "w1",
    from: "bb1.a2",
    to: "bb1.a10",
    color: "blue",
  });
  assert.equal(doc.isHoleFree("bb1.a1"), true); // old hole released
  assert.equal(doc.isHoleFree("bb1.a2"), false); // new hole occupied

  // Rejections: bad end, unknown wire, onto the other end, onto an occupied
  // hole (a second wire), and an unreal hole.
  assert.throws(() => doc.setWireEndpoint("w1", "middle", "bb1.a3"), {
    code: "INVALID_ARG",
  });
  assert.throws(() => doc.setWireEndpoint("w9", "from", "bb1.a3"), {
    code: "NOT_FOUND",
  });
  assert.throws(() => doc.setWireEndpoint("w1", "from", "bb1.a10"), {
    code: "ILLEGAL_PLACEMENT",
  });
  doc.addWire({ from: "bb1.b1", to: "bb1.b5" }); // w2 occupies bb1.b1
  assert.throws(() => doc.setWireEndpoint("w1", "from", "bb1.b1"), {
    code: "ILLEGAL_PLACEMENT",
  });
  assert.throws(() => doc.setWireEndpoint("w1", "to", "bb1.a99"), {
    code: "ILLEGAL_PLACEMENT",
  });
});

test("moveWire: re-addresses BOTH ends at once; frees both old holes", () => {
  const doc = docWithFull();
  doc.addWire({ from: "bb1.a1", to: "bb1.a10", color: "blue" }); // w1

  // Translate the whole wire; it keeps its id/color, both ends re-addressed.
  const moved = doc.moveWire("w1", "bb1.a2", "bb1.a11");
  assert.deepEqual(moved, {
    id: "w1",
    from: "bb1.a2",
    to: "bb1.a11",
    color: "blue",
  });
  assert.equal(doc.isHoleFree("bb1.a1"), true); // both old holes released
  assert.equal(doc.isHoleFree("bb1.a10"), true);
  assert.equal(doc.isHoleFree("bb1.a2"), false); // both new holes occupied
  assert.equal(doc.isHoleFree("bb1.a11"), false);

  // Rejections: unknown wire, coincident ends, onto another wire's hole, unreal.
  assert.throws(() => doc.moveWire("w9", "bb1.a3", "bb1.a4"), {
    code: "NOT_FOUND",
  });
  assert.throws(() => doc.moveWire("w1", "bb1.a3", "bb1.a3"), {
    code: "ILLEGAL_PLACEMENT",
  });
  doc.addWire({ from: "bb1.b1", to: "bb1.b5" }); // w2 occupies bb1.b1
  assert.throws(() => doc.moveWire("w1", "bb1.b1", "bb1.a3"), {
    code: "ILLEGAL_PLACEMENT",
  });
  assert.throws(() => doc.moveWire("w1", "bb1.a3", "bb1.a99"), {
    code: "ILLEGAL_PLACEMENT",
  });
});

test("removeBoard cascades wires touching it (either endpoint)", () => {
  const doc = docWithFull();
  doc.addBoard("pins-tiny", 0, 30); // bb2
  doc.addWire({ from: "bb1.a1", to: "bb2.a1" }); // cross-board
  doc.addWire({ from: "bb2.a3", to: "bb2.a7" }); // wholly on bb2
  doc.addWire({ from: "bb1.a5", to: "bb1.a9" }); // wholly on bb1
  assert.equal(doc.wiresTouching("bb2").length, 2);
  doc.removeBoard("bb2");
  assert.deepEqual(
    doc.wires.map((w) => w.id),
    ["w3"],
  );
});

test("normalizeDocument: junk wires dropped, junk colors coerced", () => {
  const doc = normalizeDocument({
    boards: [{ id: "bb1", type: "pins-tiny", x: 0, y: 0 }],
    wires: [
      { id: "w2", from: "bb1.a1", to: "bb1.a5", color: "cyan" }, // color coerced
      { id: "w2", from: "bb1.b1", to: "bb1.b5", color: "red" }, // dup id
      { id: "x1", from: "bb1.c1", to: "bb1.c5", color: "red" }, // bad id
      { id: "w3", from: "bb1.a1", to: "bb1.a1", color: "red" }, // self hole
      { id: "w4", from: "bb9.a1", to: "bb1.d5", color: "red" }, // dangling board
      { id: "w5", from: "bb1.+1", to: "bb1.d5", color: "red" }, // no rails on pins
    ],
  });
  assert.deepEqual(doc.wires, [
    { id: "w2", from: "bb1.a1", to: "bb1.a5", color: "red" },
  ]);
  assert.equal(doc.nextWireId, 3);
});

// ── Discrete parts & PSU bricks (Feature 60) ─────────────────────────────────

test("addComponent: discretes seat in ANY grid row with coerced params", () => {
  const doc = docWithFull();
  const sw = doc.addComponent({
    kind: "discrete",
    ref: "sw-slide",
    board: "bb1",
    anchor: "b10",
  });
  assert.deepEqual(sw.params, { pos: "1" }); // default via the def contract
  const led = doc.addComponent({
    kind: "discrete",
    ref: "led",
    board: "bb1",
    anchor: "j20",
    params: { color: "blue", flip: true },
  });
  assert.deepEqual(led.params, {
    color: "blue",
    flip: true,
    rot: 0,
    end: null,
  });
  // Kind/def mismatches are rejected.
  assert.throws(
    () =>
      doc.addComponent({
        kind: "chip",
        ref: "led",
        board: "bb1",
        anchor: "e30",
      }),
    { code: "INVALID_REF" },
  );
  assert.throws(
    () =>
      doc.addComponent({
        kind: "discrete",
        ref: "74LS00",
        board: "bb1",
        anchor: "e30",
      }),
    { code: "INVALID_REF" },
  );
});

test("discrete occupancy: pins occupy; overlaps rejected; rails illegal", () => {
  const doc = docWithFull();
  doc.addBoard("rail-full", 0, -4); // bb2 — a rail strip above the pin-board
  doc.addComponent({
    kind: "discrete",
    ref: "sw-slide",
    board: "bb1",
    anchor: "b10", // pins b10 b11 b12
  });
  assert.equal(doc.isHoleFree("bb1.b11"), false);
  assert.throws(
    () =>
      doc.addComponent({
        kind: "discrete",
        ref: "led",
        board: "bb1",
        anchor: "b12",
      }),
    { code: "ILLEGAL_PLACEMENT" },
  );
  // sw-push spans anchor/+2 — b13 is free even though b12 is taken? b13+b15.
  const push = doc.addComponent({
    kind: "discrete",
    ref: "sw-push",
    board: "bb1",
    anchor: "b13",
  });
  assert.equal(push.id.startsWith("c"), true);
  // Rail anchors never fit a discrete footprint.
  assert.throws(
    () =>
      doc.addComponent({
        kind: "discrete",
        ref: "led",
        board: "bb1",
        anchor: "t+3",
      }),
    { code: "ILLEGAL_PLACEMENT" },
  );
});

test("setComponentParams: switch toggles persist through the def contract", () => {
  const doc = docWithFull();
  doc.addComponent({
    kind: "discrete",
    ref: "sw-slide",
    board: "bb1",
    anchor: "b10",
  });
  assert.deepEqual(doc.setComponentParams("c1", { pos: "2" }).params, {
    pos: "2",
  });
  assert.deepEqual(doc.setComponentParams("c1", { pos: "junk" }).params, {
    pos: "1", // coerced by the def
  });
  assert.throws(() => doc.setComponentParams("c9", {}), { code: "NOT_FOUND" });
});

test("addPsu: psu<n> ids, snapping, board/psu overlap rejection", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-tiny", 0, 0);
  const psu = doc.addPsu(30.4, 0.6, { volts: 12 });
  assert.deepEqual(psu, {
    id: "psu1",
    kind: "psu",
    ref: "psu",
    x: 30,
    y: 1,
    params: { volts: 12 },
  });
  // Covering the board is rejected; covering another PSU too.
  assert.throws(() => doc.addPsu(5, 5), { code: "OVERLAP" });
  assert.throws(() => doc.addPsu(31, 2), { code: "OVERLAP" });
  // And a board can't land on a PSU either.
  assert.equal(doc.canPlace("pins-tiny", 30, 1), false);
  // Ids advance independently of c<n>.
  doc.addComponent({
    kind: "discrete",
    ref: "led",
    board: "bb1",
    anchor: "a1",
  });
  assert.equal(doc.addPsu(30, 20).id, "psu2");
});

test("movePsu + volts via setComponentParams", () => {
  const doc = new DeskDoc(null);
  doc.addPsu(0, 0);
  // Whole pitches across; down, the 0.01 grid a recentred desk leaves a
  // brick on (the drag moves it by whole pitches — DeskController).
  assert.deepEqual(doc.movePsu("psu1", 10.2, 3.514), {
    id: "psu1",
    kind: "psu",
    ref: "psu",
    x: 10,
    y: 3.51,
    params: { volts: 5 },
  });
  assert.equal(doc.setComponentParams("psu1", { volts: 3 }).params.volts, 3);
  assert.equal(doc.setComponentParams("psu1", { volts: 7 }).params.volts, 5);
  assert.throws(() => doc.movePsu("psu9", 0, 0), { code: "NOT_FOUND" });
  const led = doc.addBoard("pins-tiny", 40, 0);
  assert.ok(led);
  assert.throws(() => doc.moveComponent("psu1", "bb1", "a1"), {
    code: "INVALID_KIND",
  });
});

test("PSU terminals wire like holes and removal cascades those wires", () => {
  const doc = docWithFull();
  doc.addBoard("rail-full", 0, -4); // bb2 — the rails live on their own strip
  doc.addPsu(80, 0);
  assert.equal(doc.isHoleFree("psu1.+"), true);
  assert.equal(doc.isHoleFree("psu1.x"), false); // no such terminal
  const wire = doc.addWire({ from: "psu1.+", to: "bb2.+3", color: "red" });
  assert.ok(wire);
  assert.equal(doc.isHoleFree("psu1.+"), false); // one lead per terminal
  assert.throws(() => doc.addWire({ from: "psu1.+", to: "bb2.+4" }), {
    code: "ILLEGAL_PLACEMENT",
  });
  doc.addWire({ from: "psu1.-", to: "bb2.-3" });
  assert.equal(doc.wiresTouching("psu1").length, 2);
  doc.removeComponent("psu1");
  assert.deepEqual(doc.wires, []);
  assert.equal(doc.getComponent("psu1"), null);
});

test("normalizeDocument: discretes + PSUs survive; junk dropped/coerced", () => {
  const doc = normalizeDocument({
    boards: [{ id: "bb1", type: "pins-tiny", x: 0, y: 0 }],
    components: [
      {
        id: "c1",
        kind: "discrete",
        ref: "sw-slide",
        board: "bb1",
        anchor: "b3",
        params: { pos: "2" },
      },
      {
        id: "c2",
        kind: "discrete",
        ref: "nonesuch",
        board: "bb1",
        anchor: "b8",
      }, // bad ref
      {
        id: "psu2",
        kind: "psu",
        ref: "psu",
        x: 40.4,
        y: 1,
        params: { volts: 7 },
      },
      { id: "c3", kind: "psu", ref: "psu", x: 60, y: 0 }, // psu needs psu<n> id
    ],
    wires: [{ id: "w1", from: "psu2.+", to: "bb1.a1", color: "green" }],
  });
  assert.deepEqual(doc.components, [
    {
      id: "c1",
      kind: "discrete",
      ref: "sw-slide",
      board: "bb1",
      anchor: "b3",
      params: { pos: "2" },
    },
    { id: "psu2", kind: "psu", ref: "psu", x: 40, y: 1, params: { volts: 5 } },
  ]);
  // A wire onto a surviving PSU terminal is kept.
  assert.equal(doc.wires.length, 1);
  assert.equal(doc.nextPsuId, 3);
  assert.equal(doc.nextComponentId, 2);
});

// ── Snapshot / restore (Feature 200 undo/redo) ─────────────────────────────

test("snapshot is a deep copy that later mutations never touch", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  const snap = doc.snapshot();
  doc.addBoard("pins-tiny", 0, 30);
  // The snapshot froze the one-board state.
  assert.equal(snap.boards.length, 1);
  assert.equal(doc.boards.length, 2);
});

test("restore swaps the whole document for a snapshot, byte-exact", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  const before = doc.snapshot();
  doc.addBoard("pins-tiny", 0, 30);
  doc.addComponent({
    kind: "chip",
    ref: "74LS00",
    board: "bb1",
    anchor: "e5",
  });
  doc.restore(before);
  assert.deepEqual(doc.toJSON(), before);
  assert.equal(doc.components.length, 0);
  assert.equal(doc.boards.length, 1);
});

test("a snapshot→restore round-trip is idempotent", () => {
  const doc = new DeskDoc(null);
  doc.addKit("full", 0, 0);
  const a = doc.snapshot();
  doc.restore(a);
  const b = doc.snapshot();
  assert.deepEqual(a, b);
});

test("restore takes its own copy — the source snapshot stays reusable", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  const snap = doc.snapshot();
  doc.restore(snap);
  doc.addBoard("pins-tiny", 0, 30); // mutating the live doc…
  // …must not have reached back into the snapshot we restored from.
  assert.equal(snap.boards.length, 1);
});

// ── Net names (Feature 120) ──────────────────────────────────────────────────

test("nameNet: upsert by address; clearNetName removes it", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  assert.deepEqual(doc.nameNet("bb1.a5", "VCC"), {
    address: "bb1.a5",
    name: "VCC",
  });
  assert.equal(doc.netNameAt("bb1.a5"), "VCC");
  // Naming the same address again replaces (upserts), never duplicates.
  doc.nameNet("bb1.a5", "GND");
  assert.equal(doc.netNames.length, 1);
  assert.equal(doc.netNameAt("bb1.a5"), "GND");
  assert.equal(doc.clearNetName("bb1.a5"), true);
  assert.equal(doc.netNameAt("bb1.a5"), null);
  assert.equal(doc.clearNetName("bb1.a5"), false); // idempotent
});

test("nameNet: trims the name and rejects junk", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  assert.equal(doc.nameNet("bb1.a5", "  CLK  ").name, "CLK");
  assert.throws(() => doc.nameNet("bb1.a5", "   "), { code: "INVALID_ARG" });
  assert.throws(() => doc.nameNet("bb1.a5", ""), { code: "INVALID_ARG" });
  assert.throws(() => doc.nameNet("no-dot", "X"), { code: "INVALID_ARG" });
});

test("normalizeDocument: drops a binding whose address does not parse", () => {
  const board = new DeskDoc(null);
  board.addBoard("pins-full", 0, 0);
  const doc = normalizeDocument({
    ...board.toJSON(),
    netNames: [
      { address: "bb1.a5", name: "VCC" },
      { address: "no-dot", name: "BAD" }, // unparseable → dropped
      { address: "bb1.a5", name: "DUP" }, // duplicate address → dropped
      { address: "bb1.b7", name: "   " }, // empty name → dropped
    ],
  });
  assert.deepEqual(doc.netNames, [{ address: "bb1.a5", name: "VCC" }]);
});

test("normalizeDocument: drops a binding on a point that does not exist (issue #15)", () => {
  const src = new DeskDoc(null);
  src.addBoard("pins-full", 0, 0);
  src.addPsu(80, 0);
  const doc = normalizeDocument({
    ...src.toJSON(),
    netNames: [
      { address: "bb1.a5", name: "LIVE" },
      { address: "bb9.a5", name: "GONE" }, // no such board → dropped
      { address: "bb1.z99", name: "NOHOLE" }, // not a hole of bb1 → dropped
      { address: "psu1.+", name: "VCC" }, // a live brick terminal → kept
      { address: "psu7.+", name: "OLD" }, // no such brick → dropped
    ],
  });
  assert.deepEqual(doc.netNames, [
    { address: "bb1.a5", name: "LIVE" },
    { address: "psu1.+", name: "VCC" },
  ]);
});

test("removeBoard takes the names bound to its holes, and only those (issue #15)", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0); // bb1
  doc.addBoard("pins-full", 0, 30); // bb2
  doc.nameNet("bb1.a5", "test");
  doc.nameNet("bb2.a5", "KEEP");
  const before = doc.toJSON();
  doc.removeBoard("bb1");
  assert.deepEqual(doc.netNames, [{ address: "bb2.a5", name: "KEEP" }]);
  // Undo restores a whole snapshot, and the name comes back with its board.
  const restored = new DeskDoc(before);
  assert.equal(restored.netNameAt("bb1.a5"), "test");
});

test("removing a brick takes the names bound to its terminals (issue #15)", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  doc.addPsu(80, 0); // psu1
  doc.nameNet("psu1.+", "VCC");
  doc.nameNet("bb1.a5", "KEEP");
  doc.removeComponent("psu1");
  assert.deepEqual(doc.netNames, [{ address: "bb1.a5", name: "KEEP" }]);
});

// ── Annotations: labels & notes (Feature 120) ────────────────────────────────

test("addAnnotation: fresh an<n> ids, then round-trips through toJSON", () => {
  const doc = new DeskDoc(null);
  const a = doc.addAnnotation("label", 3, 4, "clock divider");
  assert.match(a.id, /^an[1-9]\d*$/);
  assert.deepEqual(a, {
    id: "an1",
    kind: "label",
    x: 3,
    y: 4,
    text: "clock divider",
  });
  const b = doc.addAnnotation("note", 10, 12, "", {
    color: "#f00",
    anchor: "c1",
  });
  assert.equal(b.id, "an2");
  assert.equal(b.color, "#f00");
  assert.equal(b.anchor, "c1");
  // The document round-trips the annotations + the id counter verbatim.
  const round = normalizeDocument(doc.toJSON());
  assert.deepEqual(round.annotations, doc.toJSON().annotations);
  assert.equal(round.nextAnnotationId, 3);
});

test("updateAnnotation: patches x/y/text/color/anchor; clears with null", () => {
  const doc = new DeskDoc(null);
  const a = doc.addAnnotation("note", 0, 0, "hi", {
    color: "#0f0",
    anchor: "c1",
  });
  const u = doc.updateAnnotation(a.id, { x: 5, y: 6, text: "bye" });
  assert.deepEqual(
    { x: u.x, y: u.y, text: u.text },
    { x: 5, y: 6, text: "bye" },
  );
  const cleared = doc.updateAnnotation(a.id, { color: null, anchor: "" });
  assert.equal("color" in cleared, false);
  assert.equal("anchor" in cleared, false);
  assert.throws(() => doc.updateAnnotation("an99", { x: 1 }), {
    code: "NOT_FOUND",
  });
});

test("removeAnnotation: removes, then throws NOT_FOUND", () => {
  const doc = new DeskDoc(null);
  const a = doc.addAnnotation("label", 0, 0, "x");
  doc.removeAnnotation(a.id);
  assert.equal(doc.annotations.length, 0);
  assert.throws(() => doc.removeAnnotation(a.id), { code: "NOT_FOUND" });
});

test("addAnnotation: rejects a bad kind or non-finite position", () => {
  const doc = new DeskDoc(null);
  assert.throws(() => doc.addAnnotation("scribble", 0, 0), {
    code: "INVALID_KIND",
  });
  assert.throws(() => doc.addAnnotation("label", NaN, 0), {
    code: "INVALID_ARG",
  });
});

test("normalizeDocument: repairs annotations and advances the counter", () => {
  const doc = normalizeDocument({
    ...emptyDocument(),
    annotations: [
      { id: "an1", kind: "label", x: 1, y: 2, text: "ok" },
      { id: "an5", kind: "note", x: 3, y: 4 }, // missing text → ""
      { id: "bad", kind: "label", x: 0, y: 0 }, // bad id → dropped
      { id: "an2", kind: "scribble", x: 0, y: 0 }, // bad kind → dropped
      { id: "an3", kind: "label", x: NaN, y: 0 }, // bad coords → dropped
    ],
  });
  assert.equal(doc.annotations.length, 2);
  assert.equal(doc.annotations[1].text, ""); // defaulted
  assert.equal(doc.nextAnnotationId, 6); // past an5
});

test("removing an anchored part detaches the annotation, keeping its spot", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  const chip = doc.addComponent({
    kind: "chip",
    ref: "74LS00",
    board: "bb1",
    anchor: "e5",
  });
  const label = doc.addAnnotation("label", 2, 2, "U1", { anchor: chip.id });
  doc.removeComponent(chip.id);
  const still = doc.getAnnotation(label.id);
  assert.equal(still.anchor, undefined); // detached
  assert.deepEqual({ x: still.x, y: still.y }, { x: 2, y: 2 }); // stayed put
});

// ── Scope channels (Feature 210) ─────────────────────────────────────────────

test("addScopeChannel: fresh sc<n> ids, kind/ref, and dedupe check", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0); // bb1, so the net channel's point is real
  const a = doc.addScopeChannel("net", "bb1.f12", { color: "#0af" });
  const b = doc.addScopeChannel("bus", "bus1", { label: "ADDR" });
  assert.equal(a.id, "sc1");
  assert.equal(b.id, "sc2");
  assert.deepEqual(
    doc.scopeChannels.map((c) => c.id),
    ["sc1", "sc2"],
  );
  assert.equal(a.kind, "net");
  assert.equal(a.color, "#0af");
  assert.equal(b.label, "ADDR");
  assert.ok(doc.hasScopeChannel("net", "bb1.f12"));
  assert.ok(!doc.hasScopeChannel("net", "bb1.f13"));
  // Survives a JSON round-trip with the counter reconciled past the max id.
  const round = normalizeDocument(doc.toJSON());
  assert.equal(round.scopeChannels.length, 2);
  assert.equal(round.nextScopeChannelId, 3);
});

test("addScopeChannel: rejects a bad kind or empty ref", () => {
  const doc = new DeskDoc(null);
  assert.throws(() => doc.addScopeChannel("wat", "bb1.a1"), {
    code: "INVALID_KIND",
  });
  assert.throws(() => doc.addScopeChannel("net", ""), { code: "INVALID_ARG" });
});

test("updateScopeChannel: patches label/color, clears with null", () => {
  const doc = new DeskDoc(null);
  const a = doc.addScopeChannel("net", "bb1.f12", {
    label: "Q",
    color: "#f00",
  });
  const u = doc.updateScopeChannel(a.id, { label: "Q0" });
  assert.equal(u.label, "Q0");
  assert.equal(u.color, "#f00");
  const cleared = doc.updateScopeChannel(a.id, { color: null, label: "" });
  assert.equal(cleared.color, undefined);
  assert.equal(cleared.label, undefined);
  assert.throws(() => doc.updateScopeChannel("sc99", { label: "x" }), {
    code: "NOT_FOUND",
  });
});

test("removeScopeChannel + moveScopeChannel reorder", () => {
  const doc = new DeskDoc(null);
  const a = doc.addScopeChannel("net", "bb1.a1");
  const b = doc.addScopeChannel("net", "bb1.a2");
  const c = doc.addScopeChannel("net", "bb1.a3");
  doc.moveScopeChannel(c.id, 0); // move last to front
  assert.deepEqual(
    doc.scopeChannels.map((x) => x.id),
    [c.id, a.id, b.id],
  );
  doc.removeScopeChannel(a.id);
  assert.deepEqual(
    doc.scopeChannels.map((x) => x.id),
    [c.id, b.id],
  );
  assert.throws(() => doc.removeScopeChannel(a.id), { code: "NOT_FOUND" });
});

test("normalizeDocument: drops junk scope channels and advances the counter", () => {
  const board = new DeskDoc(null);
  board.addBoard("pins-full", 0, 0);
  const doc = normalizeDocument({
    ...board.toJSON(),
    scopeChannels: [
      { id: "sc2", kind: "net", ref: "bb1.f12", color: "#0af" },
      { id: "sc3", kind: "bus", ref: "bus1" },
      { id: "sc4", kind: "wat", ref: "bb1.a1" }, // bad kind → dropped
      { id: "sc5", kind: "net", ref: "" }, // empty ref → dropped
      { id: "junk", kind: "net", ref: "bb1.a1" }, // bad id → dropped
      { id: "sc2", kind: "net", ref: "dup" }, // duplicate id → dropped
    ],
  });
  assert.deepEqual(
    doc.scopeChannels.map((c) => c.id),
    ["sc2", "sc3"],
  );
  assert.equal(doc.nextScopeChannelId, 4); // past sc3
});

test("normalizeDocument: drops a net channel or ground lead on a point that does not exist", () => {
  const src = new DeskDoc(null);
  src.addBoard("pins-full", 0, 0);
  src.addPsu(80, 0);
  const doc = normalizeDocument({
    ...src.toJSON(),
    scopeChannels: [
      { id: "sc1", kind: "net", ref: "bb1.a5" }, // live hole → kept
      { id: "sc2", kind: "net", ref: "bb9.a5" }, // no such board → dropped
      { id: "sc3", kind: "net", ref: "psu1.+" }, // live terminal → kept
      { id: "sc4", kind: "bus", ref: "bus9" }, // a bus channel → kept
    ],
    scopeGround: "bb9.a1", // no such board → dropped
  });
  assert.deepEqual(
    doc.scopeChannels.map((c) => c.id),
    ["sc1", "sc3", "sc4"],
  );
  assert.equal(doc.scopeGround, undefined);
  assert.equal(doc.nextScopeChannelId, 5); // a dropped id is still never reused
  const kept = normalizeDocument({ ...src.toJSON(), scopeGround: "bb1.j3" });
  assert.equal(kept.scopeGround, "bb1.j3");
});

test("removeBoard takes the analyzer's net channels and ground lead on it", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0); // bb1
  doc.addBoard("pins-full", 0, 30); // bb2
  const gone = doc.addScopeChannel("net", "bb1.a5");
  const keep = doc.addScopeChannel("net", "bb2.a5");
  const bus = doc.addScopeChannel("bus", "bus1");
  doc.setScopeGround("bb1.j1");
  const before = doc.toJSON();
  doc.removeBoard("bb1");
  assert.deepEqual(
    doc.scopeChannels.map((c) => c.id),
    [keep.id, bus.id],
  );
  assert.equal(doc.scopeGround, null);
  // Undo restores the snapshot, channel and lead with it.
  const restored = new DeskDoc(before);
  assert.equal(restored.getScopeChannel(gone.id)?.ref, "bb1.a5");
  assert.equal(restored.scopeGround, "bb1.j1");
});

test("removing a brick takes the analyzer's channel and ground lead on its terminals", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  doc.addPsu(80, 0); // psu1
  doc.addScopeChannel("net", "psu1.+");
  const keep = doc.addScopeChannel("net", "bb1.a5");
  doc.setScopeGround("psu1.-");
  doc.removeComponent("psu1");
  assert.deepEqual(
    doc.scopeChannels.map((c) => c.id),
    [keep.id],
  );
  assert.equal(doc.scopeGround, null);
});

// ── translateAll: sliding the whole desk (the fit-to-screen recentre) ───────

/** A desk with one of everything that carries a position, far from the origin:
    a grouped Full 830 kit (rail bb1 · pins bb2 · rail bb3), a chip on it, a
    PSU brick, a wire between them, and both flavours of label. */
function docToSlide() {
  const doc = new DeskDoc(null);
  doc.addKit("full", 100, 200);
  doc.addComponent({ kind: "chip", ref: "74LS00", board: "bb2", anchor: "e5" });
  doc.addPsu(180, 200);
  doc.addWire({ from: "psu1.+", to: "bb1.+3" });
  doc.addAnnotation("label", 101, 199, "adder", { anchor: "c1" });
  doc.addAnnotation("note", 150, 260, "loose");
  return doc;
}

test("translateAll: boards, bricks, and labels all slide by one integer delta", () => {
  const doc = docToSlide();
  assert.deepEqual(doc.translateAll(-140, -210), { dx: -140, dy: -210 });
  assert.deepEqual(
    doc.boards.map((b) => [b.id, b.x, b.y]),
    [
      ["bb1", -40, -10],
      ["bb2", -40, q(RAIL_H - 10)],
      ["bb3", -40, q(RAIL_H + PINS_H - 10)],
    ],
  );
  assert.deepEqual(
    doc.annotations.map((a) => [a.x, a.y]),
    [
      [-39, -11], // anchored: its position is absolute, so it moves too
      [10, 50],
    ],
  );
  const psu = doc.getComponent("psu1");
  assert.deepEqual([psu.x, psu.y], [40, -10]);
});

test("translateAll: a seated part rides its board, addresses untouched", () => {
  const doc = docToSlide();
  const before = doc.getComponent("c1");
  doc.translateAll(-140, -210);
  // A chip is stored as board + anchor, so the record is byte-identical…
  assert.deepEqual(doc.getComponent("c1"), before);
  // …and so is every wire, which names holes rather than coordinates.
  assert.deepEqual(doc.wires, [
    { id: "w1", from: "psu1.+", to: "bb1.+3", color: "red" },
  ]);
});

test("translateAll: quantizes the delta per axis, and no-ops on zero", () => {
  const doc = docToSlide();
  // x rounds to the column lattice; y takes the 0.01 grid a board is stored on
  // — there is no vertical lattice to round to (board-types.js), and rounding
  // one in would leave a recentred desk up to half a pitch off the origin.
  assert.deepEqual(doc.translateAll(2.4, -3.6), { dx: 2, dy: -3.6 });
  assert.deepEqual(
    doc.boards.map((b) => [b.x, b.y]),
    [
      [102, 196.4],
      [102, q(RAIL_H + 196.4)],
      [102, q(RAIL_H + PINS_H + 196.4)],
    ],
  );
  // A sub-pitch nudge still moves nothing on x, and nothing at all under the
  // grid's own quantum.
  const untouched = doc.snapshot();
  assert.deepEqual(doc.translateAll(0.4, 0.004), { dx: 0, dy: 0 });
  assert.deepEqual(doc.snapshot(), untouched);
  assert.throws(() => doc.translateAll(NaN, 0), { code: "INVALID_ARG" });
});

test("translateAll: a fractional slide survives a reload — bricks keep their place", () => {
  const doc = docToSlide();
  const psuBefore = doc.getComponent("psu1");
  const railBefore = doc.getBoard("bb1");
  doc.translateAll(-100, -196.49);
  const psu = doc.getComponent("psu1");
  // Moved by exactly the boards' delta, and stored on the same 0.01 grid…
  assert.equal(q(psu.y - doc.getBoard("bb1").y), q(psuBefore.y - railBefore.y)); // prettier-ignore
  assert.equal(psu.y, q(psu.y));
  // …and a save and reopen puts it back exactly there. The loader used to
  // round a brick's y to a whole pitch, so a PSU crept up to half a pitch off
  // the boards it was placed beside every time a recentred project reopened.
  const reloaded = new DeskDoc(null);
  reloaded.load(doc.toJSON());
  assert.deepEqual(reloaded.getComponent("psu1"), psu);
  assert.deepEqual(reloaded.annotations, doc.annotations);
});

test("translateAll: rigid — the group and every mating survive the slide", () => {
  const doc = docToSlide();
  const groups = doc.boards.map((b) => b.group);
  doc.translateAll(-1000, -1000);
  assert.deepEqual(
    doc.boards.map((b) => b.group),
    groups,
  );
  // Still flush: the pin-board's rails are exactly where they were.
  assert.deepEqual(
    doc.matingStrips("bb2").map((b) => b.id),
    ["bb1", "bb3"],
  );
});

// ── External signals (Feature 370) ──────────────────────────────────────────
// THE RULE, tested from both ends: a flag with nowhere to go stops existing;
// the SIGNAL never does.

test("addSignal mints ids and cycling colours, and one past the cap is refused", () => {
  const doc = new DeskDoc(null);
  const colors = [];
  for (let i = 0; i < MAX_SIGNALS; i++) colors.push(doc.addSignal({}).color);
  assert.deepEqual(
    colors,
    [...SIGNAL_COLORS, ...SIGNAL_COLORS.slice(0, MAX_SIGNALS - SIGNAL_COLORS.length)], // prettier-ignore
    "the sequence, then a second lap from the beginning",
  );
  assert.ok(!colors.includes("black"), "and black is never handed out");
  assert.deepEqual(
    doc.signals.map((s) => s.id),
    Array.from({ length: MAX_SIGNALS }, (_, i) => `sig${i + 1}`),
  );
  assert.throws(() => doc.addSignal({}), { code: "SIGNALS_FULL" });
});

test("a new signal skips the colour an Output/Input card already wears", () => {
  const doc = new DeskDoc(null);
  const card = doc.addIntegration({ kind: "output" });
  assert.notEqual(doc.addSignal({}).color, card.color);
});

test("a deleted signal's colour is the next one handed out", () => {
  const doc = new DeskDoc(null);
  doc.addSignal({});
  const second = doc.addSignal({});
  doc.addSignal({});
  doc.removeSignal(second.id);
  assert.equal(doc.addSignal({}).color, second.color);
});

test("updateSignal takes any signal colour — a shared one too — but never black", () => {
  const doc = new DeskDoc(null);
  const a = doc.addSignal({});
  const b = doc.addSignal({});
  assert.equal(doc.updateSignal(b.id, { color: a.color }).color, a.color);
  assert.throws(() => doc.updateSignal(b.id, { color: "black" }), {
    code: "INVALID_ARG",
  });
  assert.throws(() => doc.updateSignal(b.id, { type: "sideways" }), {
    code: "INVALID_ARG",
  });
});

test("a refused patch changes nothing: a bus, a signal, a routed wire's bends", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  const w = doc.addWire({ from: "bb1.a1", to: "bb1.a9" });
  const bus = doc.addBus("D[0]", [w.id]);
  assert.throws(() => doc.updateBus(bus.id, { name: "A[0:7]", color: "plaid" }), { code: "INVALID_ARG" }); // prettier-ignore
  assert.equal(
    doc.getBus(bus.id).name,
    "D[0]",
    "not renamed by a refused patch",
  );
  const sig = doc.addSignal({});
  const before = doc.getSignal(sig.id);
  const other = before.color === "red" ? "blue" : "red";
  assert.throws(() => doc.updateSignal(sig.id, { color: other, type: "sideways" }), { code: "INVALID_ARG" }); // prettier-ignore
  assert.deepEqual(doc.getSignal(sig.id), before, "not recoloured either");
  doc.setWireLayout(w.id, "routed");
  assert.throws(() => doc.addWirePoint(w.id, 5, { x: 1, y: 1 }), { code: "INVALID_ARG" }); // prettier-ignore
  assert.equal(
    "points" in doc.toJSON().wires[0],
    false,
    "no empty bend list left",
  );
});

test("a flag plugs into a BOARD hole, and claims it like any other lead", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  const sig = doc.addSignal({});
  doc.plantSignalFlag(sig.id, "bb1.a12", 90);
  assert.deepEqual(doc.getSignal(sig.id).flag, { anchor: "bb1.a12", rot: 90 });
  // One hole, one lead — the occupancy index answers for every other claimant.
  const occ = buildOccupancy(doc.toJSON());
  assert.deepEqual(occ.get("bb1.a12"), { kind: "signal", signalId: sig.id });
  assert.equal(doc.canPlaceWire("bb1.a12", "bb1.a20"), false);
  // ...and the same signal may still slide off its own hole onto a new one.
  assert.equal(doc.canPlaceSignalFlag(sig.id, "bb1.a12"), true);
  const other = doc.addSignal({});
  assert.equal(doc.canPlaceSignalFlag(other.id, "bb1.a12"), false);
  assert.throws(() => doc.plantSignalFlag(other.id, "bb1.a12"), {
    code: "HOLE_TAKEN",
  });
});

test("a flag refuses a component TERMINAL — it plugs into a breadboard", () => {
  const doc = new DeskDoc(null);
  doc.addPsu(0, 0);
  const sig = doc.addSignal({});
  assert.equal(doc.canPlaceSignalFlag(sig.id, "psu1.+"), false);
  assert.throws(() => doc.plantSignalFlag(sig.id, "psu1.+"), {
    code: "NOT_A_POINT",
  });
});

test("R turns a flag about its point — the anchor never moves", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  const sig = doc.addSignal({});
  doc.plantSignalFlag(sig.id, "bb1.a12", 0);
  const seen = [];
  for (let i = 0; i < 4; i++) seen.push(doc.rotateSignalFlag(sig.id).flag.rot);
  assert.deepEqual(seen, [90, 180, 270, 0]);
  assert.equal(doc.getSignal(sig.id).flag.anchor, "bb1.a12");
});

test("deleting the board under a flag keeps the SIGNAL and drops the flag", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  doc.addBoard("pins-tiny", 0, 30);
  const a = doc.addSignal({ name: "RESET" });
  const b = doc.addSignal({});
  doc.plantSignalFlag(a.id, "bb1.a12", 0);
  doc.plantSignalFlag(b.id, "bb2.a3", 0);
  doc.removeBoard("bb1");
  assert.equal(doc.getSignal(a.id).flag, undefined, "the flag is gone");
  assert.equal(doc.getSignal(a.id).name, "RESET", "the signal is not");
  assert.deepEqual(doc.getSignal(b.id).flag, { anchor: "bb2.a3", rot: 0 });
});

test("a flag is an ADDRESS, so translateAll leaves it alone", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  const sig = doc.addSignal({});
  doc.plantSignalFlag(sig.id, "bb1.a12", 180);
  doc.translateAll(7, 3);
  assert.deepEqual(doc.getSignal(sig.id).flag, { anchor: "bb1.a12", rot: 180 });
});

test("normalizeDocument keeps two signals that share a colour", () => {
  const doc = normalizeDocument({
    signals: [
      { id: "sig1", color: "red", type: "toggle", rest: "high" },
      { id: "sig2", color: "red" },
    ],
  });
  assert.equal(doc.signals.length, 2, "both survive");
  assert.deepEqual(
    doc.signals.map((s) => s.color),
    ["red", "red"],
    "a shared colour is legal — the key tells them apart",
  );
  assert.equal(doc.signals[1].type, "momentary", "junk fields default");
});

test("normalizeDocument drops past the cap — one signal per key", () => {
  const raw = Array.from({ length: 12 }, (_, i) => ({ id: `sig${i + 1}` }));
  assert.equal(normalizeDocument({ signals: raw }).signals.length, MAX_SIGNALS);
});

test("repairing one bad colour does not shuffle the signals around it", () => {
  // Black was withdrawn, so every saved document holding one arrives needing a
  // repair — and only the signal that has to move may move. The repair takes
  // the first colour nothing on the WHOLE rail is using (a later signal's
  // colour counts too).
  const doc = normalizeDocument({
    signals: [
      { id: "sig1", color: "black", name: "RESET" },
      { id: "sig2", color: "red", name: "B" },
      { id: "sig3", color: "green", name: "C" },
    ],
  });
  assert.deepEqual(
    doc.signals.map((s) => s.color),
    ["blue", "red", "green"],
    "B and C keep what they came in with; only the black one is reassigned",
  );
  assert.equal(doc.signals[0].name, "RESET", "and it keeps everything else");
});

test("normalizeDocument drops a homeless flag and keeps its signal", () => {
  const doc = normalizeDocument({
    boards: [{ id: "bb1", type: "pins-full", x: 0, y: 0 }],
    signals: [
      { id: "sig1", flag: { anchor: "bb9.a1" } }, // no such board
      { id: "sig2", flag: { anchor: "bb1.zz9" } }, // no such hole
      { id: "sig3", flag: { anchor: "psu1.+" } }, // not a board hole
      { id: "sig4", flag: { anchor: "bb1.a12", rot: 45 } }, // junk rotation
    ],
  });
  assert.equal(doc.signals.length, 4, "every signal survives");
  assert.deepEqual(
    doc.signals.map((s) => s.flag?.anchor ?? null),
    [null, null, null, "bb1.a12"],
  );
  assert.equal(doc.signals[3].flag.rot, 0);
});

test("PINS then WIRES then FLAGS — first wins for a contested hole", () => {
  const doc = normalizeDocument({
    boards: [{ id: "bb1", type: "pins-full", x: 0, y: 0 }],
    wires: [{ id: "w1", from: "bb1.a12", to: "bb1.a20", color: "red" }],
    signals: [{ id: "sig1", flag: { anchor: "bb1.a12" } }],
  });
  assert.equal(doc.wires.length, 1, "the wire got there first");
  assert.equal(doc.signals.length, 1, "the signal survives...");
  assert.equal(doc.signals[0].flag, undefined, "...unplaced");
});

test("nextSignalId reconciles past the ids a loaded document holds", () => {
  const doc = normalizeDocument({
    signals: [{ id: "sig4" }, { id: "sig2" }],
    nextSignalId: 1,
  });
  assert.equal(doc.nextSignalId, 5);
});

test("a desk holding only a signal is NOT empty", () => {
  const doc = new DeskDoc(null);
  assert.equal(isEmptyDocument(doc.toJSON()), true);
  doc.addSignal({});
  assert.equal(isEmptyDocument(doc.toJSON()), false);
});

test("a brick on a fractional row is checked where it will sit, not rounded", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-tiny", 0, 20);
  doc.addPsu(0, 0);
  doc.movePsu("psu1", 0, 0.49); // a recentred desk leaves it here
  // 15.49 + 5 reaches 20.49 — inside the board. Rounded to 15 it looked clear.
  assert.equal(doc.canPlaceBrick("psu", 0, 15.49, { ignoreId: "psu1" }), false); // prettier-ignore
  assert.throws(() => doc.movePsu("psu1", 0, 15.49), { code: "OVERLAP" });
  assert.equal(doc.movePsu("psu1", 0, 14.49).y, 14.49);
  // A cluster move keeps the same grid: the brick's rect is the stored one.
  const check = doc.prepareClusterMove({ componentIds: ["psu1"] });
  assert.equal(check([{ id: "psu1", x: 0, y: 15.49 }]), false);
  assert.equal(check([{ id: "psu1", x: 0, y: 14.49 }]), true);
  doc.moveClusterWithWires([{ id: "psu1", x: 0, y: 13.49 }]);
  assert.equal(doc.getComponent?.("psu1")?.y ?? doc.components.find((c) => c.id === "psu1").y, 13.49); // prettier-ignore
});

test("the AC bricks: minted ac<n>, xfmr<n> and adp<n>, their counters stored only once used", () => {
  const d = new DeskDoc();
  const json = d.toJSON();
  assert.equal(json.nextAcId, undefined, "a desk without one keeps its bytes");
  assert.equal(json.nextTransformerId, undefined);
  assert.equal(json.nextAdapterId, undefined);
  const ac = d.addBrick("ac", 0, 0, { rms: 230, hz: 50 });
  assert.equal(d.addBrick("adapter", 24, 0, {}).id, "adp1");
  assert.equal(d.toJSON().nextAdapterId, 2);
  const xf = d.addBrick("transformer", 12, 0, {});
  assert.equal(ac.id, "ac1");
  assert.equal(xf.id, "xfmr1");
  assert.equal(d.addBrick("ac", 0, 10, {}).id, "ac2");
  assert.equal(d.toJSON().nextAcId, 3);
  assert.equal(d.toJSON().nextTransformerId, 2);
  // Reloaded, the counters reconcile past the ids the desk holds, and the
  // params come back through their defs.
  const raw = d.toJSON();
  delete raw.nextAcId;
  const again = normalizeDocument(raw);
  assert.equal(again.nextAcId, 3);
  assert.equal(again.nextTransformerId, 2);
  assert.deepEqual(again.components.find((c) => c.id === "ac1").params, { hz: 50, rms: 230 }); // prettier-ignore
  // A mains brick stored before 2026-10-22 as its two peaks: the nearest
  // of the four voltages.
  assert.deepEqual(normalizeDocument({ components: [{ id: "ac1", kind: "ac", ref: "ac", x: 0, y: 0, params: { hz: 61, peak: 340, trough: -340 } }] }).components[0].params, { hz: 60, rms: 240 }); // prettier-ignore
});

test("freeHoles: one occupancy snapshot answers isHoleFree for many holes", () => {
  const doc = new DeskDoc(null);
  doc.addBoard("pins-full", 0, 0);
  doc.addWire({ from: "bb1.a1", to: "bb1.a5" });
  const free = doc.freeHoles();
  for (const a of ["bb1.a1", "bb1.a2", "bb1.a5", "bb1.zz9", "nope.a1"]) {
    assert.equal(free(a), doc.isHoleFree(a), a);
  }
});
