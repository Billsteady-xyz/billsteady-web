import { contract } from "@stellar/stellar-sdk";
import { ROUTER_CONTRACT_ID, stellarConfig } from "./stellar";

/**
 * Invokes billsteady-contracts' BillPaymentRouter.pay(payer, token, amount,
 * biller_id, order_ref) - a single atomic call that moves funds straight
 * from the payer's own account to the biller's registered settlement
 * address, never through contract-held custody. See that repo's
 * router/README.md for the authoritative interface. ROUTER_CONTRACT_ID
 * (lib/stellar.ts) defaults to the real, verified testnet deployment;
 * VITE_ROUTER_CONTRACT_ID overrides it for a different deployment
 * (mainnet, once one exists - there's no mainnet default, see stellar.ts).
 */

interface BillPaymentRouterContract {
  pay: (
    args: { payer: string; token: string; amount: bigint; biller_id: string; order_ref: Buffer },
    options?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<null>>;
}

export async function payBill(opts: {
  payerAddress: string;
  tokenContractId: string;
  amount: bigint;
  /** The Soroban Symbol from the Backend's quote, NOT the VTpass service id. */
  onchainBillerId: string;
  orderRef: Uint8Array;
  signTransaction: contract.ClientOptions["signTransaction"];
}): Promise<{ hash: string }> {
  if (import.meta.env.VITE_E2E_MOCK === "true") {
    return mockPayBill({ ...opts, signTransaction: toMockSigner(opts.signTransaction) });
  }

  if (!ROUTER_CONTRACT_ID) {
    throw new Error("VITE_ROUTER_CONTRACT_ID is not configured - no router contract deployed yet");
  }

  const client = await contract.Client.from<BillPaymentRouterContract>({
    contractId: ROUTER_CONTRACT_ID,
    rpcUrl: stellarConfig.rpcUrl,
    networkPassphrase: stellarConfig.networkPassphrase,
    publicKey: opts.payerAddress,
    signTransaction: opts.signTransaction,
  });

  const tx = await client.pay({
    payer: opts.payerAddress,
    token: opts.tokenContractId,
    amount: opts.amount,
    biller_id: opts.onchainBillerId,
    order_ref: Buffer.from(opts.orderRef),
  });

  const sent = await tx.signAndSend();
  return { hash: sent.sendTransactionResponse?.hash ?? "" };
}

/**
 * Test-only mock, gated behind VITE_E2E_MOCK (same guard as
 * wallet.ts's loadMockKit - only ever set by playwright.config.ts's
 * webServer env, dead code everywhere else). Bypasses the real Soroban RPC
 * path entirely rather than trying to fake its JSON-RPC traffic: this
 * repo's job is to prove the UI correctly drives a user through the pay
 * flow and calls the right functions with the right arguments, not to
 * re-prove the contract call works - that's billsteady-contracts' own
 * test suite and testnet deployment's job, already done there. Still
 * calls the real signTransaction callback, so the UI -> wallet wiring
 * itself is genuinely exercised, not skipped.
 */
/**
 * The E2E mock needs one plain `xdr -> signedTxXdr` callback. The SDK's
 * `ClientOptions["signTransaction"]` may also be a `Signer` object, so
 * narrow it explicitly here rather than double-casting through `unknown`
 * (which would silently keep compiling if the real shape changed).
 */
type MockSignTransaction = (xdr: string) => Promise<{ signedTxXdr: string }>;

function toMockSigner(signTransaction: contract.ClientOptions["signTransaction"]): MockSignTransaction {
  if (typeof signTransaction === "function") {
    return (xdr) => signTransaction(xdr);
  }
  if (typeof signTransaction === "object" && signTransaction !== null && "signTransaction" in signTransaction) {
    // A `Signer` (or a SEP-43 wallet object): the SDK accepts it, but the
    // mock needs the bare callback. Narrow on the property, not a blind
    // double-cast, so a future shape change is a compile error.
    const signer = signTransaction as { signTransaction: MockSignTransaction };
    return (xdr) => signer.signTransaction(xdr);
  }
  throw new Error("mockPayBill requires a signTransaction callback or Signer");
}

async function mockPayBill(opts: {
  payerAddress: string;
  amount: bigint;
  onchainBillerId: string;
  orderRef: Uint8Array;
  signTransaction: MockSignTransaction;
}): Promise<{ hash: string }> {
  const cfg = (globalThis as unknown as { __E2E__?: Record<string, string> }).__E2E__ ?? {};
  if (cfg.payError) throw new Error(cfg.payError);
  // Record what the screen actually asked the contract to do, so E2E can
  // assert it used the server's quote (on-chain id + exact stroops), not a
  // client-recomputed amount.
  cfg.lastPaymentAmount = opts.amount.toString();
  cfg.lastPaymentBillerId = opts.onchainBillerId;

  // Exercise the real wallet-signing wiring even though the "transaction"
  // here is a placeholder, not a real Soroban envelope - proves PayBillScreen
  // wires opts.signTransaction through correctly.
  await opts.signTransaction("e2e-mock-unsigned-xdr");

  const orderRefHex = Array.from(opts.orderRef)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return { hash: cfg.payTxHash ?? `e2e-mock-tx-${orderRefHex.slice(0, 16)}` };
}
