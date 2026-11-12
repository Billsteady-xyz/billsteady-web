/**
 * order_ref: the 32-byte id the backend generates with a quote and the
 * wallet must pass byte-for-byte to billsteady-contracts'
 * BillPaymentRouter.pay(). It is the unguessable link between a
 * payment_orders row and the on-chain call, so it is generated
 * server-side (the client used to generate it — that let a client name its
 * own order_ref, which the backend now refuses). This module only converts
 * the backend's hex form back to the bytes the contract takes.
 */

const BYTE_LENGTH = 32;

export function orderRefFromHex(hex: string): Uint8Array {
  if (hex.length !== BYTE_LENGTH * 2) {
    throw new Error(`order_ref hex must be ${BYTE_LENGTH * 2} chars, got ${hex.length}`);
  }
  if (!/^[0-9a-f]+$/i.test(hex)) {
    throw new Error("order_ref hex must contain only hex characters");
  }

  const bytes = new Uint8Array(BYTE_LENGTH);
  for (let i = 0; i < BYTE_LENGTH; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function orderRefToHex(bytes: Uint8Array): string {
  if (bytes.length !== BYTE_LENGTH) {
    throw new Error(`order_ref must be ${BYTE_LENGTH} bytes, got ${bytes.length}`);
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
