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

// Catalog integrity: every def must be internally consistent — the catalog is
// data + this validation, never chip-specific code paths. Covers the
// combinational gate wave (Feature 40/80), the combinational MSI wave
// (decoders/mux, `COMB` units whose inputs fan out), and the sequential wave
// (Feature 100, `state0`/`step`/`outputs`).

import test from "node:test";
import assert from "node:assert/strict";

import { CHIP_DEFS, chipDef } from "../catalog/index.js";
import { packageSpec } from "../model/footprints.js";
import { Z } from "../sim/levels.js";
import {
  hasLogic,
  isAnalogSwitch,
  isSequential,
  isMemory,
  hasBehavior,
  initialState,
  outputsOf,
  inputLevels,
  memoryConfig,
  memoryOutputs,
} from "../sim/chip-eval.js";

// `io` is a BIDIRECTIONAL pin (the 74245 transceiver's bus lines): a unit both
// reads it and drives it, so it counts as an input AND an output below.
// `timing` is a timer's RC terminal (pin-builders.js): where its resistor and
// capacitor connect — neither a logic input nor an output.
const ROLES = new Set(["input", "output", "vcc", "gnd", "nc", "io", "timing"]);

const GATE_WAVE = [
  "74LS00",
  "74LS02",
  "74LS04",
  "74LS08",
  "74LS10",
  "74LS11",
  "74LS20",
  "74LS27",
  "74LS30",
  "74LS32",
  "74LS86",
  "74LS125",
];
const SEQ_WAVE = [
  "74LS73",
  "74LS74",
  "74LS75",
  "74LS76",
  "74LS107",
  "74LS175",
  "74LS161",
  "74LS193",
  "74LS164",
  "74LS165",
  "74LS138",
  "74LS139",
];
// The 74LS wave (a broad batch of Low-power Schottky parts). Duplicates of the
// plain-TTL functions carry their own LS id; the electrical LS/TTL difference
// is analog and invisible to the zero-delay engine.
const LS_WAVE = [
  "74LS01",
  "74LS03",
  "74LS05",
  "74LS14",
  "74LS112",
  "74LS173",
  "74LS174",
  "74LS273",
  "74LS279",
  "74LS151",
  "74LS153",
  "74LS157",
  "74LS257",
  "74LS240",
  "74LS244",
  "74LS245",
  "74LS47",
  "74LS85",
  "74LS148",
  "74LS283",
  "74LS83",
  "74LS181",
  "74LS169",
  "74LS259",
  "74LS533",
  "74LS573",
  "74LS595",
  "74LS90",
  "74LS92",
  // A memory, but an LS one: the one `memUnit` part that carries a family.
  "74LS189",
];
// The memory wave (Feature 170): ROM / SRAM / EEPROM on the wide DIP packages.
const MEM_WAVE = [
  "rom-8k",
  "ram-8k",
  "28C16",
  "HM62256",
  "AT28C256",
  "AS6C1024",
  "AM27C1024",
];
// The 65xx peripheral-interface wave: the W65C21 PIA + W65C22 VIA. Bus-addressed
// register-file peripherals whose sequential `outputs` drive bidirectional `io`
// pins (the data bus, the I/O ports, CA2/CB2/CB1) — not just strict outputs.
const IO_WAVE = ["W65C21", "W65C22"];
// The CPU wave: two 8-bit microprocessors, each a full instruction-set
// simulation behind the same sequential contract. They disagree about the
// clock — the 65xx commits one bus access per PHI2 cycle, where the Z80 runs a
// real M-cycle/T-state machine off a single CLK — which is exactly why they are
// two files in sim/ and not one shared shape.
const CPU_WAVE = ["W65C02", "Z80A"];
// The CD4000 CMOS family (Feature 400): the basic gates and buffers, a D
// flip-flop and two counters — every pinout from its TI datasheet.
const CD4000_WAVE = [
  "CD4001B",
  "CD4002B",
  "CD4025B",
  "CD4078B",
  "CD4011B",
  "CD4012B",
  "CD4023B",
  "CD4068B",
  "CD4093B",
  "CD4081B",
  "CD4082B",
  "CD4073B",
  "CD4071B",
  "CD4072B",
  "CD4075B",
  "CD4030B",
  "CD4070B",
  "CD4077B",
  "CD4069UB",
  "CD40106B",
  "CD4049UB",
  "CD4050B",
  // …and the bare MOSFETs of the CD4007UB, shelved with the inverters.
  "CD4007UB",
  "CD4013B",
  "CD4017B",
  "CD4040B",
  // CD4000 batch 2 (Feature 410): the MSI parts.
  "CD4027B",
  "CD4022B",
  "CD4020B",
  "CD4024B",
  "CD4029B",
  "CD4510B",
  "CD4516B",
  "CD4094B",
  "CD4028B",
  "CD4511B",
  // …and phase 2b: the analog switches.
  "CD4066B",
  "CD4051B",
  "CD4052B",
  "CD4053B",
  // The RC-timed parts: the 4047 multivibrator, the 4060 counter with its own
  // oscillator, the 4098/4528/4538 dual one-shots and the 4541 programmable
  // timer.
  "CD4047B",
  "CD4060B",
  "CD4098B",
  "CD4528B",
  "CD4538B",
  "CD4541B",
];
// The 555 timer: a chip, family-less, shelved under CHIPS ▸ Timer.
const TIMER_WAVE = ["NE555"];
// The bench parts' chips (features/chiphippo-bench-parts-feature-request.md):
// the LM358 op-amp, the ULN2003A Darlington array and the two optocouplers —
// family-less, the last three with no supply pin at all (`supplyless`) — and
// since, the LM339 comparator.
const BENCH_WAVE = ["LM358", "LM339", "ULN2003A", "4N35", "PC817"];

test("the catalog contains the gate wave plus the sequential/MSI + 74LS + memory + io + cpu + CD4000 waves", () => {
  assert.deepEqual(
    CHIP_DEFS.map((d) => d.id).sort(),
    [
      ...GATE_WAVE,
      ...SEQ_WAVE,
      ...LS_WAVE,
      ...MEM_WAVE,
      ...IO_WAVE,
      ...CPU_WAVE,
      ...CD4000_WAVE,
      ...TIMER_WAVE,
      ...BENCH_WAVE,
    ].sort(),
  );
  for (const id of [
    ...GATE_WAVE,
    ...SEQ_WAVE,
    ...LS_WAVE,
    ...MEM_WAVE,
    ...IO_WAVE,
    ...CPU_WAVE,
    ...CD4000_WAVE,
    ...TIMER_WAVE,
    ...BENCH_WAVE,
  ]) {
    assert.ok(chipDef(id), id);
  }
  assert.equal(chipDef("9999"), null);
});

test("every logic chip carries its family; memory, peripherals and CPUs carry none", () => {
  for (const id of [...GATE_WAVE, ...SEQ_WAVE, ...LS_WAVE]) {
    assert.equal(chipDef(id).family, "74LS", id);
  }
  for (const id of CD4000_WAVE) {
    assert.equal(chipDef(id).family, "CD4000", id);
  }
  // Family-less on purpose: none of these is a 74LS part, and tagging one
  // would hide it in CD4000 mode (catalog/families.js).
  for (const id of [
    ...MEM_WAVE,
    ...IO_WAVE,
    ...CPU_WAVE,
    ...TIMER_WAVE,
    ...BENCH_WAVE,
  ]) {
    // prettier-ignore
    assert.equal(chipDef(id).family, undefined, id);
  }
});

for (const def of CHIP_DEFS) {
  test(`catalog def ${def.id} is valid`, () => {
    // Identity fields present.
    assert.ok(def.title.length > 0);
    assert.ok(def.blurb.length > 0);
    assert.ok(def.group.length > 0);

    // Pin count matches the package, numbered 1…2n exactly once.
    const { pins } = packageSpec(def.package);
    assert.equal(def.pins.length, pins);
    assert.deepEqual(
      def.pins.map((p) => p.n).sort((a, b) => a - b),
      Array.from({ length: pins }, (_, i) => i + 1),
    );

    // Roles valid; exactly one vcc; exactly one gnd — except a memory part may
    // carry the datasheet's duplicate VSS (the AM27C1024 grounds pins 11 & 30).
    // Position may be non-standard (the 74LS73/74LS75/74LS76 skip the corners).
    for (const p of def.pins) assert.ok(ROLES.has(p.role), `${def.id} ${p.n}`);
    // …a part that is transistors on a die, powered by what drives it (the
    // ULN2003A, an optocoupler), has none at all.
    const supplyCount = def.supplyless ? 0 : 1;
    assert.equal(def.pins.filter((p) => p.role === "vcc").length, supplyCount); // prettier-ignore
    // …and a CD405x carries VEE beside VSS: a ground-role pin, since
    // single-supply use ties it to VSS.
    const gndCount = def.pins.filter((p) => p.role === "gnd").length;
    if (def.supplyless) assert.equal(gndCount, 0, `${def.id} has no gnd`);
    else if (isMemory(def)) assert.ok(gndCount >= 1, `${def.id} has ≥1 gnd`);
    else if (def.pins.some((p) => p.name === "VEE")) {
      assert.equal(gndCount, 2, `${def.id} VSS + VEE`);
    } else assert.equal(gndCount, 1, `${def.id} gnd`);

    // Names unique among functional SIGNAL pins (NC and the power rails — which
    // may legitimately repeat, e.g. a dual VSS — are excluded).
    const names = def.pins
      .filter((p) => !["nc", "vcc", "gnd"].includes(p.role))
      .map((p) => p.name);
    assert.equal(new Set(names).size, names.length, `${def.id} names`);

    // Every def carries SOME behavior (combinational or sequential).
    assert.ok(hasBehavior(def), `${def.id} has no behavior`);

    const inputPins = def.pins
      .filter((p) => p.role === "input")
      .map((p) => p.n);
    const outputPins = def.pins
      .filter((p) => p.role === "output")
      .map((p) => p.n);
    const ioPins = def.pins.filter((p) => p.role === "io").map((p) => p.n);
    const pinRole = new Map(def.pins.map((p) => [p.n, p.role]));

    if (isMemory(def)) {
      // ── Memory: a byte/word image over the `memUnit` vocabulary. The config
      //    references real pins with the right roles, the geometry is
      //    self-consistent, and a deselected part floats its data bus.
      const cfg = memoryConfig(def);
      assert.equal(cfg.size, 2 ** cfg.addr.length, `${def.id} size↔addr width`);
      assert.equal(cfg.data.length, cfg.width, `${def.id} data width`);
      assert.ok([4, 8, 16].includes(cfg.width), `${def.id} width 4/8/16`);
      const pinName = new Map(def.pins.map((p) => [p.n, p.name]));
      for (const p of cfg.addr) {
        assert.equal(pinRole.get(p), "input", `${def.id} addr pin ${p}`);
      }
      // The address bus is LSB-first: cfg.addr[i] MUST be the pin the datasheet
      // labels `A<i>` (a scrambled entry — e.g. A8/A10 swapped — silently reads
      // the wrong byte and nothing crashes, so assert the mapping directly).
      cfg.addr.forEach((p, i) => {
        assert.equal(pinName.get(p), `A${i}`, `${def.id} addr[${i}] → A${i}`);
      });
      // Likewise the data bus, bit i on the pin named `Q<i>` or `DQ<i>` — or,
      // on a part whose sheet numbers its data from ONE and bars its inverted
      // outputs (the 74LS189: D1–D4 in, Ō1–Ō4 out), `Ō<i+1>` and `D<i+1>`.
      const split = cfg.din != null;
      cfg.data.forEach((p, i) => {
        const names = split ? [`O\u0304${i + 1}`] : [`Q${i}`, `DQ${i}`];
        assert.ok(
          names.includes(pinName.get(p)),
          `${def.id} data[${i}] → ${names.join("/")} (got ${pinName.get(p)})`,
        );
      });
      if (split) {
        assert.equal(cfg.din.length, cfg.width, `${def.id} data-input width`);
        assert.ok(cfg.weN != null, `${def.id}: data inputs need a WE`);
        cfg.din.forEach((p, i) => {
          assert.equal(pinRole.get(p), "input", `${def.id} data-in pin ${p}`);
          assert.equal(pinName.get(p), `D${i + 1}`, `${def.id} din[${i}]`);
        });
      }
      for (const p of [cfg.ceN, cfg.oeN, cfg.weN, cfg.ce2].filter(
        (x) => x != null,
      )) {
        assert.equal(pinRole.get(p), "input", `${def.id} control pin ${p}`);
      }
      // A writable part (has WE) uses bidirectional `io` data pins; a read-only
      // ROM (no WE) drives output-only data pins — and so does a writable part
      // whose data goes in on pins of its own.
      const dataRole = cfg.weN != null && !split ? "io" : "output";
      for (const p of cfg.data) {
        assert.equal(pinRole.get(p), dataRole, `${def.id} data pin ${p}`);
      }
      // Deselected (every input floats HIGH) → the whole data bus is high-Z.
      const off = memoryOutputs(def, inputLevels(def, new Map()), null);
      assert.deepEqual(
        [...off.keys()].sort((a, b) => a - b),
        [...cfg.data].sort((a, b) => a - b),
        `${def.id} drives exactly the data bus`,
      );
      for (const [pin, lv] of off) {
        assert.equal(lv, Z, `${def.id} data pin ${pin} floats when deselected`);
      }
    } else if (isAnalogSwitch(def)) {
      // ── Analog switch: channels between real io terminals, read from real
      //    input controls. Every io pin is a terminal of some channel, every
      //    input a control of some channel, and nothing is an output. The one
      //    other terminal a channel may have is a SUPPLY pin, on a part whose
      //    transistor sits on its own rail inside the package (the CD4007UB's
      //    pair 1: its P from VDD, its N to VSS).
      const terminals = new Set();
      const controls = new Set();
      const supply = (p) => ["vcc", "gnd"].includes(pinRole.get(p));
      for (const ch of def.logic.channels) {
        for (const p of [ch.a, ch.b]) {
          if (def.transistorArray && supply(p)) continue;
          assert.equal(pinRole.get(p), "io", `${def.id} terminal ${p}`);
          terminals.add(p);
        }
        assert.notEqual(ch.a, ch.b, `${def.id} channel joins two pins`);
        for (const p of ch.inputs) {
          assert.equal(pinRole.get(p), "input", `${def.id} control ${p}`);
          controls.add(p);
        }
        assert.equal(typeof ch.on, "function");
      }
      for (const p of ioPins) assert.ok(terminals.has(p), `${def.id} io ${p}`);
      for (const p of inputPins) {
        assert.ok(controls.has(p), `${def.id} input ${p} controls nothing`);
      }
      assert.equal(outputPins.length, 0, `${def.id} drives nothing`);
    } else if (hasLogic(def)) {
      // ── Combinational: units reference real pins; a unit may only READ an
      //    input/io pin and only DRIVE an output/io pin. Every input is used
      //    (fan-out allowed for MSI), every output driven exactly once, and
      //    every bidirectional io pin BOTH driven once AND read (the 74245).
      const usedAsInput = new Set();
      const driveCount = new Map();
      for (const unit of def.logic.units) {
        const inPins = [...unit.inputs];
        if (unit.enable != null) inPins.push(unit.enable);
        for (const p of inPins) {
          assert.ok(
            pinRole.get(p) === "input" || pinRole.get(p) === "io",
            `${def.id} reads pin ${p} (role ${pinRole.get(p)})`,
          );
          usedAsInput.add(p);
        }
        const o = unit.output;
        assert.ok(
          pinRole.get(o) === "output" || pinRole.get(o) === "io",
          `${def.id} drives pin ${o} (role ${pinRole.get(o)})`,
        );
        driveCount.set(o, (driveCount.get(o) ?? 0) + 1);
      }
      for (const p of inputPins) {
        assert.ok(usedAsInput.has(p), `${def.id} input pin ${p} unused`);
      }
      for (const p of outputPins) {
        assert.equal(
          driveCount.get(p),
          1,
          `${def.id} output pin ${p} driven once`,
        );
      }
      for (const p of ioPins) {
        assert.equal(driveCount.get(p), 1, `${def.id} io pin ${p} driven once`);
        assert.ok(usedAsInput.has(p), `${def.id} io pin ${p} not read`);
      }
    } else {
      // ── Sequential: a pure state0/step/outputs block. Its initial outputs
      //    cover every output-role pin and may ALSO drive bidirectional `io`
      //    pins (the W65C21/W65C22 data bus + I/O ports); nothing else.
      assert.ok(isSequential(def), `${def.id} sequential`);
      assert.equal(typeof def.logic.state0, "function");
      assert.equal(typeof def.logic.step, "function");
      assert.equal(typeof def.logic.outputs, "function");
      const out = outputsOf(
        def,
        initialState(def),
        inputLevels(def, new Map()),
      );
      const driven = new Set(out.keys());
      for (const p of outputPins) {
        assert.ok(driven.has(p), `${def.id} output pin ${p} not driven`);
      }
      for (const pin of out.keys()) {
        const r = pinRole.get(pin);
        assert.ok(
          r === "output" || r === "io",
          `${def.id} drives pin ${pin} (role ${r})`,
        );
      }
    }

    // ── Pin groups (Feature 130 bus taps, optional): each group names a
    //    non-empty run of REAL pins, a valid direction, and no pin is claimed
    //    by two groups (they name disjoint functional runs).
    if (def.pinGroups) {
      const claimed = new Set();
      for (const g of def.pinGroups) {
        assert.ok(g.name && g.name.length > 0, `${def.id} group name`);
        assert.ok(
          ["in", "out", "io"].includes(g.dir),
          `${def.id} group ${g.name} dir ${g.dir}`,
        );
        assert.ok(g.pins.length > 0, `${def.id} group ${g.name} empty`);
        for (const pin of g.pins) {
          assert.ok(pinRole.has(pin), `${def.id} group ${g.name} pin ${pin}`);
          assert.ok(!claimed.has(pin), `${def.id} pin ${pin} in two groups`);
          claimed.add(pin);
        }
      }
    }
  });
}

// ── The memory chip param whitelist ────────────────────────────────────────
//
// `normalizeParams` is the choke point every document goes through on load and
// on every `DeskDoc.toJSON()` round trip, so anything it does not name is
// silently dropped — which is exactly how a new field goes missing without a
// single test failing.

const GUID = "11111111-2222-3333-4444-555555555555";
const romParams = (storage) => chipDef("rom-8k").normalizeParams({ storage });

test("a ROM's storage keeps its guid, source file, and edited mark", () => {
  assert.deepEqual(romParams({ guid: GUID }), { storage: { guid: GUID } });
  assert.deepEqual(
    romParams({ guid: GUID, source: "/roms/blink.bin", edited: true }),
    { storage: { guid: GUID, source: "/roms/blink.bin", edited: true } },
  );
});

test("a ROM's storage drops anything else it is handed", () => {
  // A malformed guid takes the whole reference with it — without one there is
  // no backing file for the rest to describe.
  assert.deepEqual(romParams({ guid: "nope", source: "/roms/x.bin" }), {});
  // Non-strings, blanks, and a non-`true` mark are not values.
  assert.deepEqual(romParams({ guid: GUID, source: 42 }), {
    storage: { guid: GUID },
  });
  assert.deepEqual(romParams({ guid: GUID, source: "" }), {
    storage: { guid: GUID },
  });
  assert.deepEqual(romParams({ guid: GUID, edited: "yes" }), {
    storage: { guid: GUID },
  });
  // And a field nobody declared never reaches a saved document.
  assert.deepEqual(romParams({ guid: GUID, mystery: 1 }), {
    storage: { guid: GUID },
  });
});

test("a ROM's source is capped, so no document can carry an essay", () => {
  const long = "/roms/" + "x".repeat(4000);
  const { storage } = romParams({ guid: GUID, source: long });
  assert.equal(storage.source.length, 1024);
});

test("a chip with no source round-trips byte-identical", () => {
  // The omit-when-empty rule the project's one dirty test depends on: an
  // absent field must not normalize into a present-but-empty one, or every
  // load would look like an edit.
  const params = romParams({ guid: GUID });
  assert.deepEqual(chipDef("rom-8k").normalizeParams(params), params);
  assert.equal("source" in params.storage, false);
  assert.equal("edited" in params.storage, false);
});
