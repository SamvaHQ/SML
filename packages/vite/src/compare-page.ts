import {
  CAPTURE_DIRECTORY,
  type ClientCapture,
  type ComparedMessage,
  type ExportComparison,
} from "./export-compare";
import type { MessageChange } from "./message-diff";

// The page `sml compare --out` writes: what changed in words, then the two exported pages side by
// side, then any captures under a label that says what each one is worth. It links to the exports
// and holds no script, so it opens from disk.

const escape = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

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
    : `<tr><td>${part[0]!.toUpperCase()}${part.slice(1)}</td><td>${escape(before ?? "—")}</td><td>${escape(after ?? "—")}</td></tr>`;

const KINDS: Readonly<Record<ClientCapture["kind"], string>> = {
  client: "Client capture",
  browser: "Browser render, not an inbox test",
  synthetic: "Synthetic example, not evidence",
};

const captured = (side: string, base: string, capture: ClientCapture | undefined): string =>
  `<figure><figcaption>${side}${capture === undefined ? ": not captured" : `, ${escape(capture.capturedAt)}`}</figcaption>${
    capture === undefined
      ? ""
      : `<img src="${escape(`${base}/${CAPTURE_DIRECTORY}/${capture.image.file}`)}" alt="${escape(`${side}: ${capture.message.template} in ${capture.client.name}`)}">`
  }</figure>`;

const shown = (side: string, base: string, file: string | undefined): string =>
  `<figure><figcaption>${side}${file === undefined ? ": not in this export" : ""}</figcaption>${
    file === undefined
      ? ""
      : `<iframe sandbox title="${escape(`${side}: ${file}`)}" src="${escape(`${base}/${file}`)}"></iframe><p><a href="${escape(`${base}/${file}`)}">Open the page</a></p>`
  }</figure>`;

const section = (message: ComparedMessage, before: string, after: string): string => `<section>
<h2>${escape(message.template)}, ${escape(message.example)}</h2>
<p class="quiet">${message.status === "same" ? "The same bytes" : message.status[0]!.toUpperCase() + message.status.slice(1)} · ${escape(message.entry)}</p>
${message.changes.length === 0 ? "" : `<table><thead><tr><th scope="col">Part</th><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody>${message.changes.map(changeRow).join("")}</tbody></table>`}
<h3>Exported files in this browser, not an inbox test</h3>
<div class="pair">${shown("Before", before, message.files.before)}${shown("After", after, message.files.after)}</div>
${message.captures
  .map((pair) => {
    const one = (pair.after ?? pair.before)!;
    return `<h3>${KINDS[one.kind]}: ${escape(one.client.name)} on ${escape(one.client.platform)}, ${one.viewport.width}×${one.viewport.height}, ${one.theme}, images ${one.images}</h3>
<div class="pair">${captured("Before", before, pair.before)}${captured("After", after, pair.after)}</div>`;
  })
  .join("\n")}
</section>`;

/** A page about one comparison. `before` and `after` are the exports, relative to the page. */
export const comparisonPage = (
  { messages, diagnostics }: ExportComparison,
  before: string,
  after: string,
): string => {
  const differing = messages.filter(({ status }) => status !== "same");
  const relevant = messages.filter(
    ({ status, captures }) => status !== "same" || captures.length > 0,
  );
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>What changed</title><style>${STYLE}</style></head>
<body>
<h1>What changed</h1>
<p class="quiet">${differing.length} of ${messages.length} rendered examples differ between ${escape(before)} and ${escape(after)}.</p>
${diagnostics.length === 0 ? "" : `<section><h2>Left out</h2><ul>${diagnostics.map((item) => `<li>${escape(item.message)}</li>`).join("")}</ul></section>`}
${relevant.map((message) => section(message, before, after)).join("\n")}
</body>
</html>
`;
};
