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

// Integrity + contract tests for the discrete/PSU catalog (catalog/parts.js).

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";

import {
  LED_COLOR_OPTIONS,
  PART_DEFS,
  PSU_VOLTS,
  CLOCK_HZ,
  CLOCK_CUSTOM_RANGE,
  CLOCK_FAST_HZ,
  OSCILLATOR_HZ,
  hzLabel,
} from "../catalog/parts.js";
import {
  partDef,
  chipDef,
  datasheetCrop,
  PALETTE_DEFS,
} from "../catalog/index.js";
import { packageSpec } from "../model/footprints.js";
import { isOscillator, hasBehavior } from "../sim/chip-eval.js";

test("the part catalog carries the Feature 60 inventory", () => {
  assert.deepEqual(PART_DEFS.map((d) => d.id).sort(), [
    "LM317",
    "LM7805",
    "LM7809",
    "LM7812",
    "LM7815",
    "ac",
    "adapter",
    "bar8",
    "bar8iso",
    "bridge-rectifier",
    "cap-ceramic",
    "cap-electrolytic",
    "clock",
    "diode",
    "inductor",
    "lcd16x2",
    "lcd20x4",
    "led",
    "load",
    "meter",
    "nmos",
    "npn",
    "osc-full",
    "osc-half",
    "pmos",
    "pnp",
    "pot",
    "psu",
    "relay",
    "resistor",
    "rnet9",
    "seg7ca",
    "seg7cc",
    "seg8ca",
    "seg8cc",
    "speaker",
    "sw-dip1",
    "sw-dip2",
    "sw-dip4",
    "sw-dip8",
    "sw-dpdt",
    "sw-push",
    "sw-slide",
    "sw-tact",
    "sw-toggle",
    "transformer",
    "zener",
  ]);
  // partDef resolves everything; chipDef stays chips-only.
  assert.ok(partDef("sw-slide"));
  assert.ok(partDef("74LS00"));
  assert.ok(partDef("clock"));
  assert.ok(partDef("lcd16x2"));
  assert.equal(chipDef("sw-slide"), null);
  // 117 chips (24 + 30 LS — the 74LS189 RAM among them — + 46 CD4000 + 7
  // memory + 2 io + 2 cpu + the 555
  // + the bench parts' LM358, LM339, ULN2003A, 4N35 and PC817) + 46 parts (the
  // discretes brought 7: two diodes, an inductor and four transistors; the
  // bench parts 7: five regulators, the relay and the electronic load; and
  // the speaker; the two 7-segment displays that replaced the retired
  // single-row digits, which stay for the desks that hold them; the AC
  // bricks, mains, an AC adapter and a transformer; the 6 mm tactile button
  // and the DPDT push switch; the bridge rectifier; and the multimeter) = 164
  assert.equal(PALETTE_DEFS.length, 164);
});

for (const def of PART_DEFS.filter((d) => d.kind === "discrete")) {
  test(`part def ${def.id} is internally consistent`, () => {
    assert.ok(def.title.length > 0 && def.blurb.length > 0 && def.group);
    // Geometry: a discrete either lies along ONE grid row (footprint offsets,
    // one per pin, strictly ascending from 0), straddles the trench in a DIP
    // package (the isolated bar array), or is a rigid 4-corner can — never
    // more than one.
    if (def.package) {
      assert.ok(!def.footprint, "a DIP-footprint discrete carries no offsets");
      assert.equal(packageSpec(def.package).pins, def.pins.length);
    } else if (def.can) {
      assert.ok(!def.footprint, "a can carries no row offsets");
      assert.equal(def.pins.length, 4);
      assert.ok(Number.isInteger(def.can.width) && def.can.width > 0);
      assert.ok(Number.isInteger(def.can.height) && def.can.height > 0);
    } else {
      assert.equal(def.footprint.offsets.length, def.pins.length);
      assert.equal(def.footprint.offsets[0], 0);
      for (let i = 1; i < def.footprint.offsets.length; i++) {
        assert.ok(def.footprint.offsets[i] > def.footprint.offsets[i - 1]);
      }
    }
    // Pin numbers unique and 1-based.
    assert.deepEqual(
      def.pins.map((p) => p.n),
      Array.from({ length: def.pins.length }, (_, i) => i + 1),
    );
    // Every bridge references existing pins.
    const pinNumbers = new Set(def.pins.map((p) => p.n));
    for (const state of [undefined, { pressed: true }, { pressed: false }]) {
      for (const params of [
        def.normalizeParams({}),
        def.normalizeParams({ pos: "2" }),
      ]) {
        for (const [a, b] of def.internalBridges(params, state)) {
          assert.ok(pinNumbers.has(a) && pinNumbers.has(b), `${a}-${b}`);
        }
      }
    }
  });
}

test("sw-slide: pos bridges common↔1 or common↔3; params coerce", () => {
  const def = partDef("sw-slide");
  assert.deepEqual(def.internalBridges({ pos: "1" }), [[2, 1]]);
  assert.deepEqual(def.internalBridges({ pos: "2" }), [[2, 3]]);
  assert.deepEqual(def.normalizeParams({ pos: "junk" }), { pos: "1" });
  assert.deepEqual(def.normalizeParams({ pos: "2" }), { pos: "2" });
});

test("sw-push: bridges only while pressed; nothing durable in params", () => {
  const def = partDef("sw-push");
  assert.deepEqual(def.internalBridges({}, { pressed: true }), [[1, 2]]);
  assert.deepEqual(def.internalBridges({}, { pressed: false }), []);
  assert.deepEqual(def.internalBridges({}), []);
  assert.deepEqual(def.normalizeParams({ pressed: true }), {});
});

test("sw-toggle: bridges while on; on persists in params", () => {
  const def = partDef("sw-toggle");
  assert.deepEqual(def.internalBridges({ on: true }), [[1, 2]]);
  assert.deepEqual(def.internalBridges({ on: false }), []);
  assert.deepEqual(def.internalBridges({}), []);
  assert.deepEqual(def.normalizeParams({ on: true }), { on: true });
  assert.deepEqual(def.normalizeParams({ on: "junk" }), { on: false });
  assert.deepEqual(def.normalizeParams({}), { on: false });
});

// ── The click-toggle contract ───────────────────────────────────────────────
// `clickToggle` is BOTH the behaviour and the flag: DeskController asks whether
// the function is there to decide whether a part flips under the finger at all
// (clickTogglingPart), so a def that declares one is making a promise about
// what a click does. It replaced a hand-kept Set of six refs beside a
// three-way `ref ===` ladder in the view — the arrangement that lets a
// seventh switch be added and simply not respond, with nothing to catch it.

test("clickToggle: exactly the parts that flip under a click declare one", () => {
  const declared = PART_DEFS.filter(
    (d) => typeof d.clickToggle === "function",
  ).map((d) => d.id);
  assert.deepEqual(
    declared.sort(),
    [
      "sw-dip1",
      "sw-dip2",
      "sw-dip4",
      "sw-dip8",
      "sw-dpdt",
      "sw-slide",
      "sw-toggle",
    ],
    "a part that flips on a plain click declares clickToggle, and only those " +
      "do — a momentary button is transient state, not a durable param",
  );
  // Nothing whose position is momentary or read-only may claim one.
  assert.equal(partDef("sw-push").clickToggle, undefined);
  assert.equal(partDef("led").clickToggle, undefined);
});

test("momentary: the buttons that conduct only while held say so, and never flip", () => {
  const momentary = PART_DEFS.filter((d) => d.momentary === true).map((d) => d.id); // prettier-ignore
  assert.deepEqual(momentary.sort(), ["sw-push", "sw-tact"]);
  for (const id of momentary) {
    const def = partDef(id);
    assert.equal(def.clickToggle, undefined, `${id} is momentary`);
    // Held, it bridges more than released; nothing durable says it is held.
    const params = def.normalizeParams({ pressed: true });
    assert.equal(params.pressed, undefined, `${id} stores no press`);
    assert.ok(
      def.internalBridges(params, { pressed: true }).length >
        def.internalBridges(params, { pressed: false }).length,
      `${id} closes under the finger`,
    );
  }
});

test("sw-tact: the legs facing each other across the channel are always one contact", () => {
  const def = partDef("sw-tact");
  const released = def.internalBridges({}, { pressed: false });
  assert.deepEqual(
    released,
    def.joinedPins.map((p) => [...p]),
  );
  assert.deepEqual(released, [[1, 4], [2, 3]]); // prettier-ignore
  assert.deepEqual(def.internalBridges({}, { pressed: true }).at(-1), [1, 2]);
  // A half-lap flip is kept; nothing else is.
  assert.deepEqual(def.normalizeParams({ rot: 180, junk: 1 }), { rot: 180 });
  assert.deepEqual(def.normalizeParams({ rot: 90 }), {});
});

test("sw-dpdt: each common on its A throw released, its B throw latched", () => {
  const def = partDef("sw-dpdt");
  const name = (n) => def.pins.find((p) => p.n === n).name;
  const named = (pairs) => pairs.map(([a, b]) => `${name(a)}-${name(b)}`);
  assert.deepEqual(named(def.internalBridges(def.normalizeParams({}))), ["COM1-1A", "COM2-2A"]); // prettier-ignore
  assert.deepEqual(named(def.internalBridges(def.normalizeParams({ on: true }))), ["COM1-1B", "COM2-2B"]); // prettier-ignore
  // DIP numbering: pin 6 faces pin 1, so the two A throws sit across the
  // channel from each other, as the two B throws do.
  assert.deepEqual([name(1), name(6)], ["1A", "2A"]);
  assert.deepEqual([name(3), name(4)], ["1B", "2B"]);
  assert.deepEqual(def.normalizeParams({ on: "yes", rot: 180 }), { on: false, rot: 180 }); // prettier-ignore
});

test("clickToggle: the patch is a real flip, and round-trips through normalizeParams", () => {
  for (const def of PART_DEFS.filter(
    (d) => typeof d.clickToggle === "function",
  )) {
    const start = def.normalizeParams({});
    // A bank needs the index of the position pressed; everything else ignores it.
    const index = def.switchBank ? 0 : null;
    const patch = def.clickToggle(start, index);
    assert.ok(patch, `${def.id}: a click on a live position must do something`);
    const once = def.normalizeParams({ ...start, ...patch });
    assert.notDeepEqual(once, start, `${def.id}: the click must change state`);
    // And it is an involution: two clicks are where you began.
    const twice = def.normalizeParams({
      ...once,
      ...def.clickToggle(once, index),
    });
    assert.deepEqual(twice, start, `${def.id}: two clicks return to the start`);
    // The stored array is never aliased — a history snapshot holds the old one.
    if (def.switchBank) {
      assert.notEqual(patch.states, start.states);
      assert.deepEqual(start.states, def.normalizeParams({}).states);
    }
  }
});

test("clickToggle: a bank answers null for a press that names no position", () => {
  // The body between two actuators is a drag handle, not a switch — the one
  // case where a click on a click-toggling part changes nothing, and it has to
  // say so rather than flipping position 0 by default.
  const def = partDef("sw-dip4");
  const params = def.normalizeParams({});
  for (const miss of [null, undefined, -1, 4, 99, 1.5, "0", NaN]) {
    assert.equal(
      def.clickToggle(params, miss),
      null,
      `sw-dip4: index ${String(miss)} names no position`,
    );
  }
  assert.ok(def.clickToggle(params, 3), "the last real position still flips");
});

test("sw-dip1/2/4/8: DIP switch banks — package, pins, and switch-pair bridges", () => {
  for (const [id, n] of [
    ["sw-dip1", 1],
    ["sw-dip2", 2],
    ["sw-dip4", 4],
    ["sw-dip8", 8],
  ]) {
    const def = partDef(id);
    const pins = 2 * n;
    assert.equal(def.kind, "discrete"); // electrically n switches, not a chip…
    assert.equal(def.package, `DIP-${pins}`); // …but seats across the trench.
    assert.ok(!def.footprint, "seats by DIP package, not a row footprint");
    assert.equal(def.switchBank, true);
    assert.equal(def.pins.length, pins);
    assert.ok(
      def.pins.every((p) => p.role === "contact"),
      `${id}: every pin is a plain switch contact`,
    );
    // Switch k's two pins are named "kA"/"kB" so they read as one pair in the
    // Pin Assignment window.
    for (let i = 0; i < n; i++) {
      assert.equal(def.pins[i].name, `${i + 1}A`);
      assert.equal(def.pins[pins - 1 - i].name, `${i + 1}B`);
    }

    // normalizeParams: exactly n booleans, padded/trimmed/coerced; rot only
    // kept at 180 (bar8iso's convention).
    assert.deepEqual(def.normalizeParams({}), {
      states: Array(n).fill(false),
    });
    assert.deepEqual(def.normalizeParams({ states: [true] }), {
      states: Array.from({ length: n }, (_, i) => i === 0),
    });
    assert.deepEqual(def.normalizeParams({ states: Array(n + 3).fill(true) }), {
      states: Array(n).fill(true),
    });
    assert.deepEqual(def.normalizeParams({ states: [1, "yes", null] }), {
      states: Array(n).fill(false),
    });
    assert.deepEqual(def.normalizeParams({ rot: 180 }), {
      states: Array(n).fill(false),
      rot: 180,
    });
    assert.deepEqual(def.normalizeParams({ rot: 90 }), {
      states: Array(n).fill(false),
    });

    // Bridges: switch i (0-based) joins pin i+1 (row e) to pin pins-i (row
    // f) — the pin directly across the trench (model/footprints.js's
    // pinOffset). All-off bridges nothing; each position bridges only its
    // own pair.
    assert.deepEqual(def.internalBridges(def.normalizeParams({})), []);
    const allOn = def.internalBridges({ states: Array(n).fill(true) });
    assert.deepEqual(
      allOn,
      Array.from({ length: n }, (_, i) => [i + 1, pins - i]),
    );
    for (let i = 0; i < n; i++) {
      const states = Array(n).fill(false);
      states[i] = true;
      assert.deepEqual(def.internalBridges({ states }), [[i + 1, pins - i]]);
    }
  }
});

test("osc-full: a rigid 4-corner can, 7 holes by 4 holes; NC/GND/OUT/VCC only", () => {
  const def = partDef("osc-full");
  assert.deepEqual(def.can, { width: 6, height: 3 }); // 7×4 holes
  assert.equal(def.pins.length, 4);
  assert.deepEqual(
    def.pins.map((p) => p.role),
    ["nc", "gnd", "output", "vcc"],
  );
  assert.ok(isOscillator(def));
  assert.ok(hasBehavior(def));
  assert.deepEqual(def.internalBridges(), []); // driven, never a passive bridge
});

test("osc-half: a rigid 4-corner can, 4 holes by 4 holes; NC/GND/OUT/VCC only", () => {
  const def = partDef("osc-half");
  assert.deepEqual(def.can, { width: 3, height: 3 }); // 4×4 holes
  assert.equal(def.pins.length, 4);
  assert.deepEqual(
    def.pins.map((p) => p.role),
    ["nc", "gnd", "output", "vcc"],
  );
  assert.ok(isOscillator(def));
  assert.deepEqual(def.internalBridges(), []);
});

test("osc-full/osc-half: rate picks from OSCILLATOR_HZ (no manual mode); rot + damaged persist", () => {
  assert.deepEqual(
    OSCILLATOR_HZ,
    CLOCK_HZ.filter((hz) => hz !== "manual"),
  );
  for (const id of ["osc-full", "osc-half"]) {
    const def = partDef(id);
    assert.deepEqual(def.normalizeParams({}), { hz: OSCILLATOR_HZ[0], rot: 0 });
    assert.deepEqual(def.normalizeParams({ hz: 5 }), { hz: 5, rot: 0 });
    // A can saved faster than any rate offered runs at the fastest that is.
    assert.deepEqual(def.normalizeParams({ hz: 2000 }), { hz: 1000, rot: 0 });
    // "manual" isn't valid for a can — a real crystal has no toggle pin.
    assert.deepEqual(def.normalizeParams({ hz: "manual" }), {
      hz: OSCILLATOR_HZ[0],
      rot: 0,
    });
    // Only a true quarter-turn sticks; junk coerces to 0.
    assert.deepEqual(def.normalizeParams({ hz: 5, rot: 90 }), {
      hz: 5,
      rot: 90,
    });
    assert.deepEqual(def.normalizeParams({ rot: 45 }), {
      hz: OSCILLATOR_HZ[0],
      rot: 0,
    });
    assert.deepEqual(def.normalizeParams({ hz: 5, damaged: true }), {
      hz: 5,
      rot: 0,
      damaged: true,
    });
    assert.deepEqual(def.normalizeParams({ damaged: false }), {
      hz: OSCILLATOR_HZ[0],
      rot: 0,
    });
    // Spice Lite's brown smoke is the same kind of latch, kept the same way.
    assert.deepEqual(def.normalizeParams({ hz: 5, overloaded: true }), {
      hz: 5,
      rot: 0,
      overloaded: true,
    });
    // The Properties dialog (context menu → "Properties…") — shared by both
    // can sizes, same field shape as the clock brick's rate.
    assert.deepEqual(def.properties, [
      {
        key: "hz",
        label: "Rate",
        type: "select",
        options: OSCILLATOR_HZ.map((hz) => ({ value: hz, label: hzLabel(hz) })),
      },
    ]);
  }
});

test("led: color/flip coercion and polarity contract", () => {
  const def = partDef("led");
  assert.deepEqual(def.normalizeParams({}), {
    color: "red",
    flip: false,
    rot: 0,
    end: null,
  });
  assert.deepEqual(def.normalizeParams({ color: "blue", flip: true }), {
    color: "blue",
    flip: true,
    rot: 0,
    end: null,
  });
  // Rotatable like the resistor: rot 90 keeps the far lead's {dx, dy} bend.
  assert.equal(def.rotatable, true);
  assert.equal(def.minSpan, 1); // legs may sit side by side
  assert.deepEqual(def.normalizeParams({ rot: 90, end: { dx: 0, dy: -4 } }), {
    color: "red",
    flip: false,
    rot: 90,
    end: { dx: 0, dy: -4 },
  });
  // A legacy hole-id end, a non-integer bend, and a zero bend are all junk.
  assert.equal(def.normalizeParams({ rot: 90, end: "j7" }).end, null);
  // Rotating a bend negates a component; -0 must not reach the document, or
  // a saved desk stops round-tripping under deepStrictEqual.
  const negZero = def.normalizeParams({ rot: 90, end: { dx: -0, dy: 4 } }).end;
  assert.ok(Object.is(negZero.dx, 0), "dx must be +0, not -0");
  assert.ok(
    Object.is(
      def.normalizeParams({ rot: 90, end: { dx: 4, dy: -0 } }).end.dy,
      0,
    ),
  );
  // A FRACTIONAL bend is kept, quantized to the 0.01 grid: the vertical
  // geometry is measured now (board-types.js), so the reach from a grid row to
  // a dovetailed rail's nearest row is 2.76 — refusing it stood the part back
  // up. Junk is still dropped.
  assert.deepEqual(def.normalizeParams({ rot: 90, end: { dx: 0, dy: 2.756 } }).end, { dx: 0, dy: 2.76 }); // prettier-ignore
  assert.equal(
    def.normalizeParams({ rot: 90, end: { dx: NaN, dy: 0 } }).end,
    null,
  );
  assert.equal(
    def.normalizeParams({ rot: 90, end: { dx: 0, dy: 0 } }).end,
    null,
  );
  assert.deepEqual(def.normalizeParams({ color: "pink", flip: "yes" }), {
    color: "red",
    flip: false,
    rot: 0,
    end: null,
  });
  assert.deepEqual(def.polarity({ flip: false }), {
    anodePin: 1,
    cathodePin: 2,
  });
  assert.deepEqual(def.polarity({ flip: true }), {
    anodePin: 2,
    cathodePin: 1,
  });
  assert.deepEqual(def.internalBridges({}), []); // a diode never bridges
  // The shared color list (the Properties dialog + the "Default LED color"
  // setting) — every colored discrete (LED, segment/bar displays) picks
  // from this one list.
  assert.deepEqual(LED_COLOR_OPTIONS, [
    "red",
    "green",
    "blue",
    "yellow",
    "white",
  ]);
  assert.deepEqual(def.colors, LED_COLOR_OPTIONS);
  assert.deepEqual(def.normalizeParams({ color: "white" }), {
    color: "white",
    flip: false,
    rot: 0,
    end: null,
  });
  // The Properties dialog (context menu → "Properties…") reads this
  // declarative list — one color field, its options the same LED palette.
  assert.deepEqual(def.properties, [
    { key: "color", label: "Color", type: "color", options: LED_COLOR_OPTIONS },
  ]);
});

test("seg8cc / bar8: common-cathode displays, colour + segment contract", () => {
  for (const id of ["seg8cc", "bar8"]) {
    const def = partDef(id);
    // Nine holes on one row: eight anodes then the shared cathode.
    assert.deepEqual(def.footprint.offsets, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(def.pins.length, 9);
    assert.equal(def.pins[8].role, "cathode"); // pin 9 = common cathode K
    for (let i = 0; i < 8; i++) {
      assert.equal(def.pins[i].role, "anode", `${id} pin ${i + 1}`);
    }
    // Colour coerces to LED_COLOR_OPTIONS (default red); junk → red — same
    // set + Properties-dialog field as the LED (no placement-time popover).
    assert.deepEqual(def.normalizeParams({}), { color: "red" });
    assert.deepEqual(def.normalizeParams({ color: "blue" }), { color: "blue" });
    assert.deepEqual(def.normalizeParams({ color: "white" }), {
      color: "white",
    });
    assert.deepEqual(def.normalizeParams({ color: "mauve" }), { color: "red" });
    assert.deepEqual(def.colors, LED_COLOR_OPTIONS);
    assert.deepEqual(def.properties, [
      {
        key: "color",
        label: "Color",
        type: "color",
        options: LED_COLOR_OPTIONS,
      },
    ]);
    // Eight segments, each an LED to the shared cathode (pin 9); every anode
    // pin referenced exactly once and every referenced pin exists.
    assert.equal(def.segments.length, 8);
    assert.deepEqual(
      def.segments.map((s) => s.anodePin).sort((a, b) => a - b),
      [1, 2, 3, 4, 5, 6, 7, 8],
    );
    const pinNumbers = new Set(def.pins.map((p) => p.n));
    for (const seg of def.segments) {
      assert.equal(seg.cathodePin, 9, `${id} ${seg.id} shares the cathode`);
      assert.ok(pinNumbers.has(seg.anodePin) && pinNumbers.has(seg.cathodePin));
    }
    // A display's diodes never hard-bridge (like the LED).
    assert.deepEqual(def.internalBridges(def.normalizeParams({})), []);
  }
});

test("seg8ca: common-anode display, colour contract matches the LED's", () => {
  const def = partDef("seg8ca");
  assert.deepEqual(def.normalizeParams({}), { color: "red" });
  assert.deepEqual(def.normalizeParams({ color: "white" }), { color: "white" });
  assert.deepEqual(def.normalizeParams({ color: "mauve" }), { color: "red" });
  assert.deepEqual(def.colors, LED_COLOR_OPTIONS);
  assert.deepEqual(def.properties, [
    { key: "color", label: "Color", type: "color", options: LED_COLOR_OPTIONS },
  ]);
});

test("bar8iso: 16-pin DIP, eight isolated bars (own anode + cathode)", () => {
  const def = partDef("bar8iso");
  assert.equal(def.kind, "discrete"); // electrically LEDs, not a chip…
  assert.equal(def.package, "DIP-16"); // …but seats across the trench.
  assert.ok(!def.footprint, "seats by DIP package, not a row footprint");
  assert.equal(def.pins.length, 16);
  // Pins 1–8 are anodes (row e), 9–16 cathodes (row f).
  for (let i = 0; i < 8; i++) assert.equal(def.pins[i].role, "anode");
  for (let i = 8; i < 16; i++) assert.equal(def.pins[i].role, "cathode");
  // Eight bars, each an LED between its OWN anode and cathode — no shared pin.
  // Bar i sits at anode pin i, cathode pin 17-i (directly across the trench).
  assert.equal(def.segments.length, 8);
  const anodes = new Set();
  const cathodes = new Set();
  for (const seg of def.segments) {
    assert.equal(seg.anodePin + seg.cathodePin, 17, `${seg.id} across trench`);
    assert.notEqual(seg.anodePin, seg.cathodePin);
    anodes.add(seg.anodePin);
    cathodes.add(seg.cathodePin);
  }
  assert.equal(anodes.size, 8, "every bar has a distinct anode");
  assert.equal(cathodes.size, 8, "every bar has a distinct cathode");
  // No pin is shared between anode and cathode duty (the point of "isolated").
  for (const a of anodes) assert.ok(!cathodes.has(a));
  // Colour coercion like the other displays (same set + Properties-dialog
  // field as the LED); diodes never hard-bridge.
  assert.deepEqual(def.normalizeParams({}), { color: "red" });
  assert.deepEqual(def.normalizeParams({ color: "green" }), { color: "green" });
  assert.deepEqual(def.normalizeParams({ color: "white" }), { color: "white" });
  assert.deepEqual(def.normalizeParams({ color: "mauve" }), { color: "red" });
  assert.deepEqual(def.colors, LED_COLOR_OPTIONS);
  assert.deepEqual(def.properties, [
    { key: "color", label: "Color", type: "color", options: LED_COLOR_OPTIONS },
  ]);
  assert.deepEqual(def.internalBridges(def.normalizeParams({})), []);
});

test("resistor: weakly bridges 1↔2, never a hard bridge; ohms coerce", () => {
  const def = partDef("resistor");
  // A resistor is a WEAK coupler: no hard internal bridge (stays two nets)…
  assert.deepEqual(def.internalBridges({ ohms: 220 }), []);
  // …but declares its weakly-coupled pin pair for the simulator's PULL tier.
  assert.deepEqual(def.weakBridges({ ohms: 220 }), [[1, 2]]);
  // Ohms are coerced to a positive number (default 10k); text an older
  // document holds is read through the value parser, or KEPT as it was when
  // it does not read, so its card can open red rather than lose it. A
  // horizontal resistor carries rot 0 and no far end.
  assert.deepEqual(def.normalizeParams({}), { ohms: 10000, rot: 0, end: null });
  assert.deepEqual(def.normalizeParams({ ohms: 330 }), {
    ohms: 330,
    rot: 0,
    end: null,
  });
  assert.deepEqual(def.normalizeParams({ ohms: -5 }), {
    ohms: 10000,
    rot: 0,
    end: null,
  });
  assert.deepEqual(def.normalizeParams({ ohms: "4k7" }), {
    ohms: 4700,
    rot: 0,
    end: null,
  });
  assert.deepEqual(def.normalizeParams({ ohms: "junk" }), {
    ohms: "junk",
    rot: 0,
    end: null,
  });
  // Rotatable: rot 90 keeps the far lead's {dx, dy} bend; a stray `end`
  // without rot is dropped, and a malformed bend normalizes end→null.
  assert.equal(def.rotatable, true);
  assert.deepEqual(def.normalizeParams({ rot: 90, end: { dx: -5, dy: 4 } }), {
    ohms: 10000,
    rot: 90,
    end: { dx: -5, dy: 4 },
  });
  assert.deepEqual(def.normalizeParams({ end: { dx: -5, dy: 4 } }), {
    ohms: 10000,
    rot: 0,
    end: null,
  });
  // A v1 hole-id end is junk now; the migration converts it before load.
  assert.equal(def.normalizeParams({ rot: 90, end: "j7" }).end, null);
  assert.deepEqual(def.normalizeParams({ rot: 90 }), {
    ohms: 10000,
    rot: 90,
    end: null,
  });
  // Two leads on a 4-hole span (offsets 0 and 3) for the horizontal form.
  assert.deepEqual(def.footprint.offsets, [0, 3]);
});

test("rnet9: bussed array — 8 weak pulls to the common pin, no hard bridge", () => {
  const def = partDef("rnet9");
  assert.equal(def.kind, "discrete");
  // Nine holes on one row, numbered as the real part is: pin 1 is the common
  // bus AT THE ANCHOR (the end the dot marks), pins 2–9 the elements.
  assert.deepEqual(def.footprint.offsets, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(def.pins.length, 9);
  assert.equal(def.pins[0].n, 1);
  assert.equal(def.pins[0].role, "common");
  assert.equal(def.pins[0].name, "COM");
  for (let i = 1; i < 9; i++) {
    assert.equal(def.pins[i].n, i + 1);
    assert.equal(def.pins[i].role, "lead");
    // Named for its own pin number — pin-resolve.js reports an ambiguity when
    // a part's pin names and numbers disagree, and there is nothing to gain
    // by manufacturing one here (see its "name and number agree" test).
    assert.equal(def.pins[i].name, String(i + 1));
  }
  // Never a hard connection (like the single resistor): the coupling is weak.
  assert.deepEqual(def.internalBridges({ ohms: 220 }), []);
  // Each of pins 2–9 weakly couples to the common bus (pin 1) — eight pulls.
  assert.deepEqual(def.weakBridges({ ohms: 220 }), [
    [2, 1],
    [3, 1],
    [4, 1],
    [5, 1],
    [6, 1],
    [7, 1],
    [8, 1],
    [9, 1],
  ]);
  // Ohms are cosmetic but coerced to a positive number (default 10k).
  assert.deepEqual(def.normalizeParams({}), { ohms: 10000 });
  assert.deepEqual(def.normalizeParams({ ohms: 470 }), { ohms: 470 });
  assert.deepEqual(def.normalizeParams({ ohms: -5 }), { ohms: 10000 });
  assert.deepEqual(def.normalizeParams({ ohms: "junk" }), { ohms: "junk" });
  assert.deepEqual(def.normalizeParams({ ohms: "10k" }), { ohms: 10000 });
  // Turns end-for-end; the flag is kept only when set, so an unturned array
  // round-trips byte-identical (the sw-dip8 / bar8iso convention).
  assert.equal(def.reversible, true);
  assert.deepEqual(def.normalizeParams({ rot: 180 }), {
    ohms: 10000,
    rot: 180,
  });
  assert.deepEqual(def.normalizeParams({ rot: 0 }), { ohms: 10000 });
  assert.deepEqual(def.normalizeParams({ rot: 90 }), { ohms: 10000 });
});

test("a reversible def's offsets are palindromic — the flip maps onto itself", () => {
  // model/occupancy.js turns a reversible part end-for-end by REVERSING which
  // pin sits in each of the same holes. That is only the same part turned
  // round when the gaps between the holes read the same both ways; an
  // asymmetric offset list (say [0, 1, 4]) would need a mirrored FOOTPRINT,
  // which nothing here derives. So the invariant is checked rather than
  // assumed — a future reversible part with an uneven pin pitch fails here
  // instead of quietly seating its pins in the wrong holes.
  const reversible = PART_DEFS.filter((d) => d.reversible === true);
  assert.ok(reversible.length > 0, "no reversible parts — is the hook gone?");
  for (const def of reversible) {
    assert.ok(def.footprint, `${def.id}: reversible needs a footprint`);
    const offsets = def.footprint.offsets;
    assert.equal(
      offsets.length,
      def.pins.length,
      `${def.id}: one offset per pin`,
    );
    const span = offsets[offsets.length - 1];
    const mirrored = offsets.map((o) => span - o).reverse();
    assert.deepEqual(mirrored, [...offsets], `${def.id}: offsets palindromic`);
  }
});

test("psu: volts enum, source contract, integer terminal offsets", () => {
  const def = partDef("psu");
  assert.deepEqual(PSU_VOLTS, [3, 5, 9, 12, 15]);
  assert.deepEqual(def.normalizeParams({}), { volts: 5 });
  assert.deepEqual(def.normalizeParams({ volts: 12 }), { volts: 12 });
  assert.deepEqual(def.normalizeParams({ volts: 9 }), { volts: 9 });
  assert.deepEqual(def.normalizeParams({ volts: 7 }), { volts: 5 });
  assert.deepEqual(def.source({ volts: 3 }), { plus: 3, minus: 0 });
  assert.deepEqual(
    def.terminals.map((t) => t.id),
    ["+", "-"],
  );
  for (const t of def.terminals) {
    assert.ok(Number.isInteger(t.dx) && Number.isInteger(t.dy), t.id);
    assert.ok(t.dx > 0 && t.dx < def.size.width);
    assert.ok(t.dy > 0 && t.dy < def.size.height);
  }
  // The Properties dialog (context menu → "Properties…") — a live setting.
  assert.deepEqual(def.properties, [
    {
      key: "volts",
      label: "Voltage",
      type: "select",
      options: [
        { value: 3, label: "3 V" },
        { value: 5, label: "5 V" },
        { value: 9, label: "9 V" },
        { value: 12, label: "12 V" },
        { value: 15, label: "15 V" },
      ],
    },
    // Spice Lite: past its limit the supply droops. Absent = 1 A.
    {
      key: "currentLimit",
      label: "Current limit",
      type: "select",
      default: 1,
      options: [
        { value: 0.1, label: "100 mA" },
        { value: 0.25, label: "250 mA" },
        { value: 0.5, label: "500 mA" },
        { value: 1, label: "1 A" },
        { value: 2, label: "2 A" },
        { value: 3, label: "3 A" },
        { value: 5, label: "5 A" },
      ],
    },
  ]);
});

test("clock: hz enum (+manual), isAuto contract, Properties field", () => {
  const def = partDef("clock");
  assert.deepEqual(CLOCK_HZ, [1, 2, 5, 10, 20, 50, 100, 250, 500, 1000, "manual"]); // prettier-ignore
  assert.equal(hzLabel(250), "250 Hz");
  assert.equal(hzLabel(1000), "1 kHz");
  assert.deepEqual(def.normalizeParams({}), { hz: 1 });
  assert.deepEqual(def.normalizeParams({ hz: 10 }), { hz: 10 });
  assert.deepEqual(def.normalizeParams({ hz: "manual" }), { hz: "manual" });
  // Any rate in the Custom range stands; past it, held to it.
  assert.deepEqual(CLOCK_CUSTOM_RANGE, { min: 1, max: 20e3 });
  assert.deepEqual(def.normalizeParams({ hz: 3 }), { hz: 3 });
  assert.deepEqual(def.normalizeParams({ hz: 1000 }), { hz: 1000 });
  assert.deepEqual(def.normalizeParams({ hz: 2500.5 }), { hz: 2500.5 });
  assert.deepEqual(def.normalizeParams({ hz: 20e3 }), { hz: 20e3 });
  assert.deepEqual(def.normalizeParams({ hz: 30e3 }), { hz: 20e3 });
  assert.deepEqual(def.normalizeParams({ hz: 0.2 }), { hz: 1 });
  assert.deepEqual(def.normalizeParams({ hz: "fast" }), { hz: 1 });
  assert.equal(def.isAuto({ hz: 5 }), true);
  assert.equal(def.isAuto({ hz: "manual" }), false);
  assert.deepEqual(
    def.terminals.map((t) => t.id),
    ["out", "vcc", "gnd"],
  );
  // The Pulse width row carries a function (when it greys), compared apart.
  const [hzField, waveField, dutyField, ampField, offsetField] = def.properties;
  assert.equal(def.properties.length, 5);
  // A wave's swing: two optional volt fields, Spice Lite's, greyed for a
  // level.
  for (const [field, key, label] of [
    [ampField, "amplitude", "Amplitude"],
    [offsetField, "offset", "Offset"],
  ]) {
    // prettier-ignore
    assert.equal(field.key, key);
    assert.equal(field.label, label);
    assert.equal(field.type, "combo");
    assert.equal(field.unit, "volt");
    assert.equal(field.optional, true);
    assert.equal(field.spiceOnly, true);
    assert.equal(field.disabledWhen({ hz: 10, wave: "pwm" }), true);
    assert.equal(field.disabledWhen({ hz: 10, wave: "sine" }), false);
  }
  // The Rate: its presets, then Custom… and the box a rate is typed in.
  const { figures, selected, figuresOf, pick, setFigure, ...rate } = hzField;
  assert.equal(rate.type, "preset");
  assert.equal(rate.customValue, "custom");
  assert.equal(rate.customLabel, "Custom…");
  const [box] = figures;
  assert.deepEqual(
    { key: box.key, label: box.label, unit: box.unit, range: box.range },
    { key: "customHz", label: "Custom rate", unit: "hertz", range: CLOCK_CUSTOM_RANGE }, // prettier-ignore
  );
  assert.equal(selected.call(hzField, { hz: 250 }), 250);
  assert.equal(selected.call(hzField, { hz: "manual" }), "manual");
  assert.equal(selected.call(hzField, { hz: 2500 }), "custom");
  assert.deepEqual(figuresOf.call(hzField, { hz: 2500 }), { customHz: 2500 });
  assert.deepEqual(figuresOf.call(hzField, { hz: "manual" }), { customHz: 1 });
  // The list hands back strings.
  assert.deepEqual(pick.call(hzField, { hz: 5 }, "250"), { hz: 250 });
  assert.deepEqual(pick.call(hzField, { hz: 5 }, "manual"), { hz: "manual" });
  assert.deepEqual(pick.call(hzField, { hz: 5 }, "custom"), { hz: 5 });
  assert.deepEqual(setFigure.call(hzField, { hz: 5 }, "customHz", 4321), { hz: 4321 }); // prettier-ignore
  // Past CLOCK_FAST_HZ, the (i) that it may be slowed.
  assert.equal(CLOCK_FAST_HZ, 2000);
  assert.equal(box.advise(2000), null);
  assert.deepEqual(box.advise(2001), { code: "fastClock" });
  assert.deepEqual(
    [{ ...rate, options: [...rate.options] }, waveField],
    [
      {
        key: "hz",
        label: "Rate",
        type: "preset",
        customValue: "custom",
        customLabel: "Custom…",
        options: [
          { value: 1, label: "1 Hz" },
          { value: 2, label: "2 Hz" },
          { value: 5, label: "5 Hz" },
          { value: 10, label: "10 Hz" },
          { value: 20, label: "20 Hz" },
          { value: 50, label: "50 Hz" },
          { value: 100, label: "100 Hz" },
          { value: 250, label: "250 Hz" },
          { value: 500, label: "500 Hz" },
          { value: 1000, label: "1 kHz" },
          { value: "manual", label: "Manual" },
        ],
      },
      {
        // The levels run in both engines; the rest under Spice Lite only.
        key: "wave",
        label: "Wave type",
        type: "select",
        default: "square",
        options: [
          { value: "square", label: "Square" },
          { value: "pwm", label: "PWM" },
          { value: "triangle", label: "Triangle", spiceOnly: true },
          { value: "trapezoid", label: "Trapezoid", spiceOnly: true },
          { value: "ramp-up", label: "Sawtooth (ramp up)", spiceOnly: true },
          {
            value: "ramp-down",
            label: "Sawtooth (ramp down)",
            spiceOnly: true,
          },
          { value: "sine", label: "Sine", spiceOnly: true },
        ],
      },
    ],
  );
  const { disabledWhen, disabledHint, ...duty } = dutyField;
  assert.equal(disabledHint, "duty", "a greyed Pulse width says why");
  assert.deepEqual(duty, {
    key: "duty",
    label: "Pulse width",
    type: "range",
    min: 1,
    max: 99,
    step: 1,
    default: 50,
    valuePercent: true,
  });
  // Greyed but for a free-running PWM.
  assert.equal(disabledWhen({ hz: 5, wave: "pwm" }), false);
  assert.equal(disabledWhen({ hz: 5, wave: "square" }), true);
  assert.equal(disabledWhen({ hz: 5, wave: "triangle" }), true);
  assert.equal(disabledWhen({ hz: "manual", wave: "pwm" }), true);
});

test("lcd: both sizes are seated 16-hole discretes sharing ONE pinout", () => {
  const a = partDef("lcd16x2");
  const b = partDef("lcd20x4");
  for (const def of [a, b]) {
    // A board part, not a brick — this is the whole point of the split.
    assert.equal(def.kind, "discrete");
    assert.ok(!def.size && !def.terminals, "no desk-brick geometry survives");
    assert.ok(!def.package && !def.can, "seats along ONE grid row");
    assert.deepEqual(
      [...def.footprint.offsets],
      Array.from({ length: 16 }, (_, i) => i),
    );
    assert.equal(def.pins.length, 16);
    // The controller is stateful, so the engine must see behavior on it.
    assert.ok(hasBehavior(def));
  }

  // ONE pinout table drives both: the pin assignment is the controller's, not
  // the panel's, so a difference here would be a bug in the shared table.
  const pinout = (def) => def.pins.map((p) => [p.n, p.name, p.role, p.detail]);
  assert.deepEqual(pinout(a), pinout(b));

  // …and ONE datasheet for the same reason, named rather than derived from the
  // id: what a user asks a sheet about here (RS/RW/E, the bus, the address
  // maps) is the controller's, and it is the same document for both sizes.
  assert.equal(datasheetCrop(a), "HD44780");
  assert.equal(datasheetCrop(b), "HD44780");

  // Power roles wire into the sim's power-gating; DB0–7 are the bidirectional
  // bus (io); RS/RW/E are control inputs; V0/A/K are inert.
  const role = (name) => a.pins.find((p) => p.name === name)?.role;
  assert.equal(role("VDD"), "vcc");
  assert.equal(role("VSS"), "gnd");
  assert.equal(role("RS"), "input");
  assert.equal(role("E"), "input");
  assert.equal(role("DB0"), "io");
  assert.equal(role("DB7"), "io");
  assert.equal(role("V0"), "nc");

  // The Properties dialog offers the shared LED colour set — no size field:
  // the size IS the part now.
  assert.deepEqual(a.properties, [
    {
      key: "color",
      label: "Color",
      type: "color",
      options: LED_COLOR_OPTIONS,
    },
  ]);
  assert.deepEqual(a.normalizeParams({}), { color: "green" });
  assert.deepEqual(a.normalizeParams({ color: "puce" }), { color: "green" });
  // Magic smoke persists like a chip — SimController#persistDamage round-trips
  // the 12 V latch through normalizeParams, so dropping it revives the module.
  assert.deepEqual(a.normalizeParams({ color: "blue", damaged: true }), {
    color: "blue",
    damaged: true,
  });
  // ... and so does Spice Lite's brown smoke (an output past its budget).
  assert.deepEqual(a.normalizeParams({ color: "blue", overloaded: true }), {
    color: "blue",
    overloaded: true,
  });
});

test("a def that NAMES a datasheet crop has that file committed", () => {
  // A named crop is the one kind that fails SILENTLY: a def keyed by its own id
  // is checked by every other id assertion here, but a typo'd `datasheet` just
  // renders a figure that removes itself, so the pinout window looks exactly as
  // it did before the sheet was added. (Deliberately only the NAMED ones — a
  // chip whose crop is missing is a known, accepted gap.)
  const named = PALETTE_DEFS.filter((def) => def.datasheet);
  assert.ok(named.length, "at least one def names a sheet (the LCD modules)");
  for (const def of named) {
    const png = new URL(
      `../../datasheets/${datasheetCrop(def)}.png`,
      import.meta.url,
    );
    assert.ok(existsSync(png), `${def.id}: ${def.datasheet}.png is committed`);
  }
});

test("every committed crop is named in the case the app asks for it in", () => {
  // THE ONE CHECK `existsSync` CANNOT MAKE. macOS and Windows resolve a path
  // case-insensitively, so a crop committed as `W65C02.png` answers a request
  // for `W65C02.png` on the machine it was built on and 404s on Linux — where
  // the <img> quietly removes its own <figure> and the window just shows the
  // pin map, looking exactly like one of the parts that legitimately has no
  // sheet. So the comparison has to be against the DIRECTORY LISTING, which is
  // the only place the real spelling survives.
  //
  // Deliberately conditional on the file being there AT ALL: a chip with no
  // crop is a known, accepted gap (the four 74LS parts with no matching
  // datasheet, and the whole memory group), and this test is about the name,
  // not about coverage.
  const dir = new URL("../../datasheets/", import.meta.url);
  const onDisk = readdirSync(dir);
  const insensitive = new Map(onDisk.map((f) => [f.toLowerCase(), f]));

  let checked = 0;
  for (const def of PALETTE_DEFS) {
    const crop = datasheetCrop(def);
    if (!crop) continue;
    const want = `${crop}.png`;
    const found = insensitive.get(want.toLowerCase());
    if (!found) continue; // no crop for this part — fine
    checked += 1;
    assert.equal(
      found,
      want,
      `${def.id}: the app requests datasheets/${want}, but the committed file is ${found}`,
    );
  }
  assert.ok(checked > 40, "the sweep actually reached the committed crops");
});

test("lcd: the characterDisplay drawing is self-consistent", () => {
  // Every rect is stated the same way except `body`, which doubles as the
  // part's discrete-view box and so uses that shape's minX/minY names.
  const contains = (outer, inner) =>
    inner.x >= outer.x - 1e-6 &&
    inner.y >= outer.y - 1e-6 &&
    inner.x + inner.width <= outer.x + outer.width + 1e-6 &&
    inner.y + inner.height <= outer.y + outer.height + 1e-6;

  // The PCB and the module, in MILLIMETRES — the form these were measured in,
  // and the only form a ruler can check them against. Both real modules carry
  // their header along the TOP edge, so both hang below the row they plug into.
  for (const [id, cols, rows, edge, pcbMm, moduleMm] of [
    ["lcd16x2", 16, 2, "top", [80, 36], [71, 24]],
    ["lcd20x4", 20, 4, "top", [98, 60], [97, 40]],
  ]) {
    const cd = partDef(id).characterDisplay;
    assert.equal(cd.cols, cols);
    assert.equal(cd.rows, rows);
    assert.equal(cd.headerEdge, edge);
    const mm = (u) => Math.round(u * 2.54 * 10) / 10;
    assert.deepEqual([mm(cd.body.width), mm(cd.body.height)], pcbMm, id);
    assert.deepEqual([mm(cd.window.width), mm(cd.window.height)], moduleMm, id);
    // body ⊃ window ⊃ screen — the glass is inside the frame is inside the PCB.
    const body = { x: cd.body.minX, y: cd.body.minY, ...cd.body };
    assert.ok(contains(body, cd.window), `${id}: window inside body`);
    assert.ok(contains(cd.window, cd.screen), `${id}: screen inside window`);
    // …and each is CENTRED in the one outside it, which is the whole
    // positioning rule: equal margins on both axes, to the µm.
    for (const [outer, inner, what] of [
      [body, cd.window, "module in PCB"],
      [cd.window, cd.screen, "screen in module"],
    ]) {
      assert.ok(
        Math.abs(inner.x - outer.x - (outer.width - inner.width) / 2) < 1e-4 &&
          Math.abs(inner.y - outer.y - (outer.height - inner.height) / 2) <
            1e-4,
        `${id}: ${what} is centred`,
      );
    }
    // The active area is the character grid with the TRAILING inter-character
    // gap trimmed, so it spans (n-1) full pitches plus one character: strictly
    // between (n-1)·pitch and n·pitch. That is the invariant lcd-view.js sizes
    // its backing buffer from, and it is what makes the cells land on pitch.
    for (const [span, n, pitch, axis] of [
      [cd.screen.width, cols, cd.charPitch.x, "width"],
      [cd.screen.height, rows, cd.charPitch.y, "height"],
    ]) {
      assert.ok(span > (n - 1) * pitch, `${id} ${axis}: ${span}`);
      assert.ok(span < n * pitch, `${id} ${axis}: ${span}`);
    }
    // Pin 1's hole (the local origin) sits just INSIDE the PCB on the declared
    // header edge — which is why neither module draws leg stubs: its own board
    // covers its pins, so there is no gap for a stub to bridge.
    const overhang =
      edge === "bottom" ? cd.body.minY + cd.body.height : -cd.body.minY;
    assert.ok(overhang > 0 && overhang < 2.5, `${id}: overhang ${overhang}`);
  }
});
