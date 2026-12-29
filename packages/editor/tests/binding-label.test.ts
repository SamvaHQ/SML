import { describe, expect, it } from "@effect/vitest";

import { bindingName, bindingPath, renderedSamples } from "../src/chrome/binding-label";

describe("binding names", () => {
  it("reads a plain path, and refuses anything worked out", () => {
    expect(bindingPath("{product.shortName}")).toEqual(["product", "shortName"]);
    expect(bindingPath("order.items[0].name")).toEqual(["order", "items", "0", "name"]);
    expect(bindingPath("total.toFixed(2)")).toBeNull();
    expect(bindingPath('vip ? "VIP" : ""')).toBeNull();
  });

  it("says the path the way an author would", () => {
    expect(bindingName(["input", "product", "shortName"])).toBe("Product short name");
    expect(bindingName(["input", "firstName"])).toBe("First name");
    expect(bindingName(["props", "claimUrl"])).toBe("Claim URL");
    expect(bindingName(["input", "product", "productName"])).toBe("Product name");
    expect(bindingName(["item", "name"])).toBe("Item name");
    expect(bindingName(["shortName"])).toBe("Short name");
    expect(bindingName(["input", "items", "0", "name"])).toBe("Items name");
  });
});

describe("binding samples", () => {
  it("reads what a binding rendered as from the element's text", () => {
    expect(
      renderedSamples("Your Apple Watch passed inspection", ["Your ", null, " passed inspection"]),
    ).toEqual(["Apple Watch"]);
    expect(renderedSamples("Hi Maya, order PRV-1", ["Hi ", null, ", order ", null])).toEqual([
      "Maya",
      "PRV-1",
    ]);
    // Two bindings side by side cannot be told apart.
    expect(renderedSamples("MayaLee", [null, null])).toEqual([null, null]);
    expect(renderedSamples("Something else", ["Your ", null, " passed"])).toEqual([null]);
  });
});
