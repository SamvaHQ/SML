import { describe, expect, it } from "@effect/vitest";

import { compileTemplate, literalLimits } from "../src/compiler";

const DIR = "templates/trip";

const limitsOf = async (prepare: string, body: string) => {
  const { template, diagnostics } = await compileTemplate({
    files: {
      [`${DIR}/prepare.js`]: prepare,
      [`${DIR}/email.html`]: `<title>Trip</title>\n${body}\n`,
      [`${DIR}/examples/standard.json`]: JSON.stringify({
        total: 40,
        walks: [{ id: "a", trail: "Pier", stops: [{ id: "x", minutes: 3 }] }],
      }),
    },
    entry: `${DIR}/email.html`,
    assetBase: "https://assets.example",
    tailwind: false,
  });
  expect(diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
  const { rows, values } = literalLimits(template!);
  return { rows: Object.fromEntries(rows), values: Object.fromEntries(values) };
};

const ROWS = '<p data-each="walk in view.walks" data-key="walk.id">{{ walk.trail }}</p>';

describe("the numbers a preparation is written with", () => {
  it("are followed to the list they cut and the value they are compared with", async () => {
    expect(
      await limitsOf(
        `export function prepare({ walks, total }) {
  const near = walks.filter((walk) => walk.trail !== "");
  return { walks: near.slice(0, 3), more: walks.length > 5, free: total >= 50 };
}
`,
        `${ROWS}<p data-if="view.more">More</p><p data-if="view.free">Free</p>`,
      ),
    ).toEqual({ rows: { walks: [0, 3, 5] }, values: { total: [50] } });
  });

  it("are followed through a row, and left alone where they are about something computed", async () => {
    expect(
      await limitsOf(
        `export function prepare({ walks }) {
  return {
    walks: walks.map((walk) => ({
      id: walk.id,
      trail: walk.trail.slice(0, 9),
      long: walk.stops.length > 2,
      slow: walk.stops.reduce((sum, stop) => sum + stop.minutes, 0) > 60,
    })),
  };
}
`,
        '<div data-each="walk in view.walks" data-key="walk.id"><p>{{ walk.trail }}</p><p data-if="walk.long">Long</p><p data-if="walk.slow">Slow</p></div>',
      ),
    ).toEqual({ rows: { "walks.*.stops": [2], "walks.*.trail": [0, 9] }, values: {} });
  });

  it("are none without a preparation", async () => {
    const { template } = await compileTemplate({
      files: { "templates/a/sms.txt": "Hi\n" },
      entry: "templates/a/sms.txt",
      assetBase: "https://assets.example",
    });
    expect(literalLimits(template!)).toEqual({ rows: new Map(), values: new Map() });
  });
});
