import { describe, expect, it } from "@effect/vitest";

import { compileTemplate, inputUses } from "../src/compiler";

const DIR = "templates/trip";
const BADGE = "components/x-badge.html";

const FILES: Readonly<Record<string, string>> = {
  [BADGE]: '<div data-if="props.shown"><b>{{ props.label }}</b><slot></slot></div>\n',
  [`${DIR}/prepare.js`]: `export function prepare({ guide, stops, code }) {
  return { hasGuide: (guide ?? "") !== "", code: code.trim(), stops };
}
`,
  [`${DIR}/email.html`]: `<title>{{ city }}</title>
<p data-if="note">{{ note }}</p>
<x-badge data-bind-shown="view.hasGuide" data-bind-label="guide"><i data-if="note">{{ city }}</i></x-badge>
<p data-each="stop in stops" data-key="stop.id">{{ stop.place.name }}</p>
<p>{{ view.code }}</p>
`,
  [`${DIR}/examples/standard.json`]: JSON.stringify({
    city: "Oslo",
    guide: "Kim",
    note: "Bring boots",
    code: "A1",
    stops: [{ id: "a", place: { name: "Pier" } }],
  }),
};

const uses = async (path: string) => {
  const { trace, diagnostics } = await compileTemplate({
    files: FILES,
    entry: `${DIR}/email.html`,
    assetBase: "https://assets.example",
    tailwind: false,
  });
  expect(diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
  const slice = ({ file, start, end }: { file: string; start: number; end: number }) =>
    FILES[file]!.slice(start, end);
  return inputUses(trace!, path).map(({ source, conditions }) => [
    slice(source),
    conditions.map((condition) => [slice(condition.source), condition.reads]),
  ]);
};

describe("the places that need a field", () => {
  it("leave out a place whose condition already asks for it", async () => {
    expect(await uses("note")).toEqual([]);
    expect(await uses("nothing")).toEqual([]);
  });

  it("name the attribute that passed it to a component, and the component's condition", async () => {
    expect(await uses("guide")).toEqual([
      ['data-bind-label="guide"', [['data-if="props.shown"', "view.hasGuide"]]],
    ]);
  });

  it("list the conditions around a slot's content from the inside out", async () => {
    expect(await uses("city")).toEqual([
      ["{{ city }}", []],
      [
        "{{ city }}",
        [
          ['data-if="note"', "note"],
          ['data-if="props.shown"', "view.hasGuide"],
        ],
      ],
    ]);
  });

  it("find a field of a row, its owner, and what a preparation cannot do without", async () => {
    expect(await uses("stops.*.place.name")).toEqual([["{{ stop.place.name }}", []]]);
    expect(await uses("stops.*.place")).toEqual([["{{ stop.place.name }}", []]]);
    expect(await uses("code")).toEqual([[expect.stringContaining("code"), []]]);
  });
});
