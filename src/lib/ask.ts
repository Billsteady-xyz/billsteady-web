/**
 * "Ask for light": someone at home, with no wallet, asks a relative to pay.
 *
 * The asker's phone keeps a random secret. The link carries only its SHA-256
 * (`key`), so everyone it is forwarded to can pay, but only that phone can
 * read the token. The details sit after the `#`, which browsers never send to
 * a server.
 */
import type { MeterType, PaymentStatus } from "./api";
import { ApiError, apiUrl } from "./api";
import { errorFields, fetchJson } from "./http";

export interface Ask {
  billerId: string;
  meter: string;
  meterType: MeterType;
  phone: string;
  amountKobo: number;
  /** Typed by the asker, so never proof of who they are. */
  name: string;
  key: string;
}

export interface MyAsk {
  secret: string;
  ask: Ask;
}

export interface AskPayment {
  status: PaymentStatus;
  amountKobo: number;
  token: string | null;
  units: string | null;
  createdAt: string;
}

const STORE_KEY = "billsteady.ask.v1";
const EARLIER_KEY = "billsteady.ask.earlier.v1";
const MAX_EARLIER = 5;
const KEY_RE = /^[0-9a-f]{64}$/;
export const MAX_NAME = 30;

/** A link is something a stranger can write, so every field is checked. */
export function parseAsk(value: unknown): Ask | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  const ok =
    typeof v.billerId === "string" && /^[a-z0-9-]{1,40}$/.test(v.billerId) &&
    typeof v.meter === "string" && /^\d{5,20}$/.test(v.meter) &&
    (v.meterType === "prepaid" || v.meterType === "postpaid") &&
    typeof v.phone === "string" && /^[+\d][\d ]{6,23}$/.test(v.phone) &&
    typeof v.amountKobo === "number" && Number.isSafeInteger(v.amountKobo) && v.amountKobo > 0 &&
    typeof v.name === "string" && v.name.length <= MAX_NAME && !/[\p{C}\n]/u.test(v.name) &&
    typeof v.key === "string" && KEY_RE.test(v.key);
  if (!ok) return null;
  const { billerId, meter, meterType, phone, amountKobo, name, key } = v as unknown as Ask;
  return { billerId, meter, meterType, phone, amountKobo, name, key };
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export async function createAsk(details: Omit<Ask, "key">): Promise<MyAsk> {
  const secret = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return { secret, ask: { ...details, key: toHex(new Uint8Array(digest)) } };
}

export function askLink(ask: Ask, origin = window.location.origin): string {
  const bytes = new TextEncoder().encode(JSON.stringify(ask));
  const base64 = btoa(String.fromCharCode(...bytes));
  return `${origin}/#pay=${base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

export type Route = { page: "home" } | { page: "ask" } | { page: "pay"; ask: Ask } | { page: "damaged" };

export function readRoute(hash: string): Route {
  if (hash === "#ask") return { page: "ask" };
  if (!hash.startsWith("#pay=")) return { page: "home" };
  try {
    const binary = atob(hash.slice("#pay=".length).replace(/-/g, "+").replace(/_/g, "/"));
    const ask = parseAsk(JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)))));
    return ask ? { page: "pay", ask } : { page: "damaged" };
  } catch {
    return { page: "damaged" };
  }
}

function parseMyAsk(value: unknown): MyAsk | null {
  const v = value as Partial<MyAsk> | null;
  const ask = parseAsk(v?.ask);
  return ask && typeof v?.secret === "string" && KEY_RE.test(v.secret) ? { secret: v.secret, ask } : null;
}

export function loadMyAsk(): MyAsk | null {
  try {
    return parseMyAsk(JSON.parse(localStorage.getItem(STORE_KEY) ?? "null"));
  } catch {
    return null;
  }
}

/** Requests replaced by a newer one. Their links are still out there and can
 * still be paid, so this phone must stay able to read their tokens. */
export function loadEarlierAsks(): MyAsk[] {
  try {
    const list = JSON.parse(localStorage.getItem(EARLIER_KEY) ?? "[]") as unknown;
    return Array.isArray(list) ? list.map(parseMyAsk).filter((a) => a !== null).slice(0, MAX_EARLIER) : [];
  } catch {
    return [];
  }
}

/** Makes room for a new request. Returns the earlier ones, newest first. */
export function retireMyAsk(mine: MyAsk, earlier: MyAsk[]): MyAsk[] {
  const next = [mine, ...earlier].slice(0, MAX_EARLIER);
  try {
    localStorage.setItem(EARLIER_KEY, JSON.stringify(next));
    // Only once the secret is safe in its new place.
    saveMyAsk(null);
  } catch {
    // Nothing was remembered here; the open page still holds them.
  }
  return next;
}

/** false when this phone will not remember it, so the page must stay open. */
export function saveMyAsk(mine: MyAsk | null): boolean {
  try {
    if (mine) localStorage.setItem(STORE_KEY, JSON.stringify(mine));
    else localStorage.removeItem(STORE_KEY);
    return true;
  } catch {
    return false;
  }
}

async function publicRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetchJson(apiUrl(path), init, 20_000);
  if (!res.ok) {
    const { error, code } = errorFields(res.body);
    throw new ApiError(res.status, error ?? "BillSteady is having a problem right now. Please try again.", code);
  }
  return res.body as T;
}

export function fetchAskBillers(): Promise<{ serviceId: string; displayName: string }[]> {
  return publicRequest("/requests/billers");
}

export async function fetchAskPayments({ secret, ask }: MyAsk): Promise<AskPayment[]> {
  const { payments } = await publicRequest<{ payments: AskPayment[] }>("/requests/status", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret, billerId: ask.billerId, customerRef: ask.meter }),
  });
  return payments;
}

/** The payment that matters to the asker: one that bought light, else one on
 * its way, else the latest that did not work. */
export function mainPayment(payments: AskPayment[]): AskPayment | null {
  return (
    payments.find((p) => p.status === "paid") ??
    payments.find((p) => p.status === "funded" || p.status === "paying") ??
    payments[0] ??
    null
  );
}
