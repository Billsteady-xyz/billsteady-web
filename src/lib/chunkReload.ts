/**
 * After a new release, a page cached from the old one asks for code files
 * that no longer exist. Vite reports that as `vite:preloadError`. Load the
 * new release once, instead of telling the user their internet is broken.
 */
const KEY = "billsteady.chunk-reload";
const RETRY_AFTER_MS = 60_000;

let paymentInProgress = false;

/** A reload while the wallet is open could abandon a payment. */
export function setPaymentInProgress(value: boolean) {
  paymentInProgress = value;
}

export function isPaymentInProgress(): boolean {
  return paymentInProgress;
}

export function installChunkReload() {
  window.addEventListener("vite:preloadError", () => {
    if (paymentInProgress || !navigator.onLine) return;
    try {
      if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < RETRY_AFTER_MS) return;
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch {
      return; // Without a record of the last reload this could loop.
    }
    void reloadToLatest();
  });
}

async function reloadToLatest() {
  const update = navigator.serviceWorker?.getRegistration().then((r) => r?.update());
  // Give the service worker a moment to fetch the new release.
  await Promise.race([update, new Promise((r) => setTimeout(r, 4000))]).catch(() => {});
  // The user may have tapped "Sign & pay" while we waited.
  if (paymentInProgress) {
    sessionStorage.removeItem(KEY);
    return;
  }
  window.location.reload();
}
