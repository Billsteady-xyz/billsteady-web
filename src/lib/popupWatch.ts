/**
 * Runs a wallet call and rejects if the popup it opens is blocked or closed
 * without an answer. Albedo never reports either case, so without this its
 * promise stays pending and the user is stuck on a waiting screen.
 *
 * Rejecting here is safe: the wallet only returns a signature, it never
 * broadcasts, so an answer that arrives later is simply dropped.
 */
export function withPopupWatch<T>(call: () => Promise<T>, pollMs = 500, graceMs = 1500): Promise<T> {
  const realOpen = window.open;
  let timer: ReturnType<typeof setInterval> | undefined;
  let grace: ReturnType<typeof setTimeout> | undefined;

  const abandoned = new Promise<never>((_resolve, reject) => {
    window.open = (...args: Parameters<typeof window.open>) => {
      window.open = realOpen;
      const popup = realOpen.apply(window, args);
      if (!popup) {
        reject(new Error("The wallet popup was blocked."));
        return popup;
      }
      timer = setInterval(() => {
        if (!popup.closed) return;
        clearInterval(timer);
        // The wallet closes its own window just after answering: let that
        // answer win.
        grace = setTimeout(() => reject(new Error("You closed the wallet before approving.")), graceMs);
      }, pollMs);
      return popup;
    };
  });

  return Promise.race([call(), abandoned]).finally(() => {
    window.open = realOpen;
    clearInterval(timer);
    clearTimeout(grace);
  });
}
