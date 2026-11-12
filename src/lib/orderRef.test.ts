import { describe, expect, it } from "vitest";
import { orderRefFromHex, orderRefToHex } from "./orderRef";

describe("orderRef", () => {
  it("hex round-trips exactly", () => {
    const original = new Uint8Array(32).fill(0x2a);
    const hex = orderRefToHex(original);
    expect(hex).toHaveLength(64);
    expect(orderRefFromHex(hex)).toEqual(original);
  });

  it("rejects a hex string of the wrong length", () => {
    expect(() => orderRefFromHex("abcd")).toThrow(/64/);
  });

  it("rejects non-hex characters, not just the wrong length", () => {
    expect(() => orderRefFromHex("zz".repeat(32))).toThrow(/hex characters/);
  });

  it("rejects a byte array of the wrong length when converting to hex", () => {
    expect(() => orderRefToHex(new Uint8Array(16))).toThrow(/32/);
  });
});
