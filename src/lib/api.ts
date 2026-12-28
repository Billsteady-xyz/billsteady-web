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

const FUNCTIONS_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");
const API_BASE = `${FUNCTIONS_BASE}/api`;

export type AssetCode = "XLM" | "USDC";
export type BillerCategory = "electricity" | "airtime" | "data" | "cable" | "school";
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

/** Longer than the backend's own upstream timeouts, short enough that a
 * stalled 3G connection doesn't look like a frozen app. */
const REQUEST_TIMEOUT_MS = 45_000;

let onSessionRejected: ((token: string) => void) | null = null;

/** Registers what to do when the backend says a session is no longer valid. */
export function setSessionRejectedHandler(handler: ((token: string) => void) | null) {
  onSessionRejected = handler;
}

async function request<T>(path: string, init: RequestInit, token: string): Promise<T> {
  // AbortController rather than AbortSignal.timeout: older Android WebViews
  // and Safari 15 lack the latter.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { ...authHeaders(token), ...(init.headers ?? {}) },
    });
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401) onSessionRejected?.(token);

  if (!res.ok) {
    // The backend answers with { error, code }; show that rather than a
    // bare "failed: 404", which tells a user nothing actionable.
    let body: { error?: unknown; code?: unknown } | null = null;
    try {
      body = await res.json();
    } catch {
      // Non-JSON error body (proxy/HTML) — fall through to the status.
    }
    const message = typeof body?.error === "string" ? body.error : `Request failed (${res.status})`;
    const code = typeof body?.code === "string" ? body.code : undefined;
    throw new ApiError(res.status, message, code);
  }

  return res.json() as Promise<T>;
}

export function fetchBillers(token: string): Promise<Biller[]> {
  return request<Biller[]>("/billers", { method: "GET" }, token);
}

export function verifyBill(
  token: string,
  args: { billerId: string; customerRef: string },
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
    amountKobo: number;
    assetCode: AssetCode;
    stellarAddress: string;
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
