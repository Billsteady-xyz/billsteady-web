const naira = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
  maximumFractionDigits: 0,
});

/** Formats an integer kobo amount as naira, e.g. 123456 -> "₦1,235". */
export function formatKobo(amountKobo: number): string {
  return naira.format(Math.round(amountKobo) / 100);
}

/** A prepaid meter token in groups of four, the way meters and receipts show it. */
export function formatToken(token: string): string {
  const digits = token.replace(/[\s-]/g, "");
  return /^\d+$/.test(digits) ? digits.replace(/(\d{4})(?=\d)/g, "$1 ") : token;
}

/** Converts a naira input string (user typing, may have commas) to integer kobo. Negative/invalid -> 0. */
export function nairaInputToKobo(input: string): number {
  const n = Number(input.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

/**
 * Stellar 7-decimal base units (stroops) as a plain decimal string.
 * Integer-only: the backend deliberately sends `assetAmountStroops` as a
 * string so it never passes through a lossy JS number, and display code
 * must not undo that by converting to Number.
 */
export function formatStroops(stroops: string | bigint): string {
  const value = typeof stroops === "bigint" ? stroops : BigInt(stroops);
  if (value < 0n) throw new Error("stroops cannot be negative");

  const whole = value / 10_000_000n;
  const fraction = (value % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

/** Parses a Stellar decimal string ("842.1234567") to stroops without floats. */
export function decimalToStroops(value: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(value);
  if (!match) throw new Error(`not a Stellar amount: ${value}`);
  return BigInt(match[1]) * 10_000_000n + BigInt((match[2] ?? "").padEnd(7, "0"));
}

/** A balance for display: at most two decimals, rounded DOWN so the app never
 * shows more money than the wallet has. */
export function formatBalance(stroops: bigint): string {
  const hundredths = stroops / 100_000n;
  const whole = (hundredths / 100n).toLocaleString("en-NG");
  const fraction = (hundredths % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}
