import { useEffect, useState } from "react";

export interface SessionState {
  address: string | null;
  sep10Token: string | null;
}

const STORAGE_KEY = "billsteady.session.v1";

const defaultState: SessionState = {
  address: null,
  sep10Token: null,
};

/** Reads the token's own expiry so a returning user goes straight to sign-in
 * instead of meeting a failed request. The backend remains the authority. */
export function isExpired(token: string, now = Date.now()): boolean {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { exp } = JSON.parse(atob(payload)) as { exp?: unknown };
    return typeof exp === "number" && exp * 1000 <= now;
  } catch {
    return false; // Not a readable JWT: let the backend decide.
  }
}

function load(): SessionState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState;
    const { address, sep10Token } = JSON.parse(raw) as Partial<SessionState>;
    if (typeof address !== "string" || typeof sep10Token !== "string") return defaultState;
    if (isExpired(sep10Token)) return defaultState;
    return { address, sep10Token };
  } catch {
    return defaultState;
  }
}

function save(state: SessionState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage unavailable (private browsing, quota) - session stays in memory for this tab.
  }
}

/**
 * Persists only the connected wallet address and SEP-10 session token -
 * never a private key or seed (the wallet extension holds those, never
 * this app). Re-authenticating still requires a fresh wallet signature
 * once the JWT expires; this just avoids re-prompting "connect wallet" on
 * every page reload.
 */
export function useSessionState() {
  const [state, setState] = useState<SessionState>(load);

  useEffect(() => {
    save(state);
  }, [state]);

  return [state, setState] as const;
}
