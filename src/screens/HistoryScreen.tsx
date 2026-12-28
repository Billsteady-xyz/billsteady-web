import { useCallback, useEffect, useState } from "react";
import { fetchPaymentHistory, formatAssetAmount, type PaymentOrder } from "../lib/api";
import { errorText } from "../lib/errorText";
import { formatKobo } from "../lib/format";
import { explorerTxUrl, IS_TESTNET } from "../lib/network";
import { listPending } from "../lib/pending";

const STATUS_LABEL: Record<PaymentOrder["status"], string> = {
  quote: "Not paid",
  funded: "Payment received, paying the biller",
  paying: "Paying the biller",
  paid: IS_TESTNET ? "Test payment complete" : "Paid",
  failed: "Bill not paid. Refund owed to you",
  refunded: "Refunded",
};

export function HistoryScreen({ token, address }: { token: string; address: string }) {
  const [orders, setOrders] = useState<PaymentOrder[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setOrders(await fetchPaymentHistory(token));
    } catch (err) {
      setError(errorText(err, "Could not load your payments."));
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm">
        <p className="text-red-600">{error}</p>
        <button type="button" onClick={() => void load()} className="btn-primary px-5">
          Try again
        </button>
      </div>
    );
  }

  if (!orders) {
    return (
      <div role="status" className="p-4 text-sm text-stone-600">
        Loading…
      </div>
    );
  }

  // Only while the backend still shows it unpaid: once it has recorded the
  // money, its own status is the truth.
  const pendingIds = new Set(listPending(address).map((p) => p.orderId));
  const checking = new Set(orders.filter((o) => o.status === "quote" && pendingIds.has(o.id)).map((o) => o.id));
  // A price the user looked at but never paid is not a payment.
  const payments = orders.filter((o) => o.status !== "quote" || checking.has(o.id));

  if (payments.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center text-sm text-stone-600">
        <p>No payments yet. Pay a bill and it'll show up here.</p>
      </div>
    );
  }

  return (
    <ul className="space-y-2 p-4">
      {payments.map((order) => (
        <li key={order.id} className="card flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-stone-800">{order.billerName}</p>
            <p className="truncate text-xs text-stone-600">
              {order.customerRef} ·{" "}
              {new Date(order.createdAt).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}
            </p>
            <p className="mt-1 text-xs font-semibold text-stone-700">
              {checking.has(order.id) ? "Checking your payment. Don't pay again yet" : STATUS_LABEL[order.status]}
            </p>
            {order.status === "failed" && order.failureReason && (
              <p className="mt-1 text-xs text-red-600">{order.failureReason}</p>
            )}
            {order.onchainTxHash && (
              <a
                href={explorerTxUrl(order.onchainTxHash)}
                target="_blank"
                rel="noreferrer"
                className="btn-link mt-1 inline-block py-1 text-xs"
              >
                View transaction
              </a>
            )}
          </div>
          <div className="flex-none text-right">
            <p className="text-sm font-bold tabular-nums text-stone-900">{formatKobo(order.amountKobo)}</p>
            <p className="text-xs text-stone-600">{formatAssetAmount(order)}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
