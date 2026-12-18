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

// website-nav.test.js — the markup rules website/index.html has to keep
// offering: the banner, the links, and the share card.
//
// The "Other Hippos" dropdown and its light-dismiss script (website/nav.js)
// went in 9f01a4d, which replaced the <details> menu with a plain link to the
// herd; the eight tests that drove that script went with it. What is left
// needs no script at all — every check below reads the shipped HTML the way a
// crawler or a screen reader would.

import { test } from "node:test";
import assert from "node:assert/strict";

import fs from "node:fs";
import path from "node:path";

import { SITE_DIR, loadPage } from "./website-page.js";
import {
  DESCRIPTION_MAX,
  SHARE_IMAGE,
  SHARE_IMAGE_ALT,
  describe,
  firstImage,
  shareCard,
} from "../../../../scripts/site-meta.mjs";

// ── What the markup has to keep offering ────────────────────────────────────

const read = (file) => fs.readFileSync(path.join(SITE_DIR, file), "utf8");

test("the pre-release banner is not a live region", async (t) => {
  // It is in the markup from the first byte, so role="alert" interrupted every
  // screen reader on load with something that was never news.
  const page = loadPage();
  t.after(page.close);
  const banner = page.document.querySelector(".prerelease-banner");

  assert.ok(banner, "the banner is static markup, not built by a script");
  assert.equal(banner.getAttribute("role"), null);
  assert.equal(banner.getAttribute("aria-live"), null);
});

test("every external link carries rel=noopener", async (t) => {
  const page = loadPage();
  t.after(page.close);
  const bad = [...page.document.querySelectorAll("a[href]")]
    .filter((a) => /^https?:/.test(a.getAttribute("href")))
    .filter((a) => !(a.getAttribute("rel") || "").includes("noopener"))
    .map((a) => a.getAttribute("href"));

  assert.deepEqual(bad, []);
});

test("every in-page link points at an element that exists", async (t) => {
  // A dead #fragment renders as an ordinary link that goes nowhere, which is
  // exactly as invisible as the bugs this whole suite exists to catch.
  const page = loadPage();
  t.after(page.close);
  const dead = [...page.document.querySelectorAll('a[href^="#"]')]
    .map((a) => a.getAttribute("href").slice(1))
    .filter((id) => id && !page.document.getElementById(id));

  assert.deepEqual(dead, []);
});

test("every root-relative link lands on a file the site ships", async (t) => {
  // "/chips.html" and "/docs/" are pages the deploy builds into website/; a
  // link to one that isn't there is a 404 nothing else in the suite would see.
  const page = loadPage();
  t.after(page.close);
  // The web app is the one page never in the repo: deploy-site.yml unpacks the
  // latest release's web build into website/desktop/ — held to that below.
  const DEPLOYED = new Set(["/desktop/"]);
  const missing = [...page.document.querySelectorAll('a[href^="/"]')]
    .map((a) => a.getAttribute("href").split("#")[0])
    .filter((href) => !href.startsWith("//") && !DEPLOYED.has(href))
    .filter((href) => {
      const file = href.endsWith("/") ? `${href}index.html` : href;
      return !fs.existsSync(path.join(SITE_DIR, file));
    });

  assert.deepEqual(missing, []);
});

test("the web app the site links to is put at /desktop by the deploy", () => {
  const workflow = fs.readFileSync(
    path.join(SITE_DIR, "..", ".github", "workflows", "deploy-site.yml"),
    "utf8",
  );
  assert.match(workflow, /mv \S+ website\/desktop\b/);
  // Nothing may clear or unpack over the committed /app redirect.
  assert.doesNotMatch(workflow, /\b(?:mv|rm)\b.*website\/app\b/);
});

test("/app, where the web app first lived, redirects to /desktop", () => {
  const page = read("app/index.html");
  assert.match(page, /<script src="redirect\.js"><\/script>/);
  assert.match(page, /http-equiv="refresh" content="0; url=\/desktop\/"/);
  // A link from before the move keeps its query (?nosw) and fragment.
  assert.match(
    read("app/redirect.js"),
    /location\.replace\("\/desktop\/" \+ location\.search \+ location\.hash\)/,
  );
  // An earlier visit's worker answers /app/ from its cache, so the redirect is
  // only ever reached once this one has replaced it and unregistered.
  const worker = read("app/sw.js");
  assert.match(worker, /skipWaiting\(\)/);
  assert.match(worker, /registration\.unregister\(\)/);
  assert.doesNotMatch(worker, /"fetch"/);
});

test("the share card names an absolute image with its real size", async (t) => {
  // A crawler resolves og:image against nothing, so a relative path silently
  // produces a preview with no picture in it.
  const page = loadPage();
  t.after(page.close);
  const meta = (p) =>
    page.document.querySelector(`meta[property="${p}"], meta[name="${p}"]`)
      ?.content;

  const src = meta("og:image");
  assert.match(src, /^https:\/\/chiphippo\.com\//);
  assert.equal(meta("twitter:card"), "summary_large_image");
  assert.ok(meta("og:image:alt"), "a share image needs a description too");

  // The declared size must be the file's real size, or a client reserves the
  // wrong space and the preview reflows when the image lands. Read from the
  // PNG itself (IHDR: width and height, big-endian, at bytes 16 and 20) — the
  // picture need not be one the home page shows.
  const file = path.join(SITE_DIR, src.replace("https://chiphippo.com/", ""));
  assert.ok(fs.existsSync(file), `${src} should be a file the site ships`);
  const png = fs.readFileSync(file);
  assert.equal(png.toString("latin1", 1, 4), "PNG");
  assert.equal(meta("og:image:width"), String(png.readUInt32BE(16)));
  assert.equal(meta("og:image:height"), String(png.readUInt32BE(20)));
  assert.equal(meta("twitter:image"), src);
});

test("the hand-written share cards are the generated pages' card", () => {
  // index.html and gallery/index.html write the card by hand; chips.html,
  // releases.html and the guide get it from scripts/site-meta.mjs. One
  // picture for the site, so every hand-written copy must BE that card.
  const card = shareCard();
  assert.ok(card.includes(`/docs/images/${SHARE_IMAGE}"`));
  for (const file of [
    "index.html",
    "gallery/index.html",
    "chips.html",
    "releases.html",
  ]) {
    // prettier-ignore
    const html = read(file);
    for (const line of card.split("\n")) {
      assert.ok(html.includes(line.trim()), `${file}: ${line.trim()}`);
    }
  }
  // The home page's structured data names the same picture.
  const data = JSON.parse(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(read("index.html"))[1], // prettier-ignore
  );
  assert.equal(data.image, `https://chiphippo.com/docs/images/${SHARE_IMAGE}`);
  assert.equal(data.screenshot.caption, SHARE_IMAGE_ALT);
});

test("a guide page describes itself in its own opening words", () => {
  assert.equal(describe("<h1>T</h1>\n<p><img src=\"images/a.png\" alt=\"x\"></p>\n<p>One <strong>bold</strong> &amp; short.</p>"), "One bold & short."); // prettier-ignore
  // Whole sentences while they fit…
  const two = `<p>${"word ".repeat(20).trim()}. ${"more ".repeat(30).trim()}.</p>`;
  assert.equal(describe(two), `${"word ".repeat(20).trim()}.`);
  // …else words up to the limit, and an ellipsis.
  const long = describe(`<p>${"word ".repeat(60).trim()}.</p>`);
  assert.ok(long.length <= DESCRIPTION_MAX && long.endsWith("word…"), long);
  assert.equal(describe("<h1>Only a heading</h1>"), "");
  assert.deepEqual(firstImage('<p><img src="images/a-b.png" alt="A &amp; B"></p>'), { image: "a-b.png", alt: "A & B" }); // prettier-ignore
  assert.deepEqual(firstImage("<p>none</p>"), {});

  // Every built page: its own description (never one shared line), a share
  // picture that is a real file, and a place in llms.txt.
  const llms = read("llms.txt");
  const seen = new Set();
  for (const file of fs.readdirSync(path.join(SITE_DIR, "docs"))) {
    if (!file.endsWith(".html")) continue;
    const html = read(`docs/${file}`);
    const said = /<meta name="description" content="([^"]*)"/.exec(html)[1];
    assert.ok(said.length > 40, `${file}: ${said}`);
    assert.ok(!seen.has(said), `${file} repeats another page's description`);
    seen.add(said);
    const image = /og:image" content="https:\/\/chiphippo\.com\/([^"]+)"/.exec(html)[1]; // prettier-ignore
    assert.ok(fs.existsSync(path.join(SITE_DIR, image)), `${file}: ${image}`);
    assert.ok(llms.includes(`(https://chiphippo.com/docs/${file})`), file);
  }
  assert.ok(read("sitemap.xml").includes("<loc>https://chiphippo.com/gallery/</loc>")); // prettier-ignore
});
