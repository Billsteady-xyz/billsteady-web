import { ApiError, notifyOnchainPayment, type PaymentOrder } from "./api";
import { checkOnChain } from "./payment";
import { type PendingPayment, removePending } from "./pending";

export type ConfirmOutcome =
  | { kind: "order"; order: PaymentOrder }
  /** Certain: the payment never went through, so paying again is safe. */
  | { kind: "not_paid" }
  /** Still unknown. The payment stays in the pending list. */
  | { kind: "unknown"; error: unknown };

/** Codes that a moment's wait can fix: the backend's RPC node may lag a few
 * seconds behind the one the browser used. */
function isTemporary(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true; // network failure or timeout
  return err.status >= 500 || err.status === 429 || err.code === "onchain_verification_failed";
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Tells the backend about a signed payment and works out what became of it.
 * Safe to call any number of times for the same payment.
 */
export async function confirmPayment(
  token: string,
  payment: PendingPayment,
  retryDelaysMs: number[] = [2000, 4000, 8000],
): Promise<ConfirmOutcome> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
    if (attempt > 0) await wait(retryDelaysMs[attempt - 1]);
    try {
      const order = await notifyOnchainPayment(token, { orderId: payment.orderId, txHash: payment.txHash });
      // "quote" would mean the backend has not recorded the money yet.
      if (order.status !== "quote") {
        removePending(payment.txHash);
        return { kind: "order", order };
      }
    } catch (err) {
      lastError = err;
      if (!isTemporary(err)) return { kind: "unknown", error: err };
    }
  }

  const chain = await checkOnChain(payment.txHash, payment.validUntil).catch(() => "unknown" as const);
  if (chain === "not_paid") {
    removePending(payment.txHash);
    return { kind: "not_paid" };
  }
  return { kind: "unknown", error: lastError };
}
