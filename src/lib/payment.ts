import { contract, NotFoundError, TransactionBuilder } from "@stellar/stellar-sdk";
import { rawMessage } from "./errorText";
import { withTimeout } from "./http";
import { horizon, ROUTER_CONTRACT_ID, rpc, stellarConfig } from "./stellar";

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
    args: { payer: string; token: string; amount: bigint; biller_id: string; order_ref: Uint8Array },
    options?: contract.MethodOptions,
  ) => Promise<contract.AssembledTransaction<null>>;
}

type SignTransaction = (xdr: string) => Promise<{ signedTxXdr: string }>;

export interface PaymentRequest {
  payerAddress: string;
  tokenContractId: string;
  amount: bigint;
  /** The Soroban Symbol from the Backend's quote, NOT the VTpass service id. */
  onchainBillerId: string;
  orderRef: Uint8Array;
}

export interface SignedPayment {
  hash: string;
  /** Network time in seconds after which it can never land; null = never expires. */
  validUntil: number | null;
}

export interface SubmitOptions {
  signTransaction: SignTransaction;
  /** Called with the transaction hash after signing and BEFORE broadcast, so
   * the caller can persist it while no money has moved yet. */
  onSigned?: (signed: SignedPayment) => void;
}

export interface PreparedPayment {
  /** Asks the wallet to sign straight away (no network call first, so a
   * popup wallet still counts as opened by the user's tap), then sends. */
  submit: (opts: SubmitOptions) => Promise<{ hash: string }>;
}

/**
 * The transaction was signed and may have reached the network, but its
 * outcome is unknown. Money may have moved: never offer a plain "try again".
 */
export class PaymentUncertainError extends Error {
  constructor(public readonly hash: string) {
    super("We could not tell yet whether this payment went through.");
    this.name = "PaymentUncertainError";
  }
}

/** The network definitively refused or failed the transaction: nothing was paid. */
export class PaymentRejectedError extends Error {
  constructor(message = "This payment didn't go through and the bill amount was not taken. You can try again.") {
    super(message);
    this.name = "PaymentRejectedError";
  }
}

/** How long a signed payment stays valid. After this it can never land. */
export const PAYMENT_VALID_SECONDS = 180;

const CHAIN_CHECK_TIMEOUT_MS = 20_000;

/** Reads what was actually signed, not what we asked for: a wallet may
 * change the fee or wrap the transaction. */
function readSigned(signedTxXdr: string): SignedPayment {
  const tx = TransactionBuilder.fromXDR(signedTxXdr, stellarConfig.networkPassphrase);
  const inner = "innerTransaction" in tx ? tx.innerTransaction : tx;
  const maxTime = Number(inner.timeBounds?.maxTime ?? 0);
  return {
    // Browsers have no global Buffer, so the hash is hex-encoded by hand.
    hash: Array.from(tx.hash(), (b) => b.toString(16).padStart(2, "0")).join(""),
    validUntil: maxTime > 0 ? maxTime : null,
  };
}

/** How far the network's clock is ahead of the phone's, in seconds.
 * Negative when the phone runs fast. */
async function clockOffsetSeconds(): Promise<number> {
  try {
    const { closeTime } = await rpc.getLatestLedger();
    const offset = Math.round(Number(closeTime) - Date.now() / 1000);
    return Number.isFinite(offset) ? offset : 0;
  } catch {
    return 0;
  }
}

/** The SDK sets the expiry from the phone's clock. If that clock is wrong the
 * payment would be dead on arrival, or stay valid for far too long. Replace
 * it with the same window in network time, leaving everything else alone. */
function withNetworkExpiry(unsignedXdr: string, offsetSeconds: number): string {
  const tx = TransactionBuilder.fromXDR(unsignedXdr, stellarConfig.networkPassphrase);
  if ("innerTransaction" in tx) throw new Error("Unexpected fee-bump transaction");
  const maxTime = Math.floor(Date.now() / 1000) + offsetSeconds + PAYMENT_VALID_SECONDS;
  // cloneFrom drops the contract call's resources and their fee unless they
  // are passed in again, and the network would refuse what is left.
  const envelope = tx.toEnvelope();
  const ext = envelope.type === "envelopeTypeTx" ? envelope.value.tx.ext : null;
  const sorobanData = ext?.type === "sorobanData" ? ext.value : undefined;
  return TransactionBuilder.cloneFrom(tx, { timebounds: { minTime: 0, maxTime }, sorobanData }).build().toXDR();
}

/** ERROR and TRY_AGAIN_LATER mean the node refused to queue the transaction.
 * DUPLICATE means it is already queued, so that one stays uncertain. */
function wasRefusedAtSubmission(err: unknown): boolean {
  return /"status":\s*"(ERROR|TRY_AGAIN_LATER)"/.test(rawMessage(err));
}

/** Builds and simulates pay(). Throws here, before any wallet prompt, if the
 * payment could not succeed (not enough balance, no USDC trustline, ...). */
export async function preparePayment(request: PaymentRequest): Promise<PreparedPayment> {
  if (import.meta.env.VITE_E2E_MOCK === "true") {
    return mockPreparePayment(request);
  }

  if (!ROUTER_CONTRACT_ID) {
    throw new Error("VITE_ROUTER_CONTRACT_ID is not configured - no router contract deployed yet");
  }

  const [clockOffset, client] = await Promise.all([clockOffsetSeconds(), contract.Client.from<BillPaymentRouterContract>({
    contractId: ROUTER_CONTRACT_ID,
    rpcUrl: stellarConfig.rpcUrl,
    networkPassphrase: stellarConfig.networkPassphrase,
    publicKey: request.payerAddress,
  })]);

  const tx = await client.pay(
    {
      payer: request.payerAddress,
      token: request.tokenContractId,
      amount: request.amount,
      biller_id: request.onchainBillerId,
      order_ref: Uint8Array.from(request.orderRef),
    },
    { timeoutInSeconds: PAYMENT_VALID_SECONDS },
  );
  // A failed simulation is only reported when this getter is read.
  void tx.simulationData;

  return {
    async submit({ signTransaction, onSigned }) {
      let hash = "";
      try {
        const sent = await tx.signAndSend({
          signTransaction: async (xdr: string) => {
            const signed = await signTransaction(withNetworkExpiry(xdr, clockOffset));
            const details = readSigned(signed.signedTxXdr);
            hash = details.hash;
            onSigned?.(details);
            return signed;
          },
        });
        if (sent.getTransactionResponse?.status === "FAILED") throw new PaymentRejectedError();
        return { hash: hash || (sent.sendTransactionResponse?.hash ?? "") };
      } catch (err) {
        if (err instanceof PaymentRejectedError) throw err;
        // Never signed, so nothing can have been sent.
        if (!hash) throw err;
        if (wasRefusedAtSubmission(err)) throw new PaymentRejectedError();
        throw new PaymentUncertainError(hash);
      }
    },
  };
}

/** Prepare and submit in one step. */
export async function payBill(opts: PaymentRequest & SubmitOptions): Promise<{ hash: string }> {
  const prepared = await preparePayment(opts);
  return prepared.submit(opts);
}

export type ChainStatus = "success" | "not_paid" | "unknown";

/**
 * What the chain itself says about a signed payment. "not_paid" is only
 * returned when it is certain: the transaction failed, or it expired and
 * neither the RPC node nor Horizon has ever seen it.
 */
export async function checkOnChain(txHash: string, validUntil: number | null): Promise<ChainStatus> {
  if (import.meta.env.VITE_E2E_MOCK === "true") return mockChainStatus();

  const tx = await withTimeout(rpc.getTransaction(txHash), CHAIN_CHECK_TIMEOUT_MS);
  if (tx.status === "SUCCESS") return "success";
  if (tx.status === "FAILED") return "not_paid";

  const marginSeconds = 60;
  if (validUntil === null || tx.latestLedgerCloseTime <= validUntil + marginSeconds) return "unknown";

  // The RPC node forgets after about a week, so its silence proves nothing
  // on its own. Horizon keeps longer.
  try {
    const old = await withTimeout(horizon.transactions().transaction(txHash).call(), CHAIN_CHECK_TIMEOUT_MS);
    return old.successful ? "success" : "not_paid";
  } catch (err) {
    if (err instanceof NotFoundError) return "not_paid";
    throw err;
  }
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
function e2eConfig(): Record<string, string> {
  return (globalThis as unknown as { __E2E__?: Record<string, string> }).__E2E__ ?? {};
}

function mockChainStatus(): ChainStatus {
  return (e2eConfig().chainStatus as ChainStatus | undefined) ?? "unknown";
}

function mockPreparePayment(request: PaymentRequest): PreparedPayment {
  const cfg = e2eConfig();
  if (cfg.prepareError) throw new Error(cfg.prepareError);
  return {
    async submit({ signTransaction, onSigned }) {
      // Record what the screen actually asked the contract to do, so E2E can
      // assert it used the server's quote (on-chain id + exact stroops), not
      // a client-recomputed amount.
      cfg.lastPaymentAmount = request.amount.toString();
      cfg.lastPaymentBillerId = request.onchainBillerId;
      cfg.payCount = String(Number(cfg.payCount ?? "0") + 1);

      // Exercise the real wallet-signing wiring even though the
      // "transaction" here is a placeholder, not a real Soroban envelope.
      await signTransaction("e2e-mock-unsigned-xdr");

      const orderRefHex = Array.from(request.orderRef, (b) => b.toString(16).padStart(2, "0")).join("");
      const hash = cfg.payTxHash ?? `e2e-mock-tx-${orderRefHex.slice(0, 16)}`;
      onSigned?.({ hash, validUntil: Math.floor(Date.now() / 1000) + PAYMENT_VALID_SECONDS });
      if (cfg.payRejected) throw new PaymentRejectedError();
      if (cfg.payUncertain) throw new PaymentUncertainError(hash);
      return { hash };
    },
  };
}
