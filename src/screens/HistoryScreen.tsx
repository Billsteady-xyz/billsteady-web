import { useCallback, useEffect, useState } from "react";
import { fetchPaymentHistory, formatAssetAmount, notifyOnchainPayment, type PaymentOrder } from "../lib/api";
import { TokenCard } from "../components/TokenCard";
import { errorText } from "../lib/errorText";
import { formatKobo } from "../lib/format";
import { explorerTxUrl, IS_TESTNET } from "../lib/network";
import { listPending, onPendingChange } from "../lib/pending";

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
      const list = await fetchPaymentHistory(token);
      setOrders(list);
      // The biller had not answered. Asking makes the backend check again, and
      // cannot pay twice. A failure is fine: the status shown is still true.
      for (const o of list) {
        if (o.status !== "paying" || !o.onchainTxHash) continue;
        const latest = await notifyOnchainPayment(token, { orderId: o.id, txHash: o.onchainTxHash }).catch(() => null);
        if (latest) setOrders((now) => now?.map((x) => (x.id === latest.id ? latest : x)) ?? null);
      }
    } catch (err) {
      setError(errorText(err, "Could not load your payments."));
    }
  }, [token]);

  useEffect(() => {
    void load();
    // A payment made in the other tab may finish while this one is open.
    return onPendingChange(() => void load());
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

  // A price the user looked at but never paid is not a payment.
  const payments = orders.filter((o) => o.status !== "quote");
  // Signed on this device, but not recorded by the backend yet. Once it is,
  // the backend's own status is the truth.
  const recorded = new Set(payments.map((o) => o.id));
  const checking = listPending(address).filter((p) => !recorded.has(p.orderId));

  if (payments.length === 0 && checking.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center text-sm text-stone-600">
        <p>No payments yet. Pay a bill and it'll show up here.</p>
      </div>
    );
  }

  return (
    <ul className="space-y-2 p-4">
      {checking.map((p) => (
        <li key={p.txHash} className="card flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-stone-800">{p.billerName}</p>
            <p className="mt-1 text-xs font-semibold text-stone-700">Checking your payment. Don't pay again yet</p>
            <a
              href={explorerTxUrl(p.txHash)}
              target="_blank"
              rel="noreferrer"
              className="btn-link mt-1 inline-block py-1 text-xs"
            >
              View transaction
            </a>
          </div>
          <p className="flex-none text-sm font-bold tabular-nums text-stone-900">{formatKobo(p.amountKobo)}</p>
        </li>
      ))}
      {payments.map((order) => (
        <li key={order.id} className="card">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-stone-800">{order.billerName}</p>
              <p className="truncate text-xs text-stone-600">
                {order.customerRef} ·{" "}
                {new Date(order.createdAt).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}
              </p>
              <p className="mt-1 text-xs font-semibold text-stone-700">
                {STATUS_LABEL[order.status]}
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
          </div>
          {order.refundTxHashes?.map((hash) => (
            <p key={hash} className="mt-1 text-xs text-stone-700">
              {/* On a bill that was paid, this is an extra payment returned. */}
              {order.status === "refunded" ? "Your money was sent back. " : "An extra payment was sent back. "}
              <a href={explorerTxUrl(hash)} target="_blank" rel="noreferrer" className="btn-link inline-block py-1">
                View refund
              </a>
            </p>
          ))}
          <TokenCard order={order} />
        </li>
      ))}
    </ul>
  );
}
