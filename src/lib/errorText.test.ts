import { describe, expect, it } from "vitest";
import { errorText } from "./errorText";

describe("errorText", () => {
  it("reads the wallet kit's plain-object rejections", () => {
    expect(errorText({ code: -4, message: "The user rejected this request." }, "x")).toBe("The user rejected this request.");
  });
  it("explains a dropped connection in plain words", () => {
    expect(errorText(new TypeError("Failed to fetch"), "x")).toMatch(/internet/);
  });
  it("explains a missing USDC trustline", () => {
    expect(errorText(new Error("HostError: trustline entry is missing for account"), "x")).toMatch(/Add USDC/);
  });
  it("explains the token contract's error codes", () => {
    const sim = (code: number) => new Error(`Transaction simulation failed: "HostError: Error(Contract, #${code})"`);
    expect(errorText(sim(13), "x")).toMatch(/Add USDC/);
    expect(errorText(sim(10), "x")).toMatch(/isn't enough/);
    expect(errorText(sim(3), "Can't pay right now")).toBe("Can't pay right now");
  });
  it("never shows a raw SDK dump", () => {
    expect(errorText(new Error("Simulation failed\n{\"a\":1}"), "Payment failed")).toBe("Payment failed");
    expect(errorText(undefined, "Payment failed")).toBe("Payment failed");
  });
});
