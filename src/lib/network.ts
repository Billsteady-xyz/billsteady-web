/**
 * Which Stellar network this build targets. Kept free of any
 * @stellar/stellar-sdk import so the pre-connect bundle can use it.
 */
export const NETWORK: string = import.meta.env.VITE_STELLAR_NETWORK ?? "testnet";

/** On testnet the assets are worthless and the biller step is simulated. */
export const IS_TESTNET = NETWORK !== "mainnet";

export function explorerTxUrl(hash: string): string {
  return `https://stellar.expert/explorer/${IS_TESTNET ? "testnet" : "public"}/tx/${hash}`;
}

/** Until a staffed support channel exists, problems go to the issue tracker. */
export const SUPPORT_URL = "https://github.com/Billsteady-xyz/billsteady-web/issues";
