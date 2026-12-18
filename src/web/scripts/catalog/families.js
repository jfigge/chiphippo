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

// families.js — the logic FAMILIES a chip can belong to (Feature 400), as
// pure data. A family is what a part's datasheet has to say about the whole
// line rather than about the part: the supply it runs from, what a floating
// input reads, how many LS inputs one of its outputs can hold LOW, and
// whether an output is too weak to burn an LED wired straight onto it.
//
// Only LOGIC chips carry a family (`def.family`, stamped per module in
// catalog/index.js). The CPUs, the 65xx peripherals and the memories are
// family-LESS on purpose: none of them is a 74LS part, and tagging them would
// hide a Z80 in CD4000 mode. (The one memory that is a 74LS part, the
// 74LS189, states the family on its own def.) A family-less part reads a floating input HIGH,
// as it always has (a Z80 test depends on a floating bus reading $FF), and is
// powered by the 5 V envelope it always was.
//
// Everything that branches on a family asks THIS module, never `def.family`
// by hand — the engine's power gate, floating-input rule and LED current
// limit, the boundary warnings, the tray, the AI builder.

import { H, L } from "../sim/levels.js";

/** The families a logic chip can declare, in tray order. */
export const LOGIC_FAMILIES = Object.freeze(["74LS", "CD4000"]);

/**
 * The tray's family modes (Settings ▸ Data Sheets): one family, or both.
 * The stored value of `settings.logicFamily`.
 */
export const FAMILY_MODES = Object.freeze(["74LS", "CD4000", "combined"]);
export const DEFAULT_FAMILY_MODE = "74LS";

/**
 * Per-family facts, from the datasheets.
 *
 * `supply` is the recommended VCC/VDD range: below `min` a part is
 * underpowered (and under its `floor`, inert), above `max` it is damaged.
 * 74LS: 4.75–5.25 V (every LS sheet's recommended operating conditions);
 * CD4000B: 3–18 V (the "B" series recommended range — TI's sheets, e.g.
 * SCHS015C/SCHS021D, state it for the whole series).
 *
 * `floor` is how far under `min` a part still WORKS (Jason, 2026-10-27:
 * "keep a chip working a little below its documented range"): between the
 * two it runs — its logic evaluates, its outputs switch — and is said
 * underpowered all the same (`marginOf`); under `floor` it is inert. 74LS:
 * 4.5 V, the SN54LS military grade's minimum for the same silicon (TI
 * SDLS025, SN54LS00: VCC 4.5–5.5 V, beside the SN74LS00's 4.75–5.25 V).
 * CD4000B: 2.7 V, ten per cent under its 3 V (an assumption — the sheets
 * characterize nothing below 3 V, and a B-series gate's threshold is still
 * well clear of its rails there).
 *
 * `floating` is what an input on a net nothing drives reads: a TTL input's
 * emitter pulls itself HIGH; a CMOS input is a gate with nothing on it and
 * reads nothing at all, so the engine calls it unknown (`X`).
 *
 * `lsFanout` is how many 74LS inputs one output can hold LOW within spec: an
 * LS input sinks up to 0.4 mA (IIL), and a standard B-series output sinks
 * 0.51 mA minimum at VOL 0.4 V, VDD 5 V (25 °C) — ONE LS load. A part with a
 * stronger output states its own (`def.lsFanout`; the CD4049UB/CD4050B sink
 * ≥ 3.3 mA there, eight). 74LS outputs are not counted (null).
 *
 * `ledLimit` is the highest supply at which the family's outputs — and its
 * analog switches' channels — limit an LED's current BY THEMSELVES, so one
 * wired on with no series resistor lights rather than burns (null: never).
 * A B-series output is a small MOSFET that saturates: TI's typical drain
 * curves (CD4029B, Figs. 1 and 3, 25 °C) put a red LED (~2 V) straight on an
 * output at VDD 5 V at about 4 mA sunk or sourced — a fifth of the LED's
 * 20 mA rating, 12 mW in the output transistor. At 9 V it is about 15 mA and
 * (9 − 2) V × 15 mA ≈ 105 mW, past the 100 mW absolute maximum per output
 * transistor, so the CHIP is then the part being burnt; at 12–15 V it is
 * 22–28 mA, past the LED's rating too. A channel is the same story told in
 * ohms: a CD4066B/405xB's on-resistance is 470 Ω typical at VDD 5 V (about
 * 6 mA into an LED, inside its ±10 mA load limit), 180 Ω at 10 V and 125 Ω
 * at 15 V (SCHS051J). So 5 V, and everything below it. A part whose output
 * stage is NOT the small MOSFET names the side that is not (`def.highCurrent`,
 * read by `limitsLedCurrent`). 74LS outputs never limit: IOS is up to 100 mA.
 */
const FAMILY_FACTS = Object.freeze({
  "74LS": Object.freeze({
    supply: Object.freeze({ min: 4.75, max: 5.25, nominal: 5 }),
    floor: 4.5,
    floating: "high",
    lsFanout: null,
    ledLimit: null,
  }),
  CD4000: Object.freeze({
    supply: Object.freeze({ min: 3, max: 18 }),
    floor: 2.7,
    floating: "unknown",
    lsFanout: 1,
    ledLimit: 5,
  }),
});

/** The envelope every family-less part has always been held to: 5 V. */
const DEFAULT_SUPPLY = FAMILY_FACTS["74LS"].supply;

/** A def's family, or null for a family-less part. */
export function familyOf(def) {
  return LOGIC_FAMILIES.includes(def?.family) ? def.family : null;
}

/**
 * The recommended supply range for a def: `{ min, max }` in volts. A part that
 * is in no family but is not a 5 V part either states its own (`def.supply` —
 * the NE555's 4.5–16 V); otherwise its family's, or the 5 V every family-less
 * part has always been held to.
 */
export function supplyRange(def) {
  return def?.supply ?? FAMILY_FACTS[familyOf(def)]?.supply ?? DEFAULT_SUPPLY;
}

/**
 * The lowest supply, volts, at which a def still WORKS (`floor`): its
 * family's, or — a family-less part, held to the 5 V envelope — the 74LS
 * floor with it (a Z80, a 65xx, a 28C256 or 62256 are all 5 V ± 10 % parts
 * at the least, so 4.5 V is inside every one's own sheet). A part stating
 * its own range (`def.supply`: the NE555's 4.5–16 V, the LM358's, the
 * LM339's) states its sheet's ABSOLUTE operating minimum, so it works down
 * to that and no further — its `floor` is its `min`, unless it says one.
 */
export function supplyFloor(def) {
  if (def?.supply) return def.supply.floor ?? def.supply.min;
  return (FAMILY_FACTS[familyOf(def)] ?? FAMILY_FACTS["74LS"]).floor;
}

/**
 * Whether a chip running at `volts` is in its MARGIN — under its range's
 * `min` but not under its `floor`: working, and said underpowered.
 */
export function marginOf(def, volts) {
  return volts != null && volts < supplyRange(def).min && volts >= supplyFloor(def); // prettier-ignore
}

/**
 * The supply a def is rated for, as a message states it: "5 V" for a part
 * with one nominal supply, "3–18 V" for a range. Digits and the unit symbol
 * only — nothing to translate.
 */
export function supplyText(def) {
  const { min, max, nominal } = supplyRange(def);
  return nominal != null ? `${nominal} V` : `${min}–${max} V`;
}

/**
 * True when a floating input of this def reads unknown (`X`), not HIGH. A part
 * in no family may say so itself (`def.floating: "unknown"`), as `def.supply`
 * states its own range: a transistor's base or gate is not a TTL input with an
 * emitter pulling it up, and reads a pin nothing drives as undefined.
 */
export function floatsUnknown(def) {
  return (def?.floating ?? FAMILY_FACTS[familyOf(def)]?.floating) === "unknown";
}

/**
 * How many 74LS inputs one output of this def may drive, or null when the
 * question does not apply (a 74LS part, a family-less part).
 */
export function lsFanoutOf(def) {
  if (familyOf(def) !== "CD4000") return null;
  return def.lsFanout ?? FAMILY_FACTS.CD4000.lsFanout;
}

/**
 * The resistance, Ω, a GENERATED circuit (the demo benches, the AI builder)
 * pulls one of this def's inputs down through. A 74LS input SOURCES current
 * while it is held low — up to 0.4 mA (IIL), from VCC through its own
 * ~20 kΩ — so through 10 kΩ it rests near its 1.4 V threshold and a real
 * bench reads it HIGH; 1 kΩ holds it at a few tenths of a volt (Jason,
 * 2026-10-07). A CMOS or MOS input draws next to nothing, and keeps 10 kΩ.
 * (A pull-UP is 10 kΩ on every family: an input HIGH draws microamps.)
 */
export function pullDownOhms(def) {
  return familyOf(def) === "74LS" ? 1000 : 10000;
}

/**
 * The series resistor a generated bench puts in an LED's leg off one of this
 * part's outputs, ohms. A 74LS output lights one through 330 Ω and still
 * reads HIGH at about 3.1 V. A CD4000 output at 5 V is a MOSFET of about
 * 400 Ω: through 330 Ω its HIGH sags to 3.2 V — under its own VIH of 3.5 V,
 * so the very inputs it also feeds would read it as undefined (Spice Lite,
 * spice/voltages.js) — and through 1 kΩ it stays at 4.1 V and still lights
 * the LED (2.3 mA).
 * @param {object} def
 */
export function ledSeriesOhms(def) {
  return familyOf(def) === "CD4000" ? 1000 : 330;
}

/**
 * Whether this def, running from `volts`, limits the current of an LED wired
 * straight onto a pin it drives to `level` (H or L) — or, for an analog
 * switch, onto the far side of one of its channels (no `level`). See
 * `ledLimit`. A part with a high-current stage says which side it is on
 * (`def.highCurrent`: "sink" — the CD4049UB/CD4050B, whose LOW is a buffer's
 * — or "source", the CD4511B's bipolar segment drivers); the other side is
 * the family's ordinary output and limits as any does.
 */
export function limitsLedCurrent(def, volts, level) {
  const limit = FAMILY_FACTS[familyOf(def)]?.ledLimit ?? null;
  if (limit == null || volts == null || volts > limit) return false;
  if (def.highCurrent === "sink" && level === L) return false;
  if (def.highCurrent === "source" && level === H) return false;
  return true;
}

/**
 * The families a tray in `mode` shows, widened by any family the open project
 * already uses (so a CD4000 project opened in 74LS mode still offers the parts
 * that are on its desk). An unknown mode reads as the default.
 * @param {string} mode - one of FAMILY_MODES.
 * @param {Iterable<string>} [inUse] - families the open project contains.
 * @returns {Set<string>}
 */
export function familiesShown(mode, inUse = []) {
  const shown = new Set(
    mode === "combined"
      ? LOGIC_FAMILIES
      : [LOGIC_FAMILIES.includes(mode) ? mode : DEFAULT_FAMILY_MODE],
  );
  for (const family of inUse) {
    if (LOGIC_FAMILIES.includes(family)) shown.add(family);
  }
  return shown;
}

/** Coerce a stored mode to a valid one (unknown → the default). */
export function normalizeFamilyMode(raw) {
  return FAMILY_MODES.includes(raw) ? raw : DEFAULT_FAMILY_MODE;
}
