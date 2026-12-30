import { describe, expect, it } from "vitest";
import { formatKobo, formatStroops, nairaInputToKobo, decimalToStroops, formatBalance, formatToken } from "./format";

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

describe("balances", () => {
  it("parses Horizon decimals exactly", () => {
    expect(decimalToStroops("842.1234567")).toBe(8421234567n);
    expect(decimalToStroops("5")).toBe(50000000n);
    expect(decimalToStroops("0.5")).toBe(5000000n);
    expect(decimalToStroops("922337203685.4775807")).toBe(9223372036854775807n);
    expect(() => decimalToStroops("1e5")).toThrow();
  });
  it("rounds a displayed balance down, never up", () => {
    expect(formatBalance(8421299999n)).toBe("842.12");
    expect(formatBalance(1205000000n)).toBe("120.5");
    expect(formatBalance(99999n)).toBe("0");
    expect(formatBalance(12_345_0000000n)).toBe("12,345");
  });
});

describe("formatToken", () => {
  it("groups a meter token in fours, and leaves anything else alone", () => {
    expect(formatToken("26362054405982757802")).toBe("2636 2054 4059 8275 7802");
    expect(formatToken("2636-2054-4059")).toBe("2636 2054 4059");
    expect(formatToken("PIN: 12AB")).toBe("PIN: 12AB");
  });
});
