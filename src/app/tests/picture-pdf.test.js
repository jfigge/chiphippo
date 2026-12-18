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
 * tests/picture-pdf.test.js — a drawing printed to a page (picture-pdf.js):
 * what main accepts as a picture, the page it is printed from, and the print
 * itself against a stand-in window (no Electron under node --test).
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  checkPicture,
  printPage,
  pageCount,
  renderPdf,
  FONT_FILE,
} = require("../picture-pdf");

const svg = (inner, root = 'width="40" height="30"') =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 30" ${root}>${inner}</svg>\n`;

const ONE_PAGE = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<</Type /Pages /Kids [2 0 R] /Count 1>>\nendobj\n" +
    "2 0 obj\n<</Type /Page /Parent 1 0 R>>\nendobj\n%%EOF\n",
  "latin1",
);

// ── checkPicture ─────────────────────────────────────────────────────────────

test("a picture is an SVG that states its size", () => {
  assert.deepEqual(checkPicture(svg("<g/>")), { width: 40, height: 30 });
  assert.deepEqual(checkPicture(svg("<g/>", 'width="803.5" height="949"')), {
    width: 803.5,
    height: 949,
  });
  assert.equal(checkPicture(svg("<g/>", 'width="100%" height="30"')), null);
  assert.equal(checkPicture(svg("<g/>", 'height="30"')), null);
  assert.equal(
    checkPicture("<svg width='4' height='3'/>"),
    null,
    "no namespace",
  );
  assert.equal(checkPicture("<html><svg/></html>"), null);
  assert.equal(checkPicture(null), null);
  assert.equal(checkPicture({ toString: () => svg("<g/>") }), null);
});

test("a picture holds artwork and nothing that acts", () => {
  for (const bad of [
    "<script>alert(1)</script>",
    "<SCRIPT/>",
    '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml"/></foreignObject>',
    "<style>@import url(http://x/y.css)</style>",
    '<rect onclick="x()"/>',
    '<rect ONLOAD = "x()"/>',
    '<a href="javascript:alert(1)"><rect/></a>',
    '<image href="https://example.com/a.png"/>',
    '<image xlink:href="file:///etc/passwd"/>',
    '<use href="other.svg#part"/>',
    '<rect fill="url(http://example.com/p.svg#a)"/>',
    '<rect style="filter:url(other.svg#f)"/>',
    '<image href="data:text/html;base64,PGI+"/>',
  ]) {
    assert.equal(checkPicture(svg(bad)), null, bad);
  }
});

test("what a drawing really holds is accepted", () => {
  const drawing = svg(
    '<defs><pattern id="d1-holes"><circle r="1"/></pattern><clipPath id="clip1"><rect width="4" height="3"/></clipPath></defs>' +
      '<g clip-path="url(#clip1)"><rect fill="url(#d1-holes)" style="mix-blend-mode: multiply;"/></g>' +
      '<use xlink:href="#d1-part"/>' +
      '<image xlink:href="data:image/png;base64,iVBORw0KGgo="/>' +
      "<image href='data:image/svg+xml;base64,PHN2Zy8+'/>",
  );
  assert.ok(checkPicture(drawing));
});

test("a note's TEXT is not markup: it may say anything", () => {
  // As the writer escapes it. None of this is an attribute or a tag.
  const note = svg(
    "<text>one = 1; see url(http://example.com/x) or javascript:void 0 &lt;script&gt; onclick=</text>",
  );
  assert.ok(checkPicture(note));
});

// ── printPage ────────────────────────────────────────────────────────────────

test("the page is the picture's size and loads nothing from anywhere", () => {
  const html = printPage(svg("<g/>"), { width: 803, height: 949 }, null);
  assert.match(html, /@page\{size:803px 949px;margin:0\}/);
  assert.match(html, /default-src 'none'/);
  assert.ok(!html.includes("<?xml"), "an XML declaration is not HTML");
  assert.ok(!html.includes("@font-face"), "no face without the font");
  assert.ok(html.includes('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(!/src\s*=|<script/i.test(html));
});

test("the bundled face goes in with the page that names it", () => {
  const html = printPage(
    svg("<g/>"),
    { width: 4, height: 3 },
    Buffer.from("AB"),
  );
  assert.match(
    html,
    /@font-face\{font-family:"Inter";[^}]*url\(data:font\/ttf;base64,QUI=\)/,
  );
  // …and the file main reads it from is the one the app ships.
  assert.ok(fs.existsSync(FONT_FILE), FONT_FILE);
});

// ── renderPdf ────────────────────────────────────────────────────────────────

/** A BrowserWindow that records what was asked of it. */
function fakeWindows({ pdf = ONE_PAGE, load = async () => {}, print } = {}) {
  const made = [];
  class BrowserWindow {
    constructor(opts) {
      this.opts = opts;
      this.destroyed = false;
      this.scripts = [];
      made.push(this);
      this.webContents = {
        executeJavaScript: async (code) => {
          this.scripts.push(code);
          return true;
        },
        printToPDF: async (opts) => {
          this.printed = opts;
          return print ? print(opts) : pdf;
        },
      };
    }
    async loadFile(file) {
      this.file = file;
      this.html = fs.readFileSync(file, "utf8");
      await load(file);
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  return { BrowserWindow, made };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "chiphippo-pdf-"));

test("a picture is printed on one page its own size, from a hidden window", async () => {
  const tempDir = tmp();
  const { BrowserWindow, made } = fakeWindows();
  const drawing = svg('<text font-family="Inter, system-ui" font-size="12">Hi</text>'); // prettier-ignore
  const fonts = [];
  const pdf = await renderPdf(drawing, {
    BrowserWindow,
    tempDir,
    readFont: (file) => {
      fonts.push(file);
      return Buffer.from("FONT");
    },
  });
  assert.deepEqual(pdf, ONE_PAGE);
  const [win] = made;
  assert.equal(win.opts.show, false);
  assert.equal(win.opts.webPreferences.sandbox, true);
  assert.equal(win.opts.webPreferences.nodeIntegration, false);
  assert.equal(win.opts.webPreferences.contextIsolation, true);
  assert.equal(
    win.opts.webPreferences.preload,
    undefined,
    "no bridge in there",
  );
  assert.deepEqual(fonts, [FONT_FILE]);
  assert.match(win.html, /@font-face/);
  assert.match(
    win.scripts[0],
    /document\.fonts\.ready/,
    "the fonts are waited for",
  );
  assert.equal(win.printed.preferCSSPageSize, true);
  assert.deepEqual(win.printed.pageSize, { width: 40 / 96, height: 30 / 96 });
  // Nothing is left behind.
  assert.equal(win.destroyed, true);
  assert.deepEqual(fs.readdirSync(tempDir), []);
});

test("a drawing with no Inter in it reads no font", async () => {
  const { BrowserWindow, made } = fakeWindows();
  await renderPdf(svg('<text font-family="ui-monospace, Menlo">x</text>'), {
    BrowserWindow,
    tempDir: tmp(),
    readFont: () => assert.fail("not asked for"),
  });
  assert.ok(!made[0].html.includes("@font-face"));
});

test("a font that cannot be read is done without", async () => {
  const { BrowserWindow, made } = fakeWindows();
  const pdf = await renderPdf(svg('<text font-family="Inter">x</text>'), {
    BrowserWindow,
    tempDir: tmp(),
    readFont: () => {
      throw new Error("ENOENT");
    },
  });
  assert.deepEqual(pdf, ONE_PAGE);
  assert.ok(!made[0].html.includes("@font-face"));
});

test("every way a print goes wrong throws, and cleans up", async () => {
  const cases = [
    ["not a picture", "<html/>", {}],
    ["did not print", svg("<g/>"), { pdf: Buffer.from("<html>") }],
    [
      "did not fit",
      svg("<g/>"),
      { pdf: Buffer.concat([ONE_PAGE, Buffer.from("<</Type /Page>>")]) },
    ],
    [
      "load failed",
      svg("<g/>"),
      {
        load: async () => {
          throw new Error("load failed");
        },
      },
    ],
  ];
  for (const [message, drawing, how] of cases) {
    const tempDir = tmp();
    const { BrowserWindow, made } = fakeWindows(how);
    await assert.rejects(
      renderPdf(drawing, { BrowserWindow, tempDir }),
      new RegExp(message),
      message,
    );
    assert.ok(
      made.every((w) => w.destroyed),
      message,
    );
    assert.deepEqual(fs.readdirSync(tempDir), [], message);
  }
});

test("a print that never finishes is given up on", async () => {
  const tempDir = tmp();
  const { BrowserWindow, made } = fakeWindows({ print: () => new Promise(() => {}) }); // prettier-ignore
  await assert.rejects(
    renderPdf(svg("<g/>"), { BrowserWindow, tempDir, timeoutMs: 10 }),
    /timed out/,
  );
  assert.equal(made[0].destroyed, true);
  assert.deepEqual(fs.readdirSync(tempDir), []);
});

test("the web build, which has no window to print from, says so", async (t) => {
  process.webBuild = true;
  t.after(() => delete process.webBuild);
  const { BrowserWindow, made } = fakeWindows();
  await assert.rejects(
    renderPdf(svg("<g/>"), { BrowserWindow, tempDir: tmp() }),
    /desktop app/,
  );
  assert.equal(made.length, 0);
});

test("pages are counted by their own objects, not the tree's", () => {
  assert.equal(pageCount(ONE_PAGE), 1);
  assert.equal(pageCount(Buffer.from("<</Type/Page>> <</Type /Page /X 1>> <</Type /Pages>>")), 2); // prettier-ignore
});
