import { describe, expect, it } from "vitest";
import { formatKobo, formatStroops, koboToInputValue, nairaInputToKobo } from "./format";

describe("formatKobo", () => {
  it("formats a whole-naira amount with the naira symbol and thousands separators", () => {
    expect(formatKobo(123_456_00)).toBe("₦123,456");
  });

  it("rounds to the nearest naira", () => {
    expect(formatKobo(150_50)).toBe("₦151");
  });

  it("formats zero", () => {
    expect(formatKobo(0)).toBe("₦0");
  });
});

describe("nairaInputToKobo", () => {
  it("parses a plain number string", () => {
    expect(nairaInputToKobo("1500")).toBe(150_000);
  });

  it("strips thousands-separator commas", () => {
    expect(nairaInputToKobo("20,000")).toBe(2_000_000);
  });

  it("returns 0 for empty, zero, negative, or non-numeric input", () => {
    expect(nairaInputToKobo("")).toBe(0);
    expect(nairaInputToKobo("0")).toBe(0);
    expect(nairaInputToKobo("-500")).toBe(0);
    expect(nairaInputToKobo("abc")).toBe(0);
  });
});

describe("formatStroops", () => {
  it("renders a fractional asset amount without float rounding", () => {
    expect(formatStroops("123333334")).toBe("12.3333334");
  });

  it("trims trailing zeroes and whole amounts", () => {
    expect(formatStroops("10000000")).toBe("1");
    expect(formatStroops("15000000")).toBe("1.5");
  });

  it("renders the smallest unit", () => {
    expect(formatStroops("1")).toBe("0.0000001");
  });

  it("accepts a bigint and rejects negative values", () => {
    expect(formatStroops(123333334n)).toBe("12.3333334");
    expect(() => formatStroops("-1")).toThrow(/negative/);
  });
});

describe("koboToInputValue", () => {
  it("converts kobo to a plain naira string", () => {
    expect(koboToInputValue(2_000_000)).toBe("20000");
  });

  it("returns an empty string for zero or undefined", () => {
    expect(koboToInputValue(0)).toBe("");
    expect(koboToInputValue(undefined)).toBe("");
  });
});
