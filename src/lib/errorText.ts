/**
 * Turns anything a wallet, the SDK or the network can throw into one plain
 * sentence. Stellar Wallets Kit rejects with bare `{ code, message }`
 * objects, not Errors, so an `instanceof Error` check alone hides the
 * wallet's real reason behind a generic fallback.
 */
export function rawMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (typeof err === "object" && err !== null && "message" in err) {
    const { message } = err as { message: unknown };
    if (typeof message === "string") return message;
  }
  return "";
}

const FRIENDLY: [RegExp, string][] = [
  [/closed the modal/i, "You closed the wallet list before choosing a wallet."],
  [/failed to fetch|networkerror|load failed|network request failed/i, "No connection. Check your internet and try again."],
  [/timed? ?out|aborted/i, "This is taking too long. Check your internet and try again."],
  [/popup.*block|block.*popup/i, "Your browser blocked the wallet window. Allow pop-ups for this site, then try again."],
  // The token contract's own codes: #13 no trustline, #10 balance too low.
  // The router's codes stop at 7, so these can't be confused with it.
  [/trustline|trust line|Error\(Contract, #13\)/i, "Your wallet isn't set up to hold USDC yet. Add USDC in your wallet, or pay with XLM."],
  [
    /insufficient|underfunded|Error\(Contract, #10\)|balance is not (sufficient|within)|resulting balance/i,
    "There isn't enough in your wallet for this payment and the network fee.",
  ],
  [/account not found/i, "Your wallet has no XLM yet, so it can't make payments. Add some XLM first."],
];

/** Long or multi-line messages and SDK internals are not something to show a person. */
const MAX_READABLE = 160;

export function errorText(err: unknown, fallback: string): string {
  const message = rawMessage(err).trim();
  for (const [pattern, friendly] of FRIENDLY) {
    if (pattern.test(message)) return friendly;
  }
  const technical = message.length > MAX_READABLE || /\n|HostError|simulation|XDR|undefined|JSON/i.test(message);
  if (!message || technical) return fallback;
  return message;
}
