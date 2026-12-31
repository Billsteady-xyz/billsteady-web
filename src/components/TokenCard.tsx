import { useState } from "react";
import type { PaymentOrder } from "../lib/api";
import { formatToken } from "../lib/format";
import { IS_TESTNET } from "../lib/network";

/** The electricity token: the thing the customer actually paid for. */
export function TokenCard({ order }: { order: Pick<PaymentOrder, "status" | "token" | "units" | "customerRef"> }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  if (order.status !== "paid" || !order.token) return null;
  const shown = formatToken(order.token);

  async function copy() {
    try {
      await navigator.clipboard.writeText(shown);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="card mt-3 w-full text-left">
      <p className="text-xs text-stone-600">Token for meter {order.customerRef}</p>
      <p className="mt-1 break-words text-lg font-extrabold tabular-nums text-stone-900">{shown}</p>
      {order.units && <p className="text-xs text-stone-600">{order.units}</p>}
      <p className="mt-1 text-xs text-stone-600">
        {IS_TESTNET ? "This is a test token. It will not work on a meter." : "Type this into the meter."}
      </p>
      <button type="button" onClick={() => void copy()} className="btn-link min-h-11 text-sm">
        {copied ? "Copied" : "Copy token"}
      </button>
      <span role="status" className="text-xs text-red-600">
        {copied === false ? " Could not copy. Press and hold the token instead." : ""}
      </span>
    </div>
  );
}
