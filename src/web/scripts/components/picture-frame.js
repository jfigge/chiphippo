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

// picture-frame.js — draw a desktop as an SVG, off screen.
//
// Desktop ▸ Export's SVG and PDF entries want a desktop DRAWN — by the same
// views that draw it on the desk, so a picture can never disagree with the
// app — but not the desk on screen: that one is zoomed, may be running, has a
// selection, and shows one desktop of several. So the drawing happens in a
// page of its own, `picture.html`, loaded in an <iframe> for the length of
// one export: it builds a desk (or a schematic) from the document it is
// handed, draws it (scripts/picture.js → components/picture-svg.js) and
// answers with the SVG. Any desktop can be drawn, from any view, and nothing
// on screen moves.
//
// The frame is laid out but never seen: it sits far off the left edge, inert,
// and is removed whatever the answer.

import { currentCatalog } from "../i18n.js";

/** The page that draws (beside index.html). */
const FRAME_URL = "picture.html";
/** How long a drawing may take before it is given up on. A busy desk draws
    in a fraction of a second; this is for a frame that never answers. */
const TIMEOUT_MS = 30000;

/**
 * Draw one desktop.
 *
 * @param {object} job
 * @param {"breadboard"|"schematic"} job.view - what to draw.
 * @param {object} job.doc - the desktop's plain document.
 * @param {object[]} [job.customChips] - the custom chips it may name.
 * @param {string} [job.title] - the picture's title (the desktop's name).
 * @param {object} [env] - the page to work in (a test's).
 * @returns {Promise<{ok:true, svg:string, width:number, height:number} |
 *   {ok:false, code:"empty"|"failed"|"timeout", error?:string}>}
 */
export function drawDesktopPicture(
  { view, doc, customChips = [], title = "" },
  { document: page = document, timeoutMs = TIMEOUT_MS } = {},
) {
  const win = page.defaultView;
  return new Promise((resolve) => {
    const frame = page.createElement("iframe");
    frame.className = "picture-frame";
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("tabindex", "-1");
    frame.inert = true;

    let timer = null;
    const finish = (answer) => {
      win.clearTimeout(timer);
      win.removeEventListener("message", onMessage);
      frame.remove();
      resolve(answer);
    };
    const onMessage = (event) => {
      // Only the frame made here is listened to: any page can post a message.
      if (event.source !== frame.contentWindow) return;
      const data = event.data;
      if (data?.type === "chiphippo:picture-ready") {
        frame.contentWindow.postMessage(
          {
            type: "chiphippo:picture",
            view,
            doc,
            customChips,
            title,
            // The frame has no bridge to ask main for one.
            catalog: currentCatalog(),
          },
          "*",
        );
      } else if (data?.type === "chiphippo:picture-done") {
        finish(
          data.ok === true && typeof data.svg === "string"
            ? { ok: true, svg: data.svg, width: data.width, height: data.height } // prettier-ignore
            : { ok: false, code: data.code === "empty" ? "empty" : "failed", error: data.error }, // prettier-ignore
        );
      }
    };
    win.addEventListener("message", onMessage);
    timer = win.setTimeout(
      () => finish({ ok: false, code: "timeout" }),
      timeoutMs,
    );
    frame.src = FRAME_URL;
    page.body.append(frame);
  });
}
