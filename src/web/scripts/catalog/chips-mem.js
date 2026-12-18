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

// chips-mem.js — the memory wave (Feature 170): address-indexed ROM / SRAM /
// EEPROM on the wide DIP packages (DIP-24…40). Behavior is DATA over the ONE
// `memUnit` builder in sim/sequential.js — no per-chip evaluator code. Reads
// are combinational (the addressed word drives the data pins, or Z when
// deselected); writes are REPORTED by the engine and applied by the renderer's
// SimController, which owns the run-volatile byte image (Feature 180 makes it
// file-backed behind the same contract).
//
// Data pins carry the `io` role for writable parts (SRAM/EEPROM) and `output`
// for the read-only EPROM. A part's address/data buses are exposed as Feature
// 130 `pinGroups` so a whole bus wires in one gesture.
//
// These are 600-mil packages (footprints.js `body: 600`), and a part placed now
// seats at that true width: rows d and h, six pitches across, its body over rows
// e–g. One saved before wide seating keeps the e/f seat it was given.
//
// The one exception to all three paragraphs is the 74LS189, the small TTL RAM:
// a 300-mil DIP-16 whose data goes IN on pins of its own (`din`) and comes out
// COMPLEMENTED (`invert`) on output-only pins, with no OE pin at all. It is
// still nothing but `memUnit` data. It is also the one memory with a FAMILY
// (`family: "74LS"`, stated on the def since catalog/index.js stamps none on
// this module): it is an LS part, so it takes the LS output stage and input
// clamps under Spice Lite and leaves a CD4000-only tray with the other 74LS
// parts.

import { memUnit } from "../sim/sequential.js";
import { input, output, io, nc, gnd, vcc } from "./pin-builders.js";

/** A byte ramp (address N → byte N mod 256) — a satisfying out-of-the-box ROM demo. */
const rampBytes = (size) => {
  const a = new Uint8Array(size);
  for (let i = 0; i < size; i++) a[i] = i & 0xff;
  return a;
};

export const CHIPS_MEM = Object.freeze([
  // ── Generic teaching parts (clean logical pinouts) ──────────────────────────
  {
    id: "rom-8k",
    title: "8K×8 ROM",
    blurb:
      "Generic asynchronous 8K×8 read-only memory: drive the 13 address lines " +
      "and the addressed byte appears on the data pins while CE and OE are low; " +
      "the data pins float (high-Z) when deselected. Seeded with a byte ramp.",
    group: "Memory",
    package: "DIP-28",
    pins: [
      input(1, "A0"),
      input(2, "A1"),
      input(3, "A2"),
      input(4, "A3"),
      input(5, "A4"),
      input(6, "A5"),
      input(7, "A6"),
      input(8, "A7"),
      output(9, "Q0"),
      output(10, "Q1"),
      output(11, "Q2"),
      output(12, "Q3"),
      output(13, "Q4"),
      gnd(14),
      nc(15),
      nc(16),
      output(17, "Q5"),
      output(18, "Q6"),
      output(19, "Q7"),
      nc(20),
      input(21, "A8"),
      input(22, "A9"),
      input(23, "A10"),
      input(24, "A11"),
      input(25, "A12"),
      input(26, "CE"),
      input(27, "OE"),
      vcc(28),
    ],
    logic: memUnit({
      size: 8192,
      width: 8,
      addr: [1, 2, 3, 4, 5, 6, 7, 8, 21, 22, 23, 24, 25],
      data: [9, 10, 11, 12, 13, 17, 18, 19],
      ceN: 26,
      oeN: 27,
      initial: rampBytes,
    }),
    pinGroups: [
      {
        name: "A",
        pins: [1, 2, 3, 4, 5, 6, 7, 8, 21, 22, 23, 24, 25],
        dir: "in",
      },
      { name: "Q", pins: [9, 10, 11, 12, 13, 17, 18, 19], dir: "out" },
    ],
  },
  {
    id: "ram-8k",
    title: "8K×8 SRAM",
    blurb:
      "Generic asynchronous 8K×8 static RAM: while CE is low a low OE reads the " +
      "addressed byte onto the data pins, and a low WE writes the data present " +
      "on them. Data pins float (high-Z) when deselected. Contents reset on Run.",
    group: "Memory",
    package: "DIP-28",
    pins: [
      input(1, "A0"),
      input(2, "A1"),
      input(3, "A2"),
      input(4, "A3"),
      input(5, "A4"),
      input(6, "A5"),
      input(7, "A6"),
      input(8, "A7"),
      io(9, "DQ0"),
      io(10, "DQ1"),
      io(11, "DQ2"),
      io(12, "DQ3"),
      io(13, "DQ4"),
      gnd(14),
      nc(15),
      nc(16),
      io(17, "DQ5"),
      io(18, "DQ6"),
      io(19, "DQ7"),
      input(20, "WE"),
      input(21, "A8"),
      input(22, "A9"),
      input(23, "A10"),
      input(24, "A11"),
      input(25, "A12"),
      input(26, "CE"),
      input(27, "OE"),
      vcc(28),
    ],
    logic: memUnit({
      size: 8192,
      width: 8,
      addr: [1, 2, 3, 4, 5, 6, 7, 8, 21, 22, 23, 24, 25],
      data: [9, 10, 11, 12, 13, 17, 18, 19],
      ceN: 26,
      oeN: 27,
      weN: 20,
      volatile: true, // SRAM — lost at power-off, never file-backed
    }),
    pinGroups: [
      {
        name: "A",
        pins: [1, 2, 3, 4, 5, 6, 7, 8, 21, 22, 23, 24, 25],
        dir: "in",
      },
      { name: "DQ", pins: [9, 10, 11, 12, 13, 17, 18, 19], dir: "io" },
    ],
  },
  // ── Real parts (datasheet-exact pinouts) ────────────────────────────────────
  {
    // Fairchild's 54S/74S189 · 54LS/74LS189 sheet (the TTL data book's pages
    // 4-277…279, the file app/datasheets/sources.js fetches): its connection
    // diagram "Pinout A" and its pin names, less the bar on the active-LOW CS
    // and WE as everywhere else here. Its function table is the whole part —
    // CS L · WE L writes (outputs high impedance), CS L · WE H reads the
    // COMPLEMENT of the stored word, CS H inhibits (high impedance) — and is
    // what `din`/`invert` and the missing `oeN` say to `memUnit`.
    id: "74LS189",
    family: "74LS",
    title: "16×4 static RAM, inverting tri-state",
    blurb:
      "64-bit RAM, 16 words of 4 bits, with separate data inputs (D1–D4) and " +
      "inverting 3-state outputs (Ō1–Ō4): while CS is low a low WE writes the " +
      "word on the data inputs, and a high WE reads the addressed word out " +
      "COMPLEMENTED. The outputs float (high-Z) while writing or deselected. " +
      "Contents reset on Run.",
    group: "Memory",
    package: "DIP-16",
    pins: [
      input(1, "A0"),
      input(2, "CS"),
      input(3, "WE"),
      input(4, "D1"),
      output(5, "Ō1"),
      input(6, "D2"),
      output(7, "Ō2"),
      gnd(8),
      output(9, "Ō3"),
      input(10, "D3"),
      output(11, "Ō4"),
      input(12, "D4"),
      input(13, "A3"),
      input(14, "A2"),
      input(15, "A1"),
      vcc(16),
    ],
    logic: memUnit({
      size: 16,
      width: 4,
      // LSB-first: A0 is pin 1, A1–A3 run UP the other side from pin 15.
      addr: [1, 15, 14, 13],
      data: [5, 7, 9, 11], // Ō1…Ō4 — driven, never read
      din: [4, 6, 10, 12], // D1…D4
      ceN: 2,
      weN: 3,
      invert: true,
      volatile: true, // SRAM — lost at power-off, never file-backed
    }),
    pinGroups: [
      { name: "A", pins: [1, 15, 14, 13], dir: "in" },
      { name: "D", pins: [4, 6, 10, 12], dir: "in" },
      { name: "O", pins: [5, 7, 9, 11], dir: "out" },
    ],
  },
  {
    id: "28C16",
    title: "2K×8 EEPROM",
    blurb:
      "2K×8 parallel EEPROM (28C16 shape): asynchronous read on CE·OE low; a " +
      "CE·WE-low cycle writes the byte on the data pins. Programming timing and " +
      "the internal write cycle are not modelled — the write is immediate.",
    group: "Memory",
    package: "DIP-24",
    pins: [
      input(1, "A7"),
      input(2, "A6"),
      input(3, "A5"),
      input(4, "A4"),
      input(5, "A3"),
      input(6, "A2"),
      input(7, "A1"),
      input(8, "A0"),
      io(9, "DQ0"),
      io(10, "DQ1"),
      io(11, "DQ2"),
      gnd(12),
      io(13, "DQ3"),
      io(14, "DQ4"),
      io(15, "DQ5"),
      io(16, "DQ6"),
      io(17, "DQ7"),
      input(18, "CE"),
      input(19, "A10"),
      input(20, "OE"),
      input(21, "WE"),
      input(22, "A9"),
      input(23, "A8"),
      vcc(24),
    ],
    logic: memUnit({
      size: 2048,
      width: 8,
      // LSB-first: A0..A10. Pins 23/22/19 carry A8/A9/A10 on the real AT28C16
      // (pin 19 = A10, pin 23 = A8) — NOT in ascending pin order.
      addr: [8, 7, 6, 5, 4, 3, 2, 1, 23, 22, 19],
      data: [9, 10, 11, 13, 14, 15, 16, 17],
      ceN: 18,
      oeN: 20,
      weN: 21,
    }),
    pinGroups: [
      { name: "A", pins: [8, 7, 6, 5, 4, 3, 2, 1, 23, 22, 19], dir: "in" },
      { name: "DQ", pins: [9, 10, 11, 13, 14, 15, 16, 17], dir: "io" },
    ],
  },
  {
    id: "HM62256",
    title: "32K×8 static RAM",
    blurb:
      "Hitachi HM62256-family 32K×8 low-power SRAM (600-mil DIP-28): CE·OE low " +
      "reads the addressed byte, CE·WE low writes the data-bus byte; data pins " +
      "float when deselected. Contents reset on Run.",
    group: "Memory",
    package: "DIP-28",
    pins: [
      input(1, "A14"),
      input(2, "A12"),
      input(3, "A7"),
      input(4, "A6"),
      input(5, "A5"),
      input(6, "A4"),
      input(7, "A3"),
      input(8, "A2"),
      input(9, "A1"),
      input(10, "A0"),
      io(11, "DQ0"),
      io(12, "DQ1"),
      io(13, "DQ2"),
      gnd(14),
      io(15, "DQ3"),
      io(16, "DQ4"),
      io(17, "DQ5"),
      io(18, "DQ6"),
      io(19, "DQ7"),
      input(20, "CE"),
      input(21, "A10"),
      input(22, "OE"),
      input(23, "A11"),
      input(24, "A9"),
      input(25, "A8"),
      input(26, "A13"),
      input(27, "WE"),
      vcc(28),
    ],
    logic: memUnit({
      size: 32768,
      width: 8,
      addr: [10, 9, 8, 7, 6, 5, 4, 3, 25, 24, 21, 23, 2, 26, 1],
      data: [11, 12, 13, 15, 16, 17, 18, 19],
      ceN: 20,
      oeN: 22,
      weN: 27,
      volatile: true, // SRAM — lost at power-off, never file-backed
    }),
    pinGroups: [
      {
        name: "A",
        pins: [10, 9, 8, 7, 6, 5, 4, 3, 25, 24, 21, 23, 2, 26, 1],
        dir: "in",
      },
      { name: "DQ", pins: [11, 12, 13, 15, 16, 17, 18, 19], dir: "io" },
    ],
  },
  {
    id: "AT28C256",
    title: "32K×8 EEPROM",
    blurb:
      "Atmel AT28C256 32K×8 parallel EEPROM (600-mil DIP-28) — pin-for-pin the " +
      "62256 SRAM above, which is why one socket takes either: CE·OE low reads " +
      "the addressed byte, data pins float when deselected. Non-volatile, so " +
      "the circuit never writes it — program it from a .bin with the external " +
      "programmer and tie WE high, as a real board does.",
    group: "Memory",
    package: "DIP-28",
    pins: [
      input(1, "A14"),
      input(2, "A12"),
      input(3, "A7"),
      input(4, "A6"),
      input(5, "A5"),
      input(6, "A4"),
      input(7, "A3"),
      input(8, "A2"),
      input(9, "A1"),
      input(10, "A0"),
      io(11, "DQ0"),
      io(12, "DQ1"),
      io(13, "DQ2"),
      gnd(14),
      io(15, "DQ3"),
      io(16, "DQ4"),
      io(17, "DQ5"),
      io(18, "DQ6"),
      io(19, "DQ7"),
      input(20, "CE"),
      input(21, "A10"),
      input(22, "OE"),
      input(23, "A11"),
      input(24, "A9"),
      input(25, "A8"),
      input(26, "A13"),
      input(27, "WE"),
      vcc(28),
    ],
    logic: memUnit({
      size: 32768,
      width: 8,
      addr: [10, 9, 8, 7, 6, 5, 4, 3, 25, 24, 21, 23, 2, 26, 1],
      data: [11, 12, 13, 15, 16, 17, 18, 19],
      ceN: 20,
      oeN: 22,
      weN: 27,
      // No `volatile` flag: an EEPROM keeps its bytes, so it is file-backed and
      // the SimController drops every write the engine reports for it.
    }),
    pinGroups: [
      {
        name: "A",
        pins: [10, 9, 8, 7, 6, 5, 4, 3, 25, 24, 21, 23, 2, 26, 1],
        dir: "in",
      },
      { name: "DQ", pins: [11, 12, 13, 15, 16, 17, 18, 19], dir: "io" },
    ],
  },
  {
    id: "AS6C1024",
    title: "128K×8 static RAM",
    blurb:
      "Alliance AS6C1024-family 128K×8 low-power SRAM (600-mil DIP-32): two " +
      "chip-enables (CE active-low AND CE2 active-high) gate the part; CE·OE " +
      "read, CE·WE write. Data pins float when deselected. Contents reset on Run.",
    group: "Memory",
    package: "DIP-32",
    pins: [
      nc(1),
      input(2, "A16"),
      input(3, "A14"),
      input(4, "A12"),
      input(5, "A7"),
      input(6, "A6"),
      input(7, "A5"),
      input(8, "A4"),
      input(9, "A3"),
      input(10, "A2"),
      input(11, "A1"),
      input(12, "A0"),
      io(13, "DQ0"),
      io(14, "DQ1"),
      io(15, "DQ2"),
      gnd(16, "VSS"),
      io(17, "DQ3"),
      io(18, "DQ4"),
      io(19, "DQ5"),
      io(20, "DQ6"),
      io(21, "DQ7"),
      input(22, "CE"),
      input(23, "A10"),
      input(24, "OE"),
      input(25, "A11"),
      input(26, "A9"),
      input(27, "A8"),
      input(28, "A13"),
      input(29, "WE"),
      input(30, "CE2"),
      input(31, "A15"),
      vcc(32),
    ],
    logic: memUnit({
      size: 131072,
      width: 8,
      addr: [12, 11, 10, 9, 8, 7, 6, 5, 27, 26, 23, 25, 4, 28, 3, 31, 2],
      data: [13, 14, 15, 17, 18, 19, 20, 21],
      ceN: 22,
      oeN: 24,
      weN: 29,
      ce2: 30,
      volatile: true, // SRAM — lost at power-off, never file-backed
    }),
    pinGroups: [
      {
        name: "A",
        pins: [12, 11, 10, 9, 8, 7, 6, 5, 27, 26, 23, 25, 4, 28, 3, 31, 2],
        dir: "in",
      },
      { name: "DQ", pins: [13, 14, 15, 17, 18, 19, 20, 21], dir: "io" },
    ],
  },
  {
    id: "AM27C1024",
    title: "64K×16 EPROM",
    blurb:
      "AMD/ST 27C1024-family 64K×16 UV EPROM (600-mil DIP-40, read-only here): " +
      "CE·OE low presents the addressed 16-bit word on Q0–Q15, else high-Z. Two " +
      "VSS pins — both must be grounded. Reads zeros until file-backed (later).",
    group: "Memory",
    package: "DIP-40",
    pins: [
      input(1, "VPP"),
      input(2, "CE"),
      output(3, "Q15"),
      output(4, "Q14"),
      output(5, "Q13"),
      output(6, "Q12"),
      output(7, "Q11"),
      output(8, "Q10"),
      output(9, "Q9"),
      output(10, "Q8"),
      gnd(11, "VSS"),
      output(12, "Q7"),
      output(13, "Q6"),
      output(14, "Q5"),
      output(15, "Q4"),
      output(16, "Q3"),
      output(17, "Q2"),
      output(18, "Q1"),
      output(19, "Q0"),
      input(20, "OE"),
      input(21, "A0"),
      input(22, "A1"),
      input(23, "A2"),
      input(24, "A3"),
      input(25, "A4"),
      input(26, "A5"),
      input(27, "A6"),
      input(28, "A7"),
      input(29, "A8"),
      gnd(30, "VSS"),
      input(31, "A9"),
      input(32, "A10"),
      input(33, "A11"),
      input(34, "A12"),
      input(35, "A13"),
      input(36, "A14"),
      input(37, "A15"),
      nc(38),
      input(39, "P"),
      vcc(40),
    ],
    logic: memUnit({
      size: 65536,
      width: 16,
      addr: [21, 22, 23, 24, 25, 26, 27, 28, 29, 31, 32, 33, 34, 35, 36, 37],
      data: [19, 18, 17, 16, 15, 14, 13, 12, 10, 9, 8, 7, 6, 5, 4, 3],
      ceN: 2,
      oeN: 20,
    }),
    pinGroups: [
      {
        name: "A",
        pins: [21, 22, 23, 24, 25, 26, 27, 28, 29, 31, 32, 33, 34, 35, 36, 37],
        dir: "in",
      },
      {
        name: "Q",
        pins: [19, 18, 17, 16, 15, 14, 13, 12, 10, 9, 8, 7, 6, 5, 4, 3],
        dir: "out",
      },
    ],
  },
]);
