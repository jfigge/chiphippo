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

/**
 * tests/export-ipc.test.js — main's half of Desktop ▸ Export To (Feature 390):
 * the renderer names FILES, never paths, and main writes a KiCad folder by
 * who owns each file in it.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  registerExportIpc,
  validateExport,
  writeKicadFolder,
  mergeSymLibTable,
  writtenByUs,
} = require("../ipc/export");

const TABLE =
  '(sym_lib_table\n\t(version 7)\n\t(lib\n\t\t(name "chiphippo")\n\t\t(type "KiCad")\n' +
  '\t\t(uri "${KIPRJMOD}/chiphippo.kicad_sym")\n\t\t(options "")\n\t\t(descr "x")\n\t)\n)\n';

const kicadFiles = (
  base = "Bench",
  sch = '(kicad_sch\n\t(version 20231120)\n\t(generator "chiphippo")\n)\n',
) => [
  // prettier-ignore
  { name: `${base}.kicad_sch`, text: sch },
  { name: `${base}.kicad_pro`, text: "{}\n" },
  { name: "chiphippo.kicad_sym", text: "(kicad_symbol_lib)\n" },
  { name: "sym-lib-table", text: TABLE },
];

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "chiphippo-export-"));

// ── validateExport ───────────────────────────────────────────────────────────

test("a request is exactly its format's files, by name, and nothing else", () => {
  assert.ok(validateExport("kicad", kicadFiles()));
  // A Windows device name is refused, whatever its case or extension.
  assert.equal(validateExport("digital", [{ name: "NUL.dig", text: "<x/>" }]), null); // prettier-ignore
  assert.equal(validateExport("digital", [{ name: "com3.v2.dig", text: "<x/>" }]), null); // prettier-ignore
  assert.ok(validateExport("digital", [{ name: "_NUL.dig", text: "<x/>" }]));
  assert.ok(validateExport("digital", [{ name: "Bench.dig", text: "<x/>" }]));
  // Unknown format, wrong count, a path, a stray file, mismatched bases.
  assert.equal(validateExport("gerber", kicadFiles()), null);
  assert.equal(validateExport("kicad", kicadFiles().slice(1)), null);
  assert.equal(
    validateExport("digital", [{ name: "../evil.dig", text: "" }]),
    null,
  );
  assert.equal(
    validateExport("digital", [{ name: "/etc/passwd.dig", text: "" }]),
    null,
  );
  const stray = kicadFiles();
  stray[2] = { name: "other.kicad_sym", text: "" };
  assert.equal(validateExport("kicad", stray), null);
  const split = kicadFiles();
  split[1] = { name: "Other.kicad_pro", text: "{}" };
  assert.equal(validateExport("kicad", split), null, "one project name");
  assert.equal(validateExport("__proto__", []), null);
  assert.equal(validateExport("kicad", "nope"), null);
});

// ── writeKicadFolder ─────────────────────────────────────────────────────────

test("a fresh folder gets all four files", () => {
  const dir = tmp();
  const res = writeKicadFolder(dir, validateExport("kicad", kicadFiles()));
  assert.equal(res.ok, true);
  assert.deepEqual(fs.readdirSync(dir).sort(), [
    "Bench.kicad_pro",
    "Bench.kicad_sch",
    "chiphippo.kicad_sym",
    "sym-lib-table",
  ]);
});

test("a re-export replaces ours and keeps the user's project file", () => {
  const dir = tmp();
  writeKicadFolder(dir, validateExport("kicad", kicadFiles()));
  fs.writeFileSync(path.join(dir, "Bench.kicad_pro"), '{"mine": true}');
  fs.writeFileSync(path.join(dir, "Bench.kicad_pcb"), "(board)");
  const next = kicadFiles(
    "Bench",
    '(kicad_sch (version 20231120) (generator "chiphippo") (new))',
  );
  const res = writeKicadFolder(dir, validateExport("kicad", next));
  assert.equal(res.ok, true);
  assert.deepEqual(res.kept.sort(), ["Bench.kicad_pro", "sym-lib-table"]);
  assert.match(fs.readFileSync(path.join(dir, "Bench.kicad_sch"), "utf8"), /\(new\)/); // prettier-ignore
  assert.equal(fs.readFileSync(path.join(dir, "Bench.kicad_pro"), "utf8"), '{"mine": true}'); // prettier-ignore
  assert.equal(fs.readFileSync(path.join(dir, "Bench.kicad_pcb"), "utf8"), "(board)"); // prettier-ignore
});

test("a schematic someone else wrote is never replaced — and nothing is written", () => {
  const dir = tmp();
  fs.writeFileSync(
    path.join(dir, "Bench.kicad_sch"),
    '(kicad_sch (version 20231120) (generator "eeschema"))',
  );
  const res = writeKicadFolder(dir, validateExport("kicad", kicadFiles()));
  assert.deepEqual(res, {
    ok: false,
    code: "foreign",
    file: "Bench.kicad_sch",
  });
  assert.deepEqual(fs.readdirSync(dir), ["Bench.kicad_sch"]);
});

test("our library joins a table that lacks it, once", () => {
  const theirs =
    '(sym_lib_table\n  (version 7)\n  (lib (name "mine")(type "KiCad")(uri "x")(options "")(descr ""))\n)\n';
  const merged = mergeSymLibTable(theirs, TABLE);
  assert.match(merged, /\(name "mine"\)/);
  assert.match(merged, /\(name "chiphippo"\)/);
  assert.equal(mergeSymLibTable(merged, TABLE), merged, "idempotent");
  // Still one balanced list.
  const depth = [...merged].reduce(
    (d, c) => (c === "(" ? d + 1 : c === ")" ? d - 1 : d),
    0,
  );
  assert.equal(depth, 0);
});

test("writtenByUs reads the generator line, not the whole file", () => {
  assert.ok(
    writtenByUs('(kicad_sch\n\t(version 1)\n\t(generator "chiphippo")'),
  );
  assert.ok(!writtenByUs('(kicad_sch (version 1) (generator "eeschema"))'));
  assert.ok(!writtenByUs('(something (generator "chiphippo"))'));
});

test("writtenByUs still knows our schematic after KiCad has saved it", () => {
  // KiCad rewrites the generator line on save; our title-block mark stays.
  const saved =
    '(kicad_sch\n\t(version 20231120)\n\t(generator "eeschema")\n\t(generator_version "8.0")\n' +
    '\t(uuid "x")\n\t(paper "A4")\n\t(title_block\n\t\t(title "Counter")\n\t\t(comment 1 "")\n' +
    '\t\t(comment 2 "Exported from Chip Hippo")\n\t)\n)';
  assert.ok(writtenByUs(saved));
  // However long the description in comment 1 is.
  assert.ok(writtenByUs(saved.replace('(comment 1 "")', `(comment 1 "${"x".repeat(5000)}")`))); // prettier-ignore
  // Somebody else's schematic, even one that mentions us elsewhere, is not.
  assert.ok(!writtenByUs('(kicad_sch (generator "eeschema") (title_block (title "Exported from Chip Hippo")))')); // prettier-ignore
});

// ── The channel ──────────────────────────────────────────────────────────────

function harness({ open, save, renderPdf } = {}) {
  const handlers = new Map();
  const captured = [];
  registerExportIpc({
    renderPdf,
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
    dialog: {
      showOpenDialog: async (_w, opts) => open(opts ?? _w),
      showSaveDialog: async (_w, opts) => save(opts ?? _w),
    },
    getMainWindow: () => null,
    m: (_key, fallback) => fallback,
    getBookmarks: () => ({
      dialogOpts: (o) => o,
      captureOpen: (r) => captured.push(["open", r]),
      captureSave: (r) => captured.push(["save", r]),
    }),
    defaultDir: () => os.tmpdir(),
  });
  return { call: handlers.get("desktop:export-to"), captured };
}

test("a KiCad export asks for a FOLDER and writes into it", async () => {
  const dir = tmp();
  let asked;
  const { call, captured } = harness({
    open: (opts) => {
      asked = opts;
      return { canceled: false, filePaths: [dir] };
    },
  });
  const res = await call({}, "kicad", kicadFiles());
  assert.ok(asked.properties.includes("openDirectory"));
  assert.equal(res.ok, true);
  assert.equal(res.path, dir);
  assert.equal(captured[0][0], "open", "the folder's grant is kept (MAS)");
  assert.equal(fs.readdirSync(dir).length, 4);
});

test("a cancelled dialog is null, a bad request is refused unwritten", async () => {
  const { call } = harness({
    open: () => ({ canceled: true, filePaths: [] }),
    save: () => ({ canceled: true }),
  });
  assert.equal(await call({}, "kicad", kicadFiles()), null);
  assert.equal(await call({}, "digital", [{ name: "x.dig", text: "" }]), null);
  assert.deepEqual(await call({}, "kicad", []), { ok: false, code: "invalid" });
});

test("a Digital export saves one file where the panel says", async () => {
  const dir = tmp();
  const target = path.join(dir, "Chosen.dig");
  const { call } = harness({
    save: (opts) => {
      assert.match(opts.defaultPath, /Bench\.dig$/);
      return { canceled: false, filePath: target };
    },
  });
  const res = await call({}, "digital", [{ name: "Bench.dig", text: "<c/>" }]);
  assert.equal(res.ok, true);
  assert.equal(fs.readFileSync(target, "utf8"), "<c/>");
});

// ── Pictures ─────────────────────────────────────────────────────────────────

const PICTURE =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 30" width="40" height="30">' +
  '<g><rect x="1" y="1" width="8" height="8" fill="#f2efe7"/></g></svg>\n';

test("a picture is one file of its type, and its text is artwork", () => {
  assert.ok(validateExport("svg", [{ name: "Bench.svg", text: PICTURE }]));
  // A PDF arrives as the SVG it is printed from.
  assert.ok(validateExport("pdf", [{ name: "Bench.pdf", text: PICTURE }]));
  assert.ok(validateExport("svg", [{ name: "Bench-schematic.svg", text: PICTURE }])); // prettier-ignore
  // The wrong extension for the format, a path, a device name.
  assert.equal(validateExport("svg", [{ name: "Bench.pdf", text: PICTURE }]), null); // prettier-ignore
  assert.equal(validateExport("pdf", [{ name: "../Bench.pdf", text: PICTURE }]), null); // prettier-ignore
  assert.equal(validateExport("svg", [{ name: "NUL.svg", text: PICTURE }]), null); // prettier-ignore
  // Not a picture at all, or one that would act.
  assert.equal(validateExport("svg", [{ name: "Bench.svg", text: "<html/>" }]), null); // prettier-ignore
  assert.equal(
    validateExport("svg", [
      { name: "Bench.svg", text: PICTURE.replace("<g>", "<script>x</script><g>") }, // prettier-ignore
    ]),
    null,
  );
});

test("an SVG export saves the drawing as it arrived", async () => {
  const dir = tmp();
  const target = path.join(dir, "Chosen.svg");
  let asked;
  const { call, captured } = harness({
    save: (opts) => {
      asked = opts;
      return { canceled: false, filePath: target };
    },
    renderPdf: () => assert.fail("an SVG is not printed"),
  });
  const res = await call({}, "svg", [{ name: "Bench.svg", text: PICTURE }]);
  assert.match(asked.defaultPath, /Bench\.svg$/);
  assert.deepEqual(asked.filters[0].extensions, ["svg"]);
  assert.equal(res.ok, true);
  assert.equal(res.path, target);
  assert.equal(captured[0][0], "save", "the file's grant is kept (MAS)");
  assert.equal(fs.readFileSync(target, "utf8"), PICTURE);
});

test("a PDF export prints the drawing, after the panel and before the write", async () => {
  const dir = tmp();
  const target = path.join(dir, "Chosen.pdf");
  const order = [];
  const { call } = harness({
    save: (opts) => {
      order.push("panel");
      assert.deepEqual(opts.filters[0].extensions, ["pdf"]);
      return { canceled: false, filePath: target };
    },
    renderPdf: async (svg) => {
      order.push("print");
      assert.equal(svg, PICTURE);
      return Buffer.from("%PDF-1.4 fake \xff\x00", "latin1");
    },
  });
  const res = await call({}, "pdf", [{ name: "Bench.pdf", text: PICTURE }]);
  assert.deepEqual(order, ["panel", "print"]);
  assert.equal(res.ok, true);
  // Bytes, not text: nothing re-encoded on the way to disk.
  assert.deepEqual(
    fs.readFileSync(target),
    Buffer.from("%PDF-1.4 fake \xff\x00", "latin1"),
  );
});

test("a cancelled picture prints nothing; a failed print writes nothing", async () => {
  const dir = tmp();
  const target = path.join(dir, "Kept.pdf");
  fs.writeFileSync(target, "what was there");
  const cancelled = harness({
    save: () => ({ canceled: true }),
    renderPdf: () => assert.fail("nothing to print for a cancel"),
  });
  assert.equal(
    await cancelled.call({}, "pdf", [{ name: "Bench.pdf", text: PICTURE }]),
    null,
  );
  const failing = harness({
    save: () => ({ canceled: false, filePath: target }),
    renderPdf: async () => {
      throw new Error("printing timed out");
    },
  });
  assert.deepEqual(
    await failing.call({}, "pdf", [{ name: "Bench.pdf", text: PICTURE }]),
    { ok: false, code: "write", error: "printing timed out" },
  );
  assert.equal(fs.readFileSync(target, "utf8"), "what was there");
});
