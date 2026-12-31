import type { Ask } from "../lib/ask";
import { formatKobo } from "../lib/format";

/** What a payer sees after opening someone's link. */
export function AskCard({ ask, onDismiss }: { ask: Ask; onDismiss: () => void }) {
  return (
    <section aria-label="Request" className="m-4 mb-0 rounded-xl border border-sunrise-500 bg-sunrise-100 p-4 text-sm text-stone-800">
      <p className="break-words font-bold">
        {ask.name || "Someone"} asks you to pay {formatKobo(ask.amountKobo)} for light
      </p>
      <p className="mt-1">Meter {ask.meter}. The token goes straight to their phone.</p>
      <p className="mt-1 text-xs">Anyone can type a name. If you didn't expect this, call them first.</p>
      <button type="button" onClick={onDismiss} className="btn-link min-h-11 text-xs">
        Not for me
      </button>
    </section>
  );
}
