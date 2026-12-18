// gallery.js — the gallery page's own script: the shared grid
// (lib/gallery-view.js, copied from src/web/scripts/gallery/ by
// scripts/build-gallery.mjs) over this site's index.json, in English.

import { GalleryView } from "./lib/gallery-view.js";
import { normalizeIndex } from "./lib/index-format.js";
import {
  entryIdFromHash,
  entryPageUrl,
  normalizeEntry,
} from "./lib/entry-format.js";

const WORDS = {
  loading: "Loading the gallery…",
  failed: "The gallery could not be loaded. Try again in a moment.",
  empty: "Nothing matches.",
  search: "Search the gallery",
  allTags: "All tags",
  allLevels: "All levels",
  allEngines: "Both engines",
  "level.beginner": "Beginner",
  "level.intermediate": "Intermediate",
  "level.advanced": "Advanced",
  "engine.logic": "Logic",
  "engine.spice": "Spice Lite",
  by: "by {author}",
  factChips: { one: "{count} chip", other: "{count} chips" },
  factParts: { one: "{count} part", other: "{count} parts" },
  close: "Close",
  linkCopied: "Link copied",
};

/** A word by key, `{name}`s filled; a {one, other} pair picks by `count`. */
const say = (key, params = {}) => {
  const word = WORDS[key] ?? key;
  const text = typeof word === "string" ? word : params.count === 1 ? word.one : word.other; // prettier-ignore
  return text.replace(/\{(\w+)\}/g, (_m, k) => String(params[k] ?? ""));
};

const json = async (url) => {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
};

const entryUrl = (id, file) => `entries/${encodeURIComponent(id)}/${file}`;

// The published page carries the entries as a plain list in the grid's place
// (scripts/build-gallery.mjs `--static`), for a reader that runs no script;
// the view draws over it.
const root = document.getElementById("gallery");
root.replaceChildren();

const view = new GalleryView({
  root,
  source: {
    index: async () => normalizeIndex(await json("index.json")),
    entry: async (id) => normalizeEntry(await json(entryUrl(id, "entry.json"))),
    // The page is dark, so the dark desk's picture — or, for an entry
    // published before there were two, the light one.
    thumbUrl: (entry) => [
      entryUrl(entry.id, "thumb-dark.png"),
      entryUrl(entry.id, "thumb.png"),
    ],
  },
  say,
  actions: [
    {
      id: "open",
      label: "Open in browser",
      href: (entry) => `/desktop/?gallery=${encodeURIComponent(entry.id)}`,
    },
    // The installed app, by its `chiphippo://` link (a release from the
    // gallery work's Phase 4 on registers it). A page cannot tell whether
    // the app is installed, so it never tries: Download is the fallback.
    {
      id: "desktop",
      label: "Open in desktop app",
      href: (entry) => `chiphippo://gallery/${encodeURIComponent(entry.id)}`,
    },
    {
      id: "download",
      label: "Download",
      href: (entry) => entryUrl(entry.id, "design.desktop.chiphippo"),
      download: (entry) => `${entry.id}.desktop.chiphippo`,
    },
    // The design's own link — this page, opened on it (below) — to send to
    // someone: the same address the app's Copy link gives.
    { id: "link", label: "Copy link", copy: (entry) => entryPageUrl(entry.id) },
    // A mail to the maintainer naming the entry — the address and words the
    // app's Report uses (src/app/gallery/sources.js `reportUrl`).
    {
      id: "report",
      label: "Report",
      quiet: true,
      href: (entry) =>
        `mailto:hippoherd@gmail.com?subject=${encodeURIComponent(`Gallery report: ${entry.id}`)}` + // prettier-ignore
        `&body=${encodeURIComponent(`Design: ${entry.id}\n\nWhat is wrong with it:\n`)}`, // prettier-ignore
    },
  ],
  // The address bar follows the detail, so it is the design's link too.
  onShow: (entry) => {
    const want = entry ? `#${entry.id}` : "";
    if (location.hash !== want) {
      history.replaceState(null, "", want || location.pathname + location.search); // prettier-ignore
    }
  },
});

/** Open the design the address names (`#<id>`, entry-format.js). */
const openFromHash = () => {
  const id = entryIdFromHash(location.hash);
  if (id) view.open(id);
};
void view.load().then(openFromHash);
addEventListener("hashchange", openFromHash);
