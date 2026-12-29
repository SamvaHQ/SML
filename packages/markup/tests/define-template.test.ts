import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import { TEMPLATE_ID_PATTERN, TEMPLATE_NAME_PATTERN } from "../src/template";

describe("template ids", () => {
  it("are lowercase kebab-case of at most 100 characters", () => {
    for (const id of ["a", "order-shipped", "a1-2b", "a".repeat(100)])
      expect([id, TEMPLATE_ID_PATTERN.test(id)]).toEqual([id, true]);
    for (const id of [
      "Order",
      "order_shipped",
      "order--x",
      "-order",
      "order-",
      "",
      "a".repeat(101),
    ])
      expect([id, TEMPLATE_ID_PATTERN.test(id)]).toEqual([id, false]);
  });

  const compile = (directory: string, id?: string) => {
    const entry = `templates/${directory}/sms.txt`;
    return compileTemplate({
      files: { [entry]: "Hi" },
      entry,
      assetBase: "https://assets.example",
      ...(id === undefined ? {} : { id }),
    });
  };

  it("come from the path or the id option, and a compile refuses one that is not an id", async () => {
    expect((await compile("shipped")).template?.template).toBe("shipped-sms");
    expect((await compile("shipped", "order-shipped")).template?.template).toBe("order-shipped");
    for (const refused of [compile("Order_Shipped"), compile("shipped", "Order_Shipped")]) {
      const { template, diagnostics } = await refused;
      expect(template).toBeUndefined();
      expect(diagnostics.map((item) => [item.code, item.severity])).toEqual([
        ["invalid-template-id", "error"],
      ]);
      expect(diagnostics[0]!.fix).toBeDefined();
    }
  });
});

describe("example names", () => {
  it("are one plain path segment", () => {
    for (const name of ["standard", "_draft", "v1.2", "A-b_c"])
      expect([name, TEMPLATE_NAME_PATTERN.test(name)]).toEqual([name, true]);
    for (const name of ["", ".", "..", "../x", "a/b", "-a", "a b"])
      expect([name, TEMPLATE_NAME_PATTERN.test(name)]).toEqual([name, false]);
  });
});
