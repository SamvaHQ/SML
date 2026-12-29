import { describe, expect, it } from "@effect/vitest";

import { render, RenderError, type CompiledTemplate } from "../src/render";

const base = {
  template: "shipped-email",
  sources: ["templates/shipped/sms.txt", "templates/shipped/prepare.js"],
  schema: {
    type: "object",
    properties: { rows: { type: "array", items: { type: "object" } } },
    required: ["rows"],
  },
} as const;

const prepared: CompiledTemplate = {
  sml: 3,
  requires: ["preparation"],
  ...base,
  prepare: {
    steps: [
      {
        return: {
          record: [["total", { call: "length", args: [{ field: "rows", of: { get: "input" } }] }]],
        },
        src: [4, 3, 1],
      },
    ],
    needs: [{ path: ["rows"] }],
  },
  sms: { body: [{ bind: "$view.total" }, " rows"] },
};

const refusal = (template: unknown, input: unknown = { rows: [] }) => {
  try {
    render(template as CompiledTemplate, input, { target: "sms" });
  } catch (error) {
    if (RenderError.is(error)) return error.diagnostics[0];
    throw error;
  }
  throw new Error("rendered");
};

describe("a version 3 template", () => {
  it("shows the values its preparation computes", () => {
    expect(render(prepared, { rows: [1, 2] }, { target: "sms" }).text).toBe("2 rows");
  });

  it("survives a JSON round trip", () => {
    const again = JSON.parse(JSON.stringify(prepared)) as CompiledTemplate;
    expect(render(again, { rows: [1] }, { target: "sms" })).toEqual(
      render(prepared, { rows: [1] }, { target: "sms" }),
    );
  });

  it("names a required field the input leaves out before preparing anything", () => {
    expect(refusal(prepared, {})).toMatchObject({ code: "missing-input", path: "rows" });
  });

  it("locates a refused operation in the file the author wrote", () => {
    expect(refusal(prepared, { rows: 3 })).toMatchObject({
      code: "prepare-value",
      message: "`length` does not apply to a number. (templates/shipped/prepare.js:4:3)",
      src: [4, 3, 1],
    });
  });

  it.each([
    ["a later version", { ...prepared, sml: 4 }, "unsupported-version"],
    [
      "an unknown capability",
      { ...prepared, requires: ["preparation", "sound"] },
      "unsupported-capability",
    ],
    ["a use it does not declare", { ...prepared, requires: ["time-zone"] }, "invalid-ir"],
    ["no capability", { ...prepared, requires: [] }, "invalid-ir"],
    ["no list of capabilities", { ...prepared, requires: undefined }, "invalid-ir"],
    [
      "a version 2 template that prepares",
      { ...prepared, sml: 2, requires: undefined },
      "invalid-ir",
    ],
    ["a version 2 template with capabilities", { ...prepared, sml: 2 }, "invalid-ir"],
  ])("refuses %s", (_name, template, code) => {
    expect(refusal(template)?.code).toBe(code);
  });

  it("writes dates in the template's time zone unless a send names one", () => {
    const template: CompiledTemplate = {
      sml: 3,
      requires: ["time-zone"],
      ...base,
      timeZone: "Asia/Kolkata",
      sms: { body: [{ format: "time", args: ["2027-01-02T20:00:00Z"] }] },
    };
    const text = (timeZone?: string) =>
      render(template, { rows: [] }, { target: "sms", timeZone }).text;
    expect(text()).toContain("1:30");
    expect(text("UTC")).toContain("8:00");
  });
});
