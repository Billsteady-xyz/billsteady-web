/**
 * Payments the wallet has signed but BillSteady has not yet acknowledged.
 *
 * Written the moment a transaction is signed - before it is broadcast - so
 * a closed tab, a dead battery or a dropped connection can never lose the
 * link between the user's money and their bill. Holds nothing secret: a
 * transaction hash is public.
 */
const KEY = "billsteady.pending.v1";
const changes = new EventTarget();

export interface PendingPayment {
  orderId: string;
  txHash: string;
  address: string;
  billerName: string;
  amountKobo: number;
  /** When the signed transaction expires, in seconds of the NETWORK's time.
   * Never the phone's clock, which can be wrong. Null if it has no expiry. */
  validUntil: number | null;
}

function isPending(value: unknown): value is PendingPayment {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.orderId === "string" &&
    typeof v.txHash === "string" &&
    typeof v.address === "string" &&
    typeof v.billerName === "string" &&
    typeof v.amountKobo === "number" &&
    (typeof v.validUntil === "number" || v.validUntil === null)
  );
}

function readAll(): PendingPayment[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isPending) : [];
  } catch {
    return [];
  }
}

function writeAll(list: PendingPayment[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Storage unavailable: the in-page flow still works, only recovery after
    // a closed tab is lost.
  }
  changes.dispatchEvent(new Event("change"));
}

/** Runs `listener` whenever a payment starts or stops being unresolved. */
export function onPendingChange(listener: () => void): () => void {
  changes.addEventListener("change", listener);
  return () => changes.removeEventListener("change", listener);
}

export function listPending(address: string): PendingPayment[] {
  return readAll().filter((p) => p.address === address);
}

export function savePending(payment: PendingPayment) {
  writeAll([...readAll().filter((p) => p.txHash !== payment.txHash), payment]);
}

export function removePending(txHash: string) {
  writeAll(readAll().filter((p) => p.txHash !== txHash));
}
