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

// build-docs.mjs — build the hosted user guide: render src/web/docs/*.md into
// themed static HTML under website/docs/, copy the images, and emit
// website/sitemap.xml. The SAME Markdown drives the in-app guide (DocsViewer),
// so the website can never drift from what's in the app.
//
//   node scripts/build-docs.mjs
import {
  readFileSync,
  writeFileSync,
  rmSync,
  mkdirSync,
  cpSync,
  existsSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
// THE heading id rule, shared with the in-app viewer rather than copied — see
// that module's header for what the two copies used to disagree about. It is
// dependency-free renderer code, and src/web/scripts is `{"type":"module"}`,
// so plain Node imports it here exactly as the browser loads it there.
import { slugifyHeadingHtml } from "../src/web/scripts/heading-slug.js";
// …and THE contents list, shared for the same reason and on the same terms:
// which pages exist must not be a per-output decision. Re-exported because
// build-pdf.mjs imports PAGES from here.
import { PAGES } from "../src/web/scripts/docs-pages.js";
import { SITE_URL, describe, firstImage, shareCard } from "./site-meta.mjs";

export { PAGES };

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const SRC = resolve(ROOT, "src/web/docs");
const OUT = resolve(ROOT, "website/docs");

// marked is an ESM-only package; bare specifiers don't honor NODE_PATH, so
// resolve it by file path. Locally it's a src/ devDependency; CI can point us
// at a temp install via MARKED_DIR instead of installing src/'s devDependencies.
const MARKED_CANDIDATES = [
  process.env.MARKED_DIR &&
    resolve(process.env.MARKED_DIR, "marked/lib/marked.esm.js"),
  resolve(ROOT, "src/node_modules/marked/lib/marked.esm.js"),
  resolve(ROOT, "node_modules/marked/lib/marked.esm.js"),
].filter(Boolean);
const markedPath = MARKED_CANDIDATES.find(existsSync);
if (!markedPath) {
  console.error(
    "marked not found. Tried:\n  " + MARKED_CANDIDATES.join("\n  "),
  );
  process.exit(1);
}
const { marked } = await import(pathToFileURL(markedPath).href);

const outFile = (p) =>
  p.slug === "overview" ? "index.html" : `${p.slug}.html`;

function esc(s) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Rewrite a Markdown-relative href for the static site.
function rewriteHref(href) {
  if (/^(https?:|mailto:|#)/.test(href)) return href;
  const [path, anchor] = href.split("#");
  const frag = anchor ? `#${anchor}` : "";
  if (path === "../README.md")
    return "https://github.com/jfigge/chiphippo#readme";
  const base = path.replace(/^\.\//, "");
  if (/README\.md$/i.test(base)) return `index.html${frag}`;
  if (/\.md$/i.test(base)) return `${base.replace(/\.md$/i, ".html")}${frag}`;
  return href;
}

export function renderBody(md) {
  let html = marked.parse(md, { gfm: true });
  // Heading anchors (h2–h6) so cross-page #fragment links resolve.
  html = html.replace(
    /<h([2-6])>([\s\S]*?)<\/h\1>/g,
    (_m, lvl, inner) =>
      `<h${lvl} id="${slugifyHeadingHtml(inner)}">${inner}</h${lvl}>`,
  );
  // Rewrite .md links to .html (and README → index, project README → GitHub).
  html = html.replace(
    /href="([^"]+)"/g,
    (_m, href) => `href="${esc(rewriteHref(href))}"`,
  );
  return html;
}

// The same hippo mark as website/index.html's nav logo, at the topbar's size.
export const LOGO_SVG = `<svg width="24" height="24" viewBox="0 0 512 512" role="img" aria-label="Chip Hippo"><rect x="0" y="0" width="512" height="512" rx="114" fill="#2F855A"/><circle cx="170" cy="146" r="40" fill="#FFFFFF"/><circle cx="342" cy="146" r="40" fill="#FFFFFF"/><rect x="144" y="140" width="224" height="190" rx="74" fill="#FFFFFF"/><rect x="118" y="260" width="276" height="150" rx="74" fill="#FFFFFF"/><circle cx="201" cy="198" r="17" fill="#1C1C1C"/><circle cx="311" cy="198" r="17" fill="#1C1C1C"/><rect x="186" y="320" width="140" height="52" rx="8" fill="#23272B"/><circle cx="186" cy="346" r="11" fill="#FFFFFF"/></svg>`;

const STYLE = `
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{--bg:#1c1c1c;--mantle:#161616;--crust:#101010;--surface-0:#2a2a2a;--surface-1:#383838;--overlay-0:#686868;--text:#e8e8e8;--subtext:#b0b0b0;--accent:#3fb950;--green:#56d364}
html{scroll-behavior:smooth}
body{font-family:"Segoe UI",system-ui,-apple-system,BlinkMacSystemFont,sans-serif;background:var(--bg);color:var(--text);line-height:1.65}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
code{font-family:"Cascadia Code","JetBrains Mono","Fira Code",monospace;font-size:.88em;background:var(--surface-0);padding:1px 6px;border-radius:4px;color:var(--text)}
pre{background:var(--crust);border:1px solid var(--surface-0);border-radius:10px;padding:14px 16px;overflow:auto;margin:16px 0}
pre code{background:none;padding:0}
kbd{font-family:inherit;font-size:.8em;background:var(--surface-0);border:1px solid var(--surface-1);border-bottom-width:2px;border-radius:5px;padding:1px 6px}
.topbar{position:sticky;top:0;z-index:10;height:58px;display:flex;align-items:center;justify-content:space-between;padding:0 24px;background:var(--mantle);border-bottom:1px solid var(--surface-0)}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;color:var(--accent);font-size:1.1rem}
.brand:hover{text-decoration:none}
.topbar .back{color:var(--subtext);font-size:.85rem}
.layout{max-width:1180px;margin:0 auto;display:grid;grid-template-columns:260px 1fr;gap:40px;padding:32px 24px 80px}
.sidebar{position:sticky;top:90px;align-self:start;max-height:calc(100vh - 110px);overflow:auto}
.sidebar-title{font-size:.7rem;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:var(--overlay-0);padding:0 12px 8px}
.doc-nav-link{display:block;padding:7px 12px;border-radius:7px;color:var(--subtext);font-size:.9rem;margin-bottom:2px}
.doc-nav-link:hover{background:var(--surface-0);color:var(--text);text-decoration:none}
.doc-nav-link--active{background:color-mix(in srgb,var(--accent) 16%,transparent);color:var(--accent);font-weight:600}
.content{min-width:0;max-width:760px}
.content h1{font-size:2.1rem;font-weight:800;letter-spacing:-1px;margin:0 0 20px;line-height:1.2}
.content h2{font-size:1.45rem;font-weight:700;margin:36px 0 12px;padding-top:12px;border-top:1px solid var(--surface-0)}
.content h3{font-size:1.12rem;font-weight:700;margin:26px 0 10px}
.content p,.content ul,.content ol,.content blockquote,.content table{margin:0 0 16px}
.content ul,.content ol{padding-left:24px}
.content li{margin:4px 0}
.content img{max-width:100%;height:auto;border:1px solid var(--surface-0);border-radius:10px;margin:8px 0}
.content blockquote{border-left:3px solid var(--accent);background:var(--mantle);padding:10px 16px;border-radius:0 8px 8px 0;color:var(--subtext)}
.content blockquote p:last-child{margin:0}
.content table{border-collapse:collapse;width:100%;font-size:.9rem;display:block;overflow:auto}
.content th,.content td{border:1px solid var(--surface-0);padding:8px 12px;text-align:left}
.content th{background:var(--mantle)}
.content hr{border:none;border-top:1px solid var(--surface-0);margin:28px 0}
@media(max-width:820px){.layout{grid-template-columns:1fr;gap:20px}.sidebar{position:static;max-height:none;border-bottom:1px solid var(--surface-0);padding-bottom:16px}}
`;

// What a page says about itself (site-meta.mjs): its opening paragraph as the
// description — a search result's snippet, and what an assistant reads first —
// and its own first screenshot as the share picture.
function page({ title, slug, body }) {
  const description = esc(
    describe(body) || `${title} — the Chip Hippo user guide.`,
  );
  const card = shareCard(firstImage(body));
  const nav = PAGES.map((p) => {
    const cls =
      p.slug === slug ? "doc-nav-link doc-nav-link--active" : "doc-nav-link";
    return `        <a class="${cls}" href="${outFile(p)}">${esc(p.title)}</a>`;
  }).join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="theme-color" content="#2F855A" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <title>${esc(title)} · Chip Hippo Guide</title>
  <meta name="description" content="${description}" />
  <link rel="canonical" href="${SITE_URL}/docs/${outFile({ slug })}" />
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="Chip Hippo" />
  <meta property="og:title" content="${esc(title)} · Chip Hippo Guide" />
  <meta property="og:description" content="${description}" />
  <meta property="og:url" content="${SITE_URL}/docs/${outFile({ slug })}" />
${card}
  <meta name="twitter:title" content="${esc(title)} · Chip Hippo Guide" />
  <meta name="twitter:description" content="${description}" />
  <style>${STYLE}</style>
</head>
<body>
  <header class="topbar">
    <a class="brand" href="/">${LOGO_SVG}<span>Chip Hippo</span></a>
    <a class="back" href="/">← Back to site</a>
  </header>
  <div class="layout">
    <nav class="sidebar" aria-label="User guide">
      <div class="sidebar-title">User Guide</div>
${nav}
    </nav>
    <main class="content">
${body}
    </main>
  </div>
</body>
</html>
`;
}

// ── Build ─────────────────────────────────────────────────────────────────────
// Only run the website build when invoked directly (`node scripts/build-docs.mjs`).
// When imported (e.g. by build-pdf.mjs, which reuses PAGES + renderBody), skip
// the side-effects so importing the module never rewrites website/docs.
const IS_MAIN =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;

if (IS_MAIN) {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  const described = []; // {title, url, description} — llms.txt's lines
  for (const p of PAGES) {
    const mdPath = resolve(SRC, `${p.file ?? p.slug}.md`);
    if (!existsSync(mdPath)) {
      console.warn(`! missing ${mdPath} — skipping`);
      continue;
    }
    const body = renderBody(readFileSync(mdPath, "utf8"));
    writeFileSync(
      resolve(OUT, outFile(p)),
      page({ title: p.title, slug: p.slug, body }),
    );
    described.push({
      title: p.title,
      url: `${SITE_URL}/docs/${outFile(p)}`,
      description: describe(body),
    });
  }

  if (existsSync(resolve(SRC, "images"))) {
    cpSync(resolve(SRC, "images"), resolve(OUT, "images"), {
      recursive: true,
    });
  }

  // Sitemap: homepage + top-level marketing/legal pages + every guide page.
  const urls = [
    `${SITE_URL}/`,
    `${SITE_URL}/chips.html`,
    `${SITE_URL}/releases.html`,
    `${SITE_URL}/privacy.html`,
    `${SITE_URL}/gallery/`,
    `${SITE_URL}/code-signing-policy.html`,
    ...PAGES.map((p) => `${SITE_URL}/docs/${outFile(p)}`),
  ];
  const sitemap =
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.map((u) => `  <url><loc>${u}</loc></url>`).join("\n") +
    `\n</urlset>\n`;
  writeFileSync(resolve(ROOT, "website/sitemap.xml"), sitemap);

  // llms.txt (llmstxt.org): the site in plain Markdown for an AI assistant —
  // what Chip Hippo is, then every page with the sentence that describes it.
  const line = ({ title, url, description }) =>
    `- [${title}](${url})${description ? `: ${description}` : ""}`;
  const llms = [
    "# Chip Hippo",
    "",
    "> Chip Hippo is a free, open-source breadboard designer and simulator for 74LS TTL and CD4000 CMOS logic circuits. Place breadboards, DIP chips, wires, switches and LEDs on a virtual desk, press Run, and the simulation traces every net. It runs on macOS, Windows and Linux, and in a browser with nothing to install; it works offline, with no account and no telemetry.",
    "",
    "It simulates 74LS and CD4000 logic, memory chips (RAM, ROM, EEPROM), the W65C02 and Z80A processors, 555 and other timers, discretes (resistors, capacitors, inductors, diodes, transistors, LEDs, 7-segment displays, LCDs), op-amps, regulators and relays. Spice Lite is a second, analog engine that solves voltages and currents. It also has a logic analyzer, a multimeter, a schematic view, a 3D view, KiCad export, an Arduino serial link, custom chips written in a Verilog subset and an optional AI circuit builder. Its library covers the chips of well-known breadboard projects — Ben Eater's 8-bit computer (74LS189 RAM, 74LS173 registers, 74LS245 bus transceivers, 74LS161 counter, 28C16 EEPROM) and 6502 computer (W65C02, W65C22, 28C256 EEPROM, 16×2 LCD) — so a build can be tried before real parts are wired.",
    "",
    "## Start here",
    "",
    line({ title: "Home and downloads", url: `${SITE_URL}/`, description: "What Chip Hippo does, with installers for macOS, Windows and Linux." }), // prettier-ignore
    line({ title: "Run it in a browser", url: `${SITE_URL}/desktop/`, description: "The same app as a web page, nothing to install." }), // prettier-ignore
    line({ title: "Supported chips", url: `${SITE_URL}/chips.html`, description: "Every chip the app simulates, by family." }), // prettier-ignore
    line({ title: "Circuit gallery", url: `${SITE_URL}/gallery/`, description: "Circuits built in Chip Hippo, to open in a browser or download." }), // prettier-ignore
    line({ title: "Release notes", url: `${SITE_URL}/releases.html`, description: "What changed in every release." }), // prettier-ignore
    line({ title: "Source code", url: "https://github.com/jfigge/chiphippo", description: "GPL-3.0-or-later, on GitHub." }), // prettier-ignore
    "",
    "## User guide",
    "",
    ...described.map(line),
    "",
    "## Optional",
    "",
    line({ title: "Privacy", url: `${SITE_URL}/privacy.html`, description: "No accounts, no telemetry, no tracking." }), // prettier-ignore
    line({ title: "Code signing policy", url: `${SITE_URL}/code-signing-policy.html`, description: "How release binaries are built and signed." }), // prettier-ignore
    "",
  ].join("\n");
  writeFileSync(resolve(ROOT, "website/llms.txt"), llms);

  console.log(
    `Built ${PAGES.length} guide pages → website/docs/, copied images, wrote website/sitemap.xml and website/llms.txt`,
  );
}
