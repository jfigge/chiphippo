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

// Feature 170 engine fixtures: memory chips through the pure two-phase engine.
// Circuits are built in code (board + PSU + memory + wires); the byte image is
// passed in as a pure input and reported writes are applied by the harness the
// way SimController does. Covers async ROM read, tri-state on deselect, the
// write→read round-trip, two memories sharing a data bus (Z resolves), and
// engine PURITY (the image is never mutated inside settle/tick).

import test from "node:test";
import assert from "node:assert/strict";

import { H, L, Z } from "../sim/levels.js";
import { settle, tick as engineTick } from "../sim/engine.js";
import { ENGINES } from "../sim/engines.js";
import { buildNetlist } from "../sim/netlist.js";
import { partPinHoles } from "../model/occupancy.js";
import { holesOfNode, nodeOf } from "../model/breadboard.js";

// ── Fixture builders (shared shape with engine-seq.test.js) ───────────────────

let wireSeq = 0;
const wire = (from, to) => ({ id: `w${++wireSeq}`, from, to, color: "black" });

const board = { id: "bb1", type: "pins-full", x: 0, y: 4 };
const railTop = { id: "bb2", type: "rail-full", x: 0, y: 0 };
const railBottom = { id: "bb3", type: "rail-full", x: 0, y: 18 };
const boards = [board, railTop, railBottom];

const psu = (id, x, volts = 5) => ({
  id,
  kind: "psu",
  ref: "psu",
  x,
  y: 0,
  params: { volts },
});
const chip = (id, ref, anchor) => ({
  id,
  kind: "chip",
  ref,
  board: "bb1",
  anchor,
  params: {},
});

function holesOf(ref, anchor) {
  const m = new Map();
  for (const { pin, hole } of partPinHoles(ref, anchor)) m.set(pin, hole);
  return m;
}
const mates = (hole) =>
  holesOfNode("pins-full", nodeOf("pins-full", hole)).filter((h) => h !== hole);
/** A free hole address on the strip of pin `pin`. */
const strip = (holes, pin, i = 0) => `bb1.${mates(holes.get(pin))[i]}`;

const HI = (k) => `bb2.+${k}`;
const LO = (k) => `bb3.-${k}`;

const power = (psuId, holes, vccPin, gndPin) => [
  wire(`${psuId}.+`, HI(1)),
  wire(`${psuId}.-`, LO(1)),
  wire(strip(holes, vccPin, 0), HI(2)),
  wire(strip(holes, gndPin, 0), LO(2)),
];

/** Tie each pin high/low per bit `i` of `value` (LSB first), on distinct rail holes. */
const driveBits = (holes, pins, value, k0) =>
  pins.map((pin, i) =>
    wire(strip(holes, pin, 0), (value >> i) & 1 ? HI(k0 + i) : LO(k0 + i)),
  );
const tieLow = (holes, pin, k) => wire(strip(holes, pin, 0), LO(k));
const tieHigh = (holes, pin, k) => wire(strip(holes, pin, 0), HI(k));

// The generic 8K×8 parts share one pin layout.
const ADDR = [1, 2, 3, 4, 5, 6, 7, 8, 21, 22, 23, 24, 25]; // A0…A12
const DATA = [9, 10, 11, 12, 13, 17, 18, 19]; // DQ0…DQ7
const CE = 26;
const OE = 27;
const WE = 20; // ram-8k only
const VCC = 28;
const GND = 14;

const ramp8k = () => {
  const a = new Uint8Array(8192);
  for (let i = 0; i < a.length; i++) a[i] = i & 0xff;
  return a;
};

/** A stepping harness that threads images and applies reported writes (SimController-style). */
class MemHarness {
  constructor(doc, images) {
    this.doc = doc;
    this.netlist = buildNetlist(doc);
    this.warm = new Map();
    this.state = new Map();
    this.prev = new Map();
    this.phase = new Map();
    this.images = images ?? new Map();
  }
  tick() {
    const r = engineTick({
      document: this.doc,
      netlist: this.netlist,
      warmStart: this.warm,
      state: this.state,
      prevPinLevels: this.prev,
      clockPhase: this.phase,
      images: this.images,
    });
    this.warm = r.netLevels;
    this.state = r.state;
    this.prev = r.pinLevels;
    this.last = r;
    for (const { compId, addr, value } of r.memWrites) {
      const img = this.images.get(compId);
      if (img && addr >= 0 && addr < img.length) img[addr] = value;
    }
    return r;
  }
  level(addr) {
    return this.warm.get(this.netlist.netOfPoint.get(addr));
  }
  pin(holes, pin) {
    return this.level(`bb1.${holes.get(pin)}`);
  }
  /** Read the data bus of a chip back into an integer. */
  busWord(holes, pins = DATA) {
    return pins.reduce(
      (n, pin, i) => n + (this.pin(holes, pin) === H ? 1 << i : 0),
      0,
    );
  }
}

// ── Async ROM read ────────────────────────────────────────────────────────────

test("a powered, selected rom-8k drives the addressed byte onto its data pins", () => {
  const h = holesOf("rom-8k", "e10");
  const doc = {
    boards,
    components: [psu("psu1", 80), chip("c1", "rom-8k", "e10")],
    wires: [
      ...power("psu1", h, VCC, GND),
      ...driveBits(h, ADDR, 5, 10), // address 5 → ramp byte 5
      tieLow(h, CE, 40), // CE̅ low → selected
      tieLow(h, OE, 41), // OE̅ low → output enabled
    ],
  };
  const bench = new MemHarness(doc, new Map([["c1", ramp8k()]]));
  bench.tick();
  assert.equal(bench.busWord(h), 5, "data bus presents image[5] = 5");
});

test("a rom-8k floats its data bus (high-Z) when CE̅ is deasserted", () => {
  const h = holesOf("rom-8k", "e10");
  const doc = {
    boards,
    components: [psu("psu1", 80), chip("c1", "rom-8k", "e10")],
    wires: [
      ...power("psu1", h, VCC, GND),
      ...driveBits(h, ADDR, 5, 10),
      tieHigh(h, CE, 40), // CE̅ high → deselected
      tieLow(h, OE, 41),
    ],
  };
  const bench = new MemHarness(doc, new Map([["c1", ramp8k()]]));
  bench.tick();
  for (const p of DATA) assert.equal(bench.pin(h, p), Z, `DQ pin ${p} floats`);
});

// ── SRAM write → read round-trip ──────────────────────────────────────────────

test("a ram-8k WE̅-low cycle writes the bus byte; the next read returns it", () => {
  const h = holesOf("ram-8k", "e10");
  const image = new Uint8Array(8192);
  const images = new Map([["c1", image]]);

  // Write phase: an external source drives 0xA5 on the bus at address 5, CE̅·WE̅
  // low. The RAM releases the bus (Z) so the writer wins; the engine reports the
  // write and the harness applies it.
  const writeDoc = {
    boards,
    components: [psu("psu1", 80), chip("c1", "ram-8k", "e10")],
    wires: [
      ...power("psu1", h, VCC, GND),
      ...driveBits(h, ADDR, 5, 10),
      ...driveBits(h, DATA, 0xa5, 30),
      tieLow(h, CE, 44),
      tieLow(h, WE, 45),
      tieHigh(h, OE, 46), // output disabled during the write
    ],
  };
  const writeBench = new MemHarness(writeDoc, images);
  writeBench.tick();
  assert.deepEqual(
    writeBench.last.memWrites,
    [{ compId: "c1", addr: 5, value: 0xa5 }],
    "the write is reported",
  );
  assert.equal(image[5], 0xa5, "and applied to the image");

  // Read phase (same image, no external bus driver): CE̅·OE̅ low, WE̅ high.
  const readDoc = {
    boards,
    components: [psu("psu1", 80), chip("c1", "ram-8k", "e10")],
    wires: [
      ...power("psu1", h, VCC, GND),
      ...driveBits(h, ADDR, 5, 10),
      tieLow(h, CE, 44),
      tieLow(h, OE, 45),
      tieHigh(h, WE, 46),
    ],
  };
  const readBench = new MemHarness(readDoc, images);
  readBench.tick();
  assert.equal(readBench.busWord(h), 0xa5, "read back the written byte");
});

// ── Two memories, one shared data bus ─────────────────────────────────────────

test("two memories share a data bus — the deselected one floats, no conflict", () => {
  const h1 = holesOf("ram-8k", "e10");
  const h2 = holesOf("ram-8k", "e30");
  const img1 = new Uint8Array(8192);
  img1[0] = 0x3c;
  const images = new Map([
    ["c1", img1],
    ["c2", new Uint8Array(8192)],
  ]);
  const doc = {
    boards,
    components: [
      psu("psu1", 80),
      chip("c1", "ram-8k", "e10"),
      chip("c2", "ram-8k", "e30"),
    ],
    wires: [
      ...power("psu1", h1, VCC, GND),
      ...power("psu1", h2, VCC, GND),
      // Shared data bus: DQk of c1 ↔ DQk of c2.
      ...DATA.map((p) => wire(strip(h1, p, 0), strip(h2, p, 1))),
      // Address 0 on both; c1 enabled for read, c2 deselected.
      ...driveBits(h1, ADDR, 0, 10),
      ...driveBits(h2, ADDR, 0, 10),
      tieLow(h1, CE, 44),
      tieLow(h1, OE, 45),
      tieHigh(h1, WE, 46),
      tieHigh(h2, CE, 47), // c2 deselected → its data pins float
    ],
  };
  const bench = new MemHarness(doc, images);
  bench.tick();
  assert.equal(
    bench.busWord(h1),
    0x3c,
    "c1 drives image[0] onto the shared bus",
  );
  assert.ok(
    !bench.last.warnings.some(
      (w) => w.type === "conflict" || w.type === "short",
    ),
    "no bus conflict — the idle memory tri-states",
  );
});

// ── The 74LS189: separate data inputs, complemented outputs, no OE ────────────

// Fairchild's function table, the three rows of it: CS L · WE L writes (outputs
// high impedance), CS L · WE H reads the COMPLEMENT of the stored word, CS H
// inhibits (high impedance).
const LS189 = {
  addr: [1, 15, 14, 13], // A0…A3
  din: [4, 6, 10, 12], // D1…D4
  out: [5, 7, 9, 11], // Ō1…Ō4
  cs: 2,
  we: 3,
  vcc: 16,
  gnd: 8,
};

/** A 74LS189 at address `addr` with `data` on its inputs and CS/WE tied. */
function ls189Doc({ addr, data, cs, we, volts = 5 }) {
  const h = holesOf("74LS189", "e10");
  const tie = (pin, high, k) => (high ? tieHigh(h, pin, k) : tieLow(h, pin, k));
  return {
    h,
    doc: {
      boards,
      components: [psu("psu1", 80, volts), chip("c1", "74LS189", "e10")],
      wires: [
        ...power("psu1", h, LS189.vcc, LS189.gnd),
        ...driveBits(h, LS189.addr, addr, 10),
        ...driveBits(h, LS189.din, data, 20),
        tie(LS189.cs, cs, 30),
        tie(LS189.we, we, 31),
      ],
    },
  };
}

test("a 74LS189 writes the word on its data INPUTS and reads it back complemented", () => {
  const image = new Uint8Array(16);
  const images = new Map([["c1", image]]);

  // Write 0b1010 at address 9: CS and WE low. The outputs are high impedance.
  const w = ls189Doc({ addr: 9, data: 0b1010, cs: false, we: false });
  const writing = new MemHarness(w.doc, images);
  writing.tick();
  assert.deepEqual(
    writing.last.memWrites,
    [{ compId: "c1", addr: 9, value: 0b1010 }],
    "the write reports the data inputs' word",
  );
  assert.equal(image[9], 0b1010, "stored as written, not complemented");
  for (const p of LS189.out) {
    assert.equal(
      writing.pin(w.h, p),
      Z,
      `output pin ${p} floats while writing`,
    );
  }

  // Read it: CS low, WE high. Whatever is on the data inputs now is ignored.
  const r = ls189Doc({ addr: 9, data: 0b0110, cs: false, we: true });
  const reading = new MemHarness(r.doc, images);
  reading.tick();
  assert.deepEqual(reading.last.memWrites, [], "a read writes nothing");
  assert.equal(
    reading.busWord(r.h, LS189.out),
    0b0101,
    "the outputs are the complement of the stored word",
  );
  assert.equal(image[9], 0b1010, "and the word is still there");

  // Another address was never written: zero, so it reads all HIGH.
  const other = ls189Doc({ addr: 3, data: 0, cs: false, we: true });
  const elsewhere = new MemHarness(other.doc, images);
  elsewhere.tick();
  assert.equal(elsewhere.busWord(other.h, LS189.out), 0b1111);
});

test("a 74LS189 with CS high is inhibited: no write, and its outputs float", () => {
  const image = new Uint8Array(16);
  // CS high with WE LOW too — the row a write must not slip through.
  const d = ls189Doc({ addr: 9, data: 0b1111, cs: true, we: false });
  const bench = new MemHarness(d.doc, new Map([["c1", image]]));
  bench.tick();
  assert.deepEqual(bench.last.memWrites, [], "deselected: nothing written");
  assert.deepEqual([...image], Array(16).fill(0));
  for (const p of LS189.out) {
    assert.equal(bench.pin(d.h, p), Z, `output pin ${p} floats`);
  }
});

test("two 74LS189s share an output bus on their chip selects, without a fight", () => {
  const h1 = holesOf("74LS189", "e10");
  const h2 = holesOf("74LS189", "e30");
  const img1 = new Uint8Array(16);
  img1[2] = 0b0011;
  const img2 = new Uint8Array(16);
  img2[2] = 0b1100;
  const doc = {
    boards,
    components: [
      psu("psu1", 80),
      chip("c1", "74LS189", "e10"),
      chip("c2", "74LS189", "e30"),
    ],
    wires: [
      ...power("psu1", h1, LS189.vcc, LS189.gnd),
      wire(strip(h2, LS189.vcc, 0), HI(3)),
      wire(strip(h2, LS189.gnd, 0), LO(3)),
      ...LS189.out.map((p) => wire(strip(h1, p, 0), strip(h2, p, 0))),
      ...driveBits(h1, LS189.addr, 2, 10),
      ...driveBits(h2, LS189.addr, 2, 20),
      tieLow(h1, LS189.cs, 30), // c1 selected…
      tieHigh(h1, LS189.we, 31),
      tieHigh(h2, LS189.cs, 32), // …c2 inhibited
      tieHigh(h2, LS189.we, 33),
    ],
  };
  const bench = new MemHarness(
    doc,
    new Map([
      ["c1", img1],
      ["c2", img2],
    ]),
  );
  bench.tick();
  assert.equal(bench.busWord(h1, LS189.out), 0b1100, "c1's word, complemented");
  assert.ok(
    !bench.last.warnings.some(
      (w) => w.type === "conflict" || w.type === "short",
    ),
    "no conflict — the inhibited one is high impedance",
  );
});

test("a 74LS189 is a 74LS part: 9 V on its supply damages it", () => {
  const d = ls189Doc({ addr: 0, data: 0, cs: false, we: true, volts: 9 });
  const bench = new MemHarness(d.doc, new Map([["c1", new Uint8Array(16)]]));
  bench.tick();
  assert.equal(bench.last.chipStatus.get("c1").status, "damaged");
});

test("a 74LS189 writes, reads complemented and inhibits under Spice Lite too", () => {
  const image = new Uint8Array(16);
  const images = new Map([["c1", image]]);
  const spiceTick = ({ doc, h }) => {
    const netlist = buildNetlist(doc);
    const r = ENGINES.spice.tick({
      document: doc,
      netlist,
      warmStart: new Map(),
      state: new Map(),
      prevPinLevels: new Map(),
      signalLevels: new Map(),
      images,
      now: 0,
      spice: { config: { enabled: true }, analog: null },
    });
    for (const w of r.memWrites) image[w.addr] = w.value;
    const outs = LS189.out.map((p) =>
      r.netLevels.get(netlist.netOfPoint.get(`bb1.${h.get(p)}`)),
    );
    return { r, outs };
  };
  const wrote = spiceTick(ls189Doc({ addr: 9, data: 0b1010, cs: false, we: false })); // prettier-ignore
  assert.deepEqual(wrote.r.memWrites, [{ compId: "c1", addr: 9, value: 10 }]);
  assert.deepEqual(wrote.outs, [Z, Z, Z, Z], "high impedance while writing");
  const read = spiceTick(ls189Doc({ addr: 9, data: 0, cs: false, we: true }));
  assert.deepEqual(read.outs, [H, L, H, L], "0b1010 stored reads 0b0101");
  assert.equal(read.r.chipStatus.get("c1").status, "ok");
  const off = spiceTick(ls189Doc({ addr: 9, data: 0, cs: true, we: true }));
  assert.deepEqual(off.outs, [Z, Z, Z, Z], "inhibited");
});

// ── Engine purity ─────────────────────────────────────────────────────────────

test("settle and tick never mutate the byte image (writes are reported, not applied)", () => {
  const h = holesOf("ram-8k", "e10");
  const image = new Uint8Array(8192); // all zero
  const before = Uint8Array.from(image);
  const doc = {
    boards,
    components: [psu("psu1", 80), chip("c1", "ram-8k", "e10")],
    wires: [
      ...power("psu1", h, VCC, GND),
      ...driveBits(h, ADDR, 7, 10),
      ...driveBits(h, DATA, 0xff, 30), // a full write pending
      tieLow(h, CE, 44),
      tieLow(h, WE, 45),
    ],
  };
  const netlist = buildNetlist(doc);
  const images = new Map([["c1", image]]);

  settle({ document: doc, netlist, images });
  assert.deepEqual([...image], [...before], "settle mutates nothing");

  const r = engineTick({ document: doc, netlist, images });
  assert.deepEqual([...image], [...before], "tick mutates nothing");
  assert.ok(
    r.memWrites.length > 0,
    "but tick REPORTS the write for the caller",
  );
  assert.equal(r.memWrites[0].value, 0xff);
});
