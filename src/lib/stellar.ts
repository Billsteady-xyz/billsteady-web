import * as StellarSdk from "@stellar/stellar-sdk";

const NETWORK = import.meta.env.VITE_STELLAR_NETWORK ?? "testnet";

function getConfig(network: string) {
  switch (network) {
    case "testnet":
      return {
        horizonUrl: "https://horizon-testnet.stellar.org",
        rpcUrl: "https://soroban-testnet.stellar.org",
        networkPassphrase: StellarSdk.Networks.TESTNET,
      };
    case "mainnet":
      return {
        horizonUrl: "https://horizon.stellar.org",
        rpcUrl: import.meta.env.VITE_STELLAR_MAINNET_RPC_URL ?? "",
        networkPassphrase: StellarSdk.Networks.PUBLIC,
      };
    default:
      throw new Error(`Unknown VITE_STELLAR_NETWORK: ${network}`);
  }
}

export const stellarConfig = getConfig(NETWORK);
export const horizon = new StellarSdk.Horizon.Server(stellarConfig.horizonUrl);
export const rpc = new StellarSdk.rpc.Server(stellarConfig.rpcUrl);

/**
 * The USDC issuer (classic Stellar G-address) this app targets. Defaults
 * to Circle's own published Stellar Testnet USDC issuer - confirmed
 * directly against https://developers.circle.com/stablecoins/usdc-contract-addresses
 * on 2026-11-10, not guessed. On mainnet this must be overridden via
 * VITE_USDC_ISSUER to Circle's mainnet issuer (a different address) -
 * the testnet default below would be wrong (and untrusted) there.
 */
const TESTNET_USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
export const USDC_ISSUER =
  import.meta.env.VITE_USDC_ISSUER ?? (NETWORK === "testnet" ? TESTNET_USDC_ISSUER : "");

/**
 * The deployed BillPaymentRouter contract ID (billsteady-contracts/router).
 * Defaults to the current testnet deployment — 2-of-3 signers with an
 * XLM + USDC token allowlist, freshly deployed after the token-in-event
 * hardening. Its `get_admin_config`/`get_allowed_tokens` were confirmed live
 * on-chain, not taken on faith. This is a testnet-only default; mainnet has
 * no deployment yet and must be set via VITE_ROUTER_CONTRACT_ID once one
 * exists - never fall back to a testnet contract ID on mainnet.
 */
const TESTNET_ROUTER_CONTRACT_ID = "CCTMNS55XRTO54S4FBQ3Y2MBYNONKJ3DFUYZDFEGTABEBPBYZFWSPZOA";
export const ROUTER_CONTRACT_ID =
  import.meta.env.VITE_ROUTER_CONTRACT_ID ?? (NETWORK === "testnet" ? TESTNET_ROUTER_CONTRACT_ID : "");
