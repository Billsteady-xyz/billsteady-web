import { NotFoundError } from "@stellar/stellar-sdk";
import { decimalToStroops } from "./format";
import { fetchJson, withTimeout } from "./http";
import { horizon, USDC_ISSUER } from "./stellar";

export interface WalletBalances {
  /** False for an account that has never received XLM: it can't pay at all. */
  funded: boolean;
  xlm: bigint;
  /** XLM that can leave the wallet: Stellar locks a small reserve, and the
   * network fee comes out of the same balance. */
  spendableXlm: bigint;
  /** Null when the wallet has not been set up to hold USDC. */
  usdc: bigint | null;
}

/** The SDK's Horizon client has no limit of its own: on a stalled connection
 * the wallet screen would say "Loading…" forever. */
const BALANCE_TIMEOUT_MS = 15_000;

const BASE_RESERVE = 5_000_000n; // 0.5 XLM
/** Comfortably above a pay() call's resource fee. */
const FEE_ALLOWANCE = 5_000_000n;

/** Reads real balances for a connected account from Horizon. */
export async function fetchBalances(address: string): Promise<WalletBalances> {
  try {
    const account = await withTimeout(horizon.loadAccount(address), BALANCE_TIMEOUT_MS);
    const native = account.balances.find((b) => b.asset_type === "native");
    const usdc = account.balances.find(
      (b) =>
        (b.asset_type === "credit_alphanum4" || b.asset_type === "credit_alphanum12") &&
        "asset_code" in b &&
        b.asset_code === "USDC" &&
        "asset_issuer" in b &&
        b.asset_issuer === USDC_ISSUER,
    );

    const xlm = native ? decimalToStroops(native.balance) : 0n;
    const entries = 2 + account.subentry_count + (account.num_sponsoring ?? 0) - (account.num_sponsored ?? 0);
    const promised =
      native && "selling_liabilities" in native && native.selling_liabilities
        ? decimalToStroops(native.selling_liabilities)
        : 0n;
    const spendable = xlm - BigInt(entries) * BASE_RESERVE - promised - FEE_ALLOWANCE;

    return {
      funded: true,
      xlm,
      spendableXlm: spendable > 0n ? spendable : 0n,
      usdc: usdc ? decimalToStroops(usdc.balance) : null,
    };
  } catch (err) {
    if (err instanceof NotFoundError) {
      return { funded: false, xlm: 0n, spendableXlm: 0n, usdc: null };
    }
    throw err;
  }
}

/** Testnet only: asks Stellar's Friendbot for free test XLM. */
export async function requestTestXlm(address: string): Promise<void> {
  const res = await fetchJson(`https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`);
  if (!res.ok) throw new Error("Could not get test XLM right now. Please try again in a minute.");
}
