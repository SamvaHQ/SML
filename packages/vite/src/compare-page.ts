import { escapeAttribute as escape } from "@samva/markup/render";

import { reported } from "./cli-findings";
import {
  CAPTURE_DIRECTORY,
  captureLabel,
  isWorthShowing,
  notes,
  summary,
  type ClientCapture,
  type ComparedMessage,
  type ExportComparison,
  type ExportFinding,
} from "./export-compare";
import type { MessageChange } from "./message-diff";

// The page `sml compare --out` writes: what changed in words, then the two exported pages side by
// side, then any captures under a label that says what each one is worth. It links to the exports
// and holds no script, so it opens from disk.

const STYLE = `
:root{color-scheme:light dark;--ink:light-dark(#1b1d1c,#eceeec);--quiet:light-dark(#5b625f,#a5adaa);--line:light-dark(#dcdfdd,#353b39);--ground:light-dark(#fff,#151817)}
body{margin:0 auto;max-width:1360px;padding:32px 24px 96px;background:var(--ground);color:var(--ink);font:15px/1.5 system-ui,sans-serif}
h1{font-size:24px;line-height:1.25;margin:0 0 4px}h2{font-size:18px;margin:0}h3{font-size:14px;margin:24px 0 8px}
p{margin:0}.quiet{color:var(--quiet)}section{margin-top:40px;padding-top:24px;border-top:1px solid var(--line)}
table{border-collapse:collapse;width:100%;margin-top:12px}th,td{padding:8px 12px 8px 0;border-top:1px solid var(--line);text-align:left;vertical-align:top;overflow-wrap:anywhere}th{font-weight:500;color:var(--quiet)}
.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:24px;margin-top:16px}figure{margin:0;min-width:0}figcaption{margin-bottom:8px;color:var(--quiet)}
iframe{width:100%;height:720px;border:1px solid var(--line);background:#fff}img{max-width:100%;border:1px solid var(--line)}a{color:inherit}
`;

const changeRow = ({ part, before, after }: MessageChange): string =>
  part === "appearance"
    ? `<tr><td>Appearance</td><td colspan="2">The words, links and images are the same.</td></tr>`
    : `<tr><td>${capitalized(part)}</td><td>${escape(before ?? "—")}</td><td>${escape(after ?? "—")}</td></tr>`;

const capitalized = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** A folder's name can hold characters that mean something else in an address. */
const address = (...parts: readonly string[]): string =>
  escape(parts.join("/").split("/").map(encodeURIComponent).join("/"));

const captured = (side: string, base: string, capture: ClientCapture | undefined): string =>
  `<figure><figcaption>${side}${capture === undefined ? ": not captured" : `, ${escape(capture.capturedAt)}`}</figcaption>${
    capture === undefined
      ? ""
      : `<img src="${address(base, CAPTURE_DIRECTORY, capture.image.file)}" alt="${escape(`${side}: ${capture.message.template} in ${capture.client.name}`)}">`
  }</figure>`;

// The frame runs no script. It keeps its origin because a page without one may not load its images
// from disk.
const shown = (side: string, base: string, file: string | undefined): string =>
  `<figure><figcaption>${side}${file === undefined ? ": not in this export" : ""}</figcaption>${
    file === undefined
      ? ""
      : `<iframe sandbox="allow-same-origin" title="${escape(`${side}: ${file}`)}" src="${address(base, file)}"></iframe><p><a href="${address(base, file)}">Open the page</a></p>`
  }</figure>`;

const section = (message: ComparedMessage, before: string, after: string): string => `<section>
<h2>${escape(message.template)}, ${escape(message.example)}</h2>
<p class="quiet">${message.status === "same" ? "The same bytes" : message.status === "failed" ? "Not compared" : capitalized(message.status)} · ${escape(message.entry)}</p>
${notes(message)
  .map((note) => `<p>${escape(note)}</p>`)
  .join("")}
${message.changes.length === 0 ? "" : `<table><thead><tr><th scope="col">Part</th><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody>${message.changes.map(changeRow).join("")}</tbody></table>`}
<h3>Exported files in this browser, not an inbox test</h3>
<div class="pair">${shown("Before", before, message.files.before)}${shown("After", after, message.files.after)}</div>
${message.captures
  .map((pair) => {
    const one = (pair.after ?? pair.before)!;
    return `<h3>${escape(capitalized(captureLabel(one)))}</h3>
<div class="pair">${captured("Before", before, pair.before)}${captured("After", after, pair.after)}</div>`;
  })
  .join("\n")}
</section>`;

/** What is wrong with one of the exports, and where to put it right. */
const problems = (
  side: ExportFinding["export"],
  name: string,
  diagnostics: readonly ExportFinding[],
): string => {
  const wrong = diagnostics.filter((item) => item.export === side);
  return wrong.length === 0
    ? ""
    : `<section><h2>Errors in ${escape(name)}</h2><ul>${wrong
        .map((item) => {
          const { message, fix, file, line } = reported(item);
          return `<li>${file === undefined ? "" : `${escape(file)}:${line} `}${escape(message)}${fix === undefined ? "" : ` ${escape(fix)}`}</li>`;
        })
        .join("")}</ul></section>`;
};

/** A page about one comparison. `before` and `after` are the exports, relative to the page. */
export const comparisonPage = (
  { messages, diagnostics }: ExportComparison,
  before: string,
  after: string,
): string => {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>What changed</title><style>${STYLE}</style></head>
<body>
<h1>What changed</h1>
<p class="quiet">Before is ${escape(before)} and after is ${escape(after)}. ${escape(summary(messages).join(" "))}</p>
${problems("before", before, diagnostics)}${problems("after", after, diagnostics)}
${messages
  .filter(isWorthShowing)
  .map((message) => section(message, before, after))
  .join("\n")}
</body>
</html>
`;
};
