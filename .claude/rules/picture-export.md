---
paths:
  - "src/web/picture.html"
  - "src/web/scripts/picture.js"
  - "src/web/scripts/components/picture-svg.js"
  - "src/web/scripts/components/picture-frame.js"
  - "src/web/scripts/components/desktop-exporter.js"
  - "src/web/scripts/model/export/picture.js"
  - "src/app/picture-pdf.js"
  - "src/app/ipc/export.js"
  - "src/web/docs/exporting.md"
---

## Picture export

**Desktop ▸ Export ▸ Breadboard / Schematic as SVG / PDF** (2026-12-18, no feature
number; the vector half of the deferred Feature 160. The idea came from the fork
`gudrbtngus/chiphippo-extended`; the implementation is our own and shares no code with
it — do not copy from that fork, its author's code is theirs). Four menu entries, one
per `PICTURES` id (`model/export/picture.js`): `breadboard-svg`, `breadboard-pdf`,
`schematic-svg`, `schematic-pdf` — the `desktop-export-to` payloads.

- **A picture is what the app's own views draw, read back as one SVG**
  (`components/picture-svg.js` `drawPicture`). No second renderer: a board, a chip, a
  wire is drawn once, by its view, and the picture can never disagree with the desk.
  The walk writes each small SVG as a group carrying its `getScreenCTM` with the
  surface's camera taken out, each element with the paint it RESOLVED to (computed
  style → plain attributes, only where it differs from what it inherits), and redraws
  the few HTML boxes (a note's background as a rect, its text as `<text>` a line at a
  time, a canvas as an embedded PNG). `xlink:href` and hex + opacity (never `rgba()`)
  because drawing programs read those.
- **What paints nothing is left out** — that rule, not a class list, is what keeps hit
  strokes, hidden badges and at-rest handles out. `skip` (in `scripts/picture.js`) names
  only what DOES paint and is the editor's: `.layer-overlay`, `.wire-point`,
  `.bus-end-handle`; the schematic's hint, tools and zoom cluster. A new affordance that
  is visible at rest needs adding there.
- **Ids are prefixed per drawing** (`d<n>-`): every board's pattern may be called the
  same thing, and they all land in one file.
- **The extent is the OUTPUT's** `getBBox()` (the written SVG, parked in the page for
  the question), padded by the widest stroke — never the source's, which holds hit
  areas.
- **It is drawn OFF SCREEN, in a page of its own** (`picture.html` → `scripts/picture.js`,
  loaded in an `<iframe class="picture-frame">` by `components/picture-frame.js`). A
  second `DeskController` in the app's own page would share its document ids, the
  catalog's custom chips and every `window` listener, and has no teardown; a frame has
  its own of each and all of it goes when the frame is removed. So any desktop exports
  from any view, with no tab switch and nothing on screen moving. The frame has NO
  bridge (a preload runs in the top frame only): the document, the custom chips it
  places and the i18n catalog arrive in one `postMessage`, and the SVG comes back in
  another (`chiphippo:picture-ready` / `chiphippo:picture` / `chiphippo:picture-done`;
  the host answers only its own frame's `event.source`).
- **The picture is the DOCUMENT**: stopped (unlit LEDs, a blank LCD and meter),
  unselected, at zoom 1, always the LIGHT appearance (`data-theme="light"` on
  `picture.html`) on no background. Not the live desk — a running circuit's lamps are
  not in it, by design.
- **Fonts**: an SVG names the app's faces and embeds none (Inter is 875 KB, drawing
  programs ignore an embedded face, and the monospace labels are the system's anyway).
  The PDF's print page is given Inter as a `data:` face, and Chromium subsets what was
  used into the file.
- **Main** (`app/ipc/export.js`): formats `svg` and `pdf`, one file each, by NAME as
  ever; the text is the SVG in both cases. `checkPicture` (`app/picture-pdf.js`) must
  pass before anything is written or loaded — an SVG root stating its pixel size, no
  script/handler/foreignObject/style element, links only `#id` or `data:image/…`,
  `url()` only `#id`; it reads the MARKUP only (a note's text may say anything). A PDF
  is `renderPdf`: the SVG inline in a bare page of exactly its size (`@page`, CSP
  `default-src 'none'`), written to a temp file (a `data:` URL that long will not
  navigate), loaded in a hidden sandboxed window with its own session, fonts awaited,
  `printToPDF`, checked for one page, window destroyed and file removed whatever
  happens. The save panel comes FIRST (a cancel costs nothing), the print before the
  write (a failed print leaves the old file). A page larger than `MAX_PAGE_PX` is
  scaled to fit (`pageFor`).
- **The web build** offers the two SVGs only: a PDF needs a window to print from, so
  `project-tabs.js` gives the PDF entries no handler when `isWeb()` (an action with no
  handler is left out), and `renderPdf` refuses under `isWebBuild()`. `picture.html`
  gets the web preload like every page; it waits for a host that never comes, which is
  harmless — the frame asks main nothing.
- **Tests**: `tests/export-picture.test.js` (the values, the menu, the frame's
  protocol, the exporter), `app/tests/picture-pdf.test.js` and `export-ipc.test.js`.
  `drawPicture` itself needs a laid-out page and has no jsdom test: check it in the
  running app (draw through `drawDesktopPicture` over CDP, print with a small Electron
  script) on a desk with a meter, an LCD, a note, a bus and a custom chip.
- **Not done**: PNG; the live (running) desk; the 3D view; PDF on the web; Safari and
  Firefox were not run (Chrome and Electron were). MAS: untested in the sandbox — the
  temp file is in the container and `printToPDF` opens no panel.
