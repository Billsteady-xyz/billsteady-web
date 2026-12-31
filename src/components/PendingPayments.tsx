import { useCallback, useEffect, useState } from "react";
import { type ConfirmOutcome, confirmPayment } from "../lib/confirm";
import { errorText } from "../lib/errorText";
import { formatKobo } from "../lib/format";
import { explorerTxUrl, SUPPORT_URL } from "../lib/network";
import { listPending, type PendingPayment } from "../lib/pending";

/**
 * Picks up payments that were signed but never acknowledged, for example
 * because the tab closed while the payment was going through.
 */
export function PendingPayments({
  token,
  address,
  onResolved,
}: {
  token: string;
  address: string;
  onResolved: () => void;
}) {
  const [payments] = useState(() => listPending(address));
  return (
    <>
      {payments.map((p) => (
        <PendingCard key={p.txHash} token={token} payment={p} onResolved={onResolved} />
      ))}
    </>
  );
}

function PendingCard({
  token,
  payment,
  onResolved,
}: {
  token: string;
  payment: PendingPayment;
  onResolved: () => void;
}) {
  const [outcome, setOutcome] = useState<ConfirmOutcome | null>(null);

  const check = useCallback(async () => {
    setOutcome(null);
    const result = await confirmPayment(token, payment, [3000]);
    setOutcome(result);
    if (result.kind !== "unknown") onResolved();
  }, [token, payment, onResolved]);

  useEffect(() => {
    void check();
  }, [check]);

  const bill = `${formatKobo(payment.amountKobo)} to ${payment.billerName}`;
  return (
    <div role="status" className="card mx-4 mt-4 border-l-4 border-l-sunrise-500 text-sm text-stone-700">
      {outcome === null && <p>Checking your earlier payment of {bill}…</p>}
      {outcome?.kind === "order" && <p>Your earlier payment of {bill} was found. See History for its status.</p>}
      {outcome?.kind === "not_paid" && (
        <p>Your earlier payment of {bill} did not go through. The bill amount was not taken, so you can pay again.</p>
      )}
      {outcome?.kind === "unknown" && (
        <>
          <p className="font-bold">We're still checking your payment of {bill}.</p>
          <p className="mt-1">Please don't pay this bill again yet.</p>
          <p className="mt-1 text-xs text-stone-600">
            {errorText(outcome.error, "BillSteady has not confirmed it yet.")}
          </p>
          <div className="mt-2 flex gap-4">
            <button type="button" onClick={() => void check()} className="btn-link">
              Check again
            </button>
            <a href={explorerTxUrl(payment.txHash)} target="_blank" rel="noreferrer" className="btn-link">
              View transaction
            </a>
            <a href={SUPPORT_URL} target="_blank" rel="noreferrer" className="btn-link">
              Get help
            </a>
          </div>
        </>
      )}
    </div>
  );
}
