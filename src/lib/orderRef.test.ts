import { describe, expect, it } from "vitest";
import { orderRefFromHex } from "./orderRef";

describe("orderRef", () => {
  it("rejects a hex string of the wrong length", () => {
    expect(() => orderRefFromHex("abcd")).toThrow(/64/);
  });

  it("rejects non-hex characters, not just the wrong length", () => {
    expect(() => orderRefFromHex("zz".repeat(32))).toThrow(/hex characters/);
  });
});
