/**
 * Thin client for billsteady-backend's `api` Edge Function.
 *
 * Reconciled against that repo's README (the authoritative HTTP surface),
 * not against an assumed REST shape: the backend owns the quote (rate,
 * stroops, order_ref, expiry), so this client sends only the bill, the
 * payer's signed-in wallet and an idempotency key. The returned quote is
 * what the wallet signs against.
 *
 * `VITE_API_BASE_URL` is the Supabase Functions base, e.g.
 * "https://<project-ref>.supabase.co/functions/v1" (no trailing slash).
 * The api function itself is mounted at `/api` under that base; SEP-10 is a
 * separate function at `/sep10-auth`.
 */
import { formatStroops } from "./format";
import { errorFields, fetchJson } from "./http";

const FUNCTIONS_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");
const API_BASE = `${FUNCTIONS_BASE}/api`;
export const apiUrl = (path: string) => `${API_BASE}${path}`;

export type AssetCode = "XLM" | "USDC";
export type BillerCategory = "electricity" | "airtime" | "data" | "cable" | "school";
export type MeterType = "prepaid" | "postpaid";
export type PaymentStatus = "quote" | "funded" | "paying" | "paid" | "failed" | "refunded";

export interface Biller {
  serviceId: string;
  onchainBillerId: string;
  category: BillerCategory;
  displayName: string;
  customerRefLabel: string;
  demoAmountKobo: number | null;
}

export interface BillVerification {
  billerId: string;
  onchainBillerId: string;
  billerName: string;
  customerRef: string;
  customerName: string;
  /** Null for services VTpass doesn't price at verification time (e.g.
   * prepaid electricity) — the payer then chooses the amount. */
  amountKobo: number | null;
  /** The least this meter accepts, when the biller says. */
  minAmountKobo?: number | null;
}

export interface PaymentOrder {
  id: string;
  status: PaymentStatus;
  billerServiceId: string;
  onchainBillerId: string;
  billerName: string;
  customerRef: string;
  amountKobo: number;
  assetCode: AssetCode;
  /** 7-decimal base units, serialized as a decimal string by the backend. */
  assetAmountStroops: string;
  rateNgnPerAsset: number;
  orderRefHex: string;
  stellarAddress: string;
  onchainTxHash: string | null;
  providerRef: string | null;
  failureReason: string | null;
  meterType?: MeterType | null;
  /** What to type into a prepaid meter, once the order is paid. */
  token?: string | null;
  units?: string | null;
  /** Transactions that returned money for this order. */
  refundTxHashes?: string[];
  createdAt: string;
  expiresAt: string;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function authHeaders(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}` };
}

let onSessionRejected: ((token: string) => void) | null = null;

/** Registers what to do when the backend says a session is no longer valid. */
export function setSessionRejectedHandler(handler: ((token: string) => void) | null) {
  onSessionRejected = handler;
}

async function request<T>(path: string, init: RequestInit, token: string): Promise<T> {
  const res = await fetchJson(apiUrl(path), {
    ...init,
    headers: { ...authHeaders(token), ...(init.headers ?? {}) },
  });

  if (res.status === 401) onSessionRejected?.(token);

  if (!res.ok) {
    const { error, code } = errorFields(res.body);
    throw new ApiError(res.status, error ?? "BillSteady is having a problem right now. Please try again.", code);
  }
  return res.body as T;
}

export function fetchBillers(token: string): Promise<Biller[]> {
  return request<Biller[]>("/billers", { method: "GET" }, token);
}

export function verifyBill(
  token: string,
  args: { billerId: string; customerRef: string; meterType?: MeterType },
): Promise<BillVerification> {
  return request<BillVerification>(
    "/bills/verify",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(args),
    },
    token,
  );
}

export function createQuote(
  token: string,
  args: {
    billerId: string;
    customerRef: string;
    /** Electricity only. */
    meterType?: MeterType;
    /** Electricity only: a Nigerian number for this meter. */
    phone?: string;
    amountKobo: number;
    assetCode: AssetCode;
    stellarAddress: string;
    /** From a relative's link: lets their phone see the token. */
    watchKey?: string;
    /** Stable across retries of the same payment attempt, so a lost
     * response cannot create a second order. */
    idempotencyKey: string;
  },
): Promise<PaymentOrder> {
  return request<PaymentOrder>(
    "/payment-orders",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(args),
    },
    token,
  );
}

export function notifyOnchainPayment(
  token: string,
  args: { orderId: string; txHash: string },
): Promise<PaymentOrder> {
  return request<PaymentOrder>(
    `/payment-orders/${encodeURIComponent(args.orderId)}/onchain-confirmed`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ txHash: args.txHash }),
    },
    token,
  );
}

export function fetchPaymentHistory(token: string): Promise<PaymentOrder[]> {
  return request<PaymentOrder[]>("/payment-orders", { method: "GET" }, token);
}

/** Human-facing asset amount from a quote's stroops, e.g. "12.3333334 USDC". */
export function formatAssetAmount(order: Pick<PaymentOrder, "assetAmountStroops" | "assetCode">): string {
  return `${formatStroops(order.assetAmountStroops)} ${order.assetCode}`;
}
