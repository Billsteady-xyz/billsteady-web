import { useEffect, useRef, useState } from "react";
import { Asset } from "@stellar/stellar-sdk";
import {
  type AssetCode,
  type Biller,
  type BillVerification,
  type PaymentOrder,
  type PaymentStatus,
  createQuote,
  fetchBillers,
  formatAssetAmount,
  notifyOnchainPayment,
  verifyBill,
} from "../lib/api";
import { formatKobo, nairaInputToKobo } from "../lib/format";
import { orderRefFromHex } from "../lib/orderRef";
import { payBill } from "../lib/payment";
import { stellarConfig, USDC_ISSUER } from "../lib/stellar";
import { WarningIcon } from "../components/icons";

type Step = "pick" | "amount" | "verifying" | "quoting" | "confirm" | "paying" | "settled" | "unconfirmed" | "error";

export function PayBillScreen({
  token,
  address,
  sign,
}: {
  token: string;
  address: string;
  sign: (xdr: string) => Promise<string>;
}) {
  const [step, setStep] = useState<Step>("pick");
  const [billers, setBillers] = useState<Biller[] | null>(null);
  const [billersError, setBillersError] = useState<string | null>(null);
  const [reloadBillers, setReloadBillers] = useState(0);
  const [selectedServiceId, setSelectedServiceId] = useState("");
  const [customerRef, setCustomerRef] = useState("");
  const [asset, setAsset] = useState<AssetCode>("USDC");
  const [amountInput, setAmountInput] = useState("");
  const [verification, setVerification] = useState<BillVerification | null>(null);
  const [quote, setQuote] = useState<PaymentOrder | null>(null);
  const [resultStatus, setResultStatus] = useState<PaymentStatus | null>(null);
  const [failureReason, setFailureReason] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [unconfirmedTxHash, setUnconfirmedTxHash] = useState<string | null>(null);

  // One key per payment attempt. Retrying after a lost response must return
  // the same quote/order, not create a second one.
  const idempotencyKey = useRef(crypto.randomUUID());
  // Guard against a second `handlePay` from a double-tap or a duplicated
  // click event before React has re-rendered the paying screen. A ref, not
  // state, because the guard must be visible synchronously within the same
  // event loop turn.
  const payingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setBillersError(null);
    fetchBillers(token)
      .then((list) => {
        if (cancelled) return;
        setBillers(list);
        setSelectedServiceId((current) =>
          list.some((b) => b.serviceId === current) ? current : (list[0]?.serviceId ?? "")
        );
      })
      .catch((err) => {
        if (!cancelled) setBillersError(err instanceof Error ? err.message : "Could not load the biller list");
      });
    return () => {
      cancelled = true;
    };
  }, [token, reloadBillers]);

  const biller = billers?.find((b) => b.serviceId === selectedServiceId) ?? null;

  async function createQuoteFor(v: BillVerification, amountKobo: number) {
    setStep("quoting");
    setErrorMessage(null);
    try {
      const order = await createQuote(token, {
        billerId: v.billerId,
        customerRef: v.customerRef,
        amountKobo,
        assetCode: asset,
        stellarAddress: address,
        idempotencyKey: idempotencyKey.current,
      });
      setQuote(order);
      setStep("confirm");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not get a price");
      setStep("error");
    }
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!biller || !customerRef.trim()) return;
    setStep("verifying");
    setErrorMessage(null);
    try {
      const v = await verifyBill(token, {
        billerId: biller.serviceId,
        customerRef: customerRef.trim(),
      });
      setVerification(v);

      if (v.amountKobo === null) {
        // The biller doesn't price this at verification time (prepaid
        // electricity, for example). The payer chooses the amount.
        setAmountInput("");
        setStep("amount");
        return;
      }
      await createQuoteFor(v, v.amountKobo);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not verify this bill");
      setStep("error");
    }
  }

  async function handleAmountSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!verification) return;
    const amountKobo = nairaInputToKobo(amountInput);
    if (amountKobo <= 0) {
      setErrorMessage("Enter the amount you want to pay, in naira.");
      return;
    }
    await createQuoteFor(verification, amountKobo);
  }

  async function handlePay() {
    if (!quote || payingRef.current) return;

    if (Date.parse(quote.expiresAt) <= Date.now()) {
      setErrorMessage("This price expired. Get a new price before paying.");
      setStep("confirm");
      return;
    }

    payingRef.current = true;
    setStep("paying");
    setErrorMessage(null);

    const tokenContractId = quote.assetCode === "XLM"
      ? Asset.native().contractId(stellarConfig.networkPassphrase)
      : new Asset("USDC", USDC_ISSUER).contractId(stellarConfig.networkPassphrase);

    let hash: string;
    try {
      ({ hash } = await payBill({
        payerAddress: address,
        tokenContractId,
        // The quote's amount, not a number recomputed in the browser.
        amount: BigInt(quote.assetAmountStroops),
        onchainBillerId: quote.onchainBillerId,
        orderRef: orderRefFromHex(quote.orderRefHex),
        signTransaction: async (xdr) => ({ signedTxXdr: await sign(xdr) }),
      }));
    } catch (err) {
      // Signing/confirmation failed before a transaction we know about was
      // sent; the ordinary "try again" path is safe here.
      payingRef.current = false;
      setErrorMessage(err instanceof Error ? err.message : "Payment failed");
      setStep("error");
      return;
    }

    try {
      const updated = await notifyOnchainPayment(token, { orderId: quote.id, txHash: hash });
      setResultStatus(updated.status);
      setFailureReason(updated.failureReason);
      setQuote(updated);
      setStep("settled");
    } catch (err) {
      // The transaction was signed and sent, but BillSteady could not
      // confirm it. Do NOT tell the user "payment failed" — that could
      // lead to paying twice. Keep the hash and say exactly what we know.
      setUnconfirmedTxHash(hash);
      setErrorMessage(err instanceof Error ? err.message : "Could not confirm the payment with BillSteady");
      setStep("unconfirmed");
    }
  }

  function newAttempt() {
    idempotencyKey.current = crypto.randomUUID();
    payingRef.current = false;
    setStep("pick");
    setVerification(null);
    setQuote(null);
    setResultStatus(null);
    setFailureReason(null);
    setErrorMessage(null);
    setUnconfirmedTxHash(null);
    setAmountInput("");
    setCustomerRef("");
  }

  function changeBiller(serviceId: string) {
    setSelectedServiceId(serviceId);
    setCustomerRef("");
    setVerification(null);
    setQuote(null);
    setStep("pick");
  }

  if (step === "settled") {
    // Surface settlement honestly. "paid" means the biller was paid.
    // "funded"/"paying" mean the on-chain payment landed but settlement is
    // still in progress - NOT a refund. "failed" means a refund is owed.
    // "refunded" means it was already returned.
    const status = resultStatus;
    const paid = status === "paid";
    const refunded = status === "refunded";
    const inProgress = status === "funded" || status === "paying";
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
        <h2 className="text-xl font-bold text-stone-900">
          {paid ? "Paid" : refunded ? "Refunded" : inProgress ? "Payment confirmed" : "Payment received"}
        </h2>
        {paid ? (
          <p className="mt-2 text-sm text-stone-600">
            {quote?.billerName} has been paid, straight from your wallet.
          </p>
        ) : refunded ? (
          <p className="mt-2 text-sm text-stone-600">Your payment was refunded back to your wallet.</p>
        ) : inProgress ? (
          <p className="mt-2 text-sm text-stone-600">
            Your payment is recorded on-chain. We're paying {quote?.billerName} now — check back
            shortly.
          </p>
        ) : (
          <p className="mt-2 text-sm text-stone-600">
            Your payment is safely recorded on-chain, but the biller payment did not complete
            {failureReason ? `: ${failureReason}` : "."} A refund is owed — contact support with the
            transaction below.
          </p>
        )}
        {quote?.onchainTxHash && (
          <p className="mt-2 break-all font-mono text-xs text-stone-400">{quote.onchainTxHash}</p>
        )}
        <button
          onClick={newAttempt}
          className="mt-6 rounded-full bg-brand-600 px-6 py-2.5 text-sm font-bold text-white active:scale-95"
        >
          Pay another bill
        </button>
      </div>
    );
  }

  if (step === "unconfirmed" && unconfirmedTxHash) {
    return (
      <div className="space-y-4 p-4">
        <div className="card flex items-start gap-2 border-l-4 border-amber-500">
          <WarningIcon className="mt-0.5 h-4 w-4 flex-none text-amber-600" />
          <div className="text-sm text-stone-700">
            <p className="font-bold">Your payment was sent, but not confirmed yet.</p>
            <p className="mt-1">
              Do not pay again. Keep this transaction hash and check History — if it still is not there in a
              few minutes, contact support.
            </p>
            <p className="mt-2 break-all font-mono text-xs text-stone-500">{unconfirmedTxHash}</p>
          </div>
        </div>
        {errorMessage && <p className="text-xs text-stone-500">{errorMessage}</p>}
        <button onClick={newAttempt} className="w-full rounded-full bg-brand-600 py-2.5 text-sm font-bold text-white">
          Back to bills
        </button>
      </div>
    );
  }

  if (step === "error") {
    return (
      <div className="space-y-4 p-4">
        <div className="card flex items-start gap-2 border-l-4 border-red-500">
          <WarningIcon className="mt-0.5 h-4 w-4 flex-none text-red-500" />
          <p className="text-sm text-stone-700">{errorMessage}</p>
        </div>
        <button onClick={newAttempt} className="w-full rounded-full bg-brand-600 py-2.5 text-sm font-bold text-white">
          Try again
        </button>
      </div>
    );
  }

  if (step === "confirm" && quote) {
    const expired = Date.parse(quote.expiresAt) <= Date.now();
    return (
      <div className="space-y-4 p-4">
        <div className="card border-l-4 border-brand-600">
          <p className="text-sm font-bold text-brand-700">{quote.billerName}</p>
          <p className="mt-1 text-xs text-stone-600">
            {verification?.customerName ? `${verification.customerName} · ` : ""}
            {quote.customerRef}
          </p>
        </div>
        <div className="card">
          <p className="text-xs text-stone-500">Bill amount</p>
          <p className="text-2xl font-extrabold tabular-nums text-stone-900">{formatKobo(quote.amountKobo)}</p>
          <p className="mt-2 text-sm font-semibold text-sunrise-600">You pay {formatAssetAmount(quote)}</p>
          <p className="mt-1 text-xs text-stone-500">
            1 {quote.assetCode} ≈ {formatKobo(quote.rateNgnPerAsset * 100)} · price locked until{" "}
            {new Date(quote.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </p>
        </div>
        {errorMessage && <p className="text-sm text-red-600">{errorMessage}</p>}
        {expired ? (
          <button
            onClick={() => {
              // A fresh key, or the backend would correctly replay the
              // expired quote we are trying to replace.
              idempotencyKey.current = crypto.randomUUID();
              void createQuoteFor(verification!, quote.amountKobo);
            }}
            className="w-full rounded-full bg-brand-600 py-3 text-sm font-bold text-white shadow-soft active:scale-95"
          >
            Price expired — get a new price
          </button>
        ) : (
          <button
            onClick={handlePay}
            className="w-full rounded-full bg-brand-600 py-3 text-sm font-bold text-white shadow-soft active:scale-95"
          >
            Sign &amp; pay
          </button>
        )}
        <p className="text-center text-xs text-stone-500">Straight to the biller — we never hold your funds</p>
        <button onClick={newAttempt} className="w-full text-center text-sm font-semibold text-stone-500">
          Cancel
        </button>
      </div>
    );
  }

  if (step === "paying") {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-stone-600">
        Waiting for your wallet to sign and the payment to confirm…
      </div>
    );
  }

  if (step === "verifying" || step === "quoting") {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-stone-600">
        {step === "verifying" ? "Checking this bill…" : "Getting today's price…"}
      </div>
    );
  }

  if (step === "amount" && verification) {
    return (
      <form onSubmit={handleAmountSubmit} className="space-y-4 p-4">
        <div className="card border-l-4 border-brand-600">
          <p className="text-sm font-bold text-brand-700">{verification.billerName}</p>
          <p className="mt-1 text-xs text-stone-600">
            {verification.customerName} · {verification.customerRef}
          </p>
        </div>
        <label className="block text-sm text-stone-600">
          Amount to pay (₦)
          <input
            className="mt-1 w-full rounded-lg border border-stone-200 p-2.5"
            inputMode="decimal"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            placeholder="e.g. 5000"
          />
        </label>
        {errorMessage && <p className="text-sm text-red-600">{errorMessage}</p>}
        <button
          type="submit"
          disabled={nairaInputToKobo(amountInput) <= 0}
          className="w-full rounded-full bg-brand-600 py-3 text-sm font-bold text-white shadow-soft active:scale-95 disabled:opacity-60"
        >
          Get price
        </button>
        <button type="button" onClick={newAttempt} className="w-full text-center text-sm font-semibold text-stone-500">
          Cancel
        </button>
      </form>
    );
  }

  if (!billers) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-stone-500">
        {billersError ? (
          <>
            <p className="text-red-600">{billersError}</p>
            <button
              onClick={() => setReloadBillers((n) => n + 1)}
              className="rounded-full bg-brand-600 px-5 py-2 text-sm font-bold text-white"
            >
              Try again
            </button>
          </>
        ) : (
          <p>Loading billers…</p>
        )}
      </div>
    );
  }

  if (billers.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-stone-500">
        No billers are available right now. Please try again later.
      </div>
    );
  }

  return (
    <form onSubmit={handleVerify} className="space-y-4 p-4">
      <label className="block text-sm text-stone-600">
        Biller
        <select
          className="mt-1 w-full rounded-lg border border-stone-200 bg-white p-2.5"
          value={biller?.serviceId ?? ""}
          onChange={(e) => changeBiller(e.target.value)}
        >
          {billers.map((b) => (
            <option key={b.serviceId} value={b.serviceId}>
              {b.displayName}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm text-stone-600">
        {biller?.customerRefLabel ?? "Customer reference"}
        <input
          className="mt-1 w-full rounded-lg border border-stone-200 p-2.5"
          value={customerRef}
          onChange={(e) => setCustomerRef(e.target.value)}
          placeholder={biller?.customerRefLabel ?? "Customer reference"}
        />
      </label>
      <label className="block text-sm text-stone-600">
        Pay with
        <div className="mt-1 flex gap-2">
          {(["XLM", "USDC"] as const).map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => setAsset(a)}
              className={`flex-1 rounded-lg border py-2 text-sm font-semibold ${
                asset === a ? "border-brand-600 bg-brand-50 text-brand-700" : "border-stone-200 text-stone-500"
              }`}
            >
              {a}
            </button>
          ))}
        </div>
      </label>
      <button
        type="submit"
        disabled={!customerRef.trim()}
        className="w-full rounded-full bg-brand-600 py-3 text-sm font-bold text-white shadow-soft active:scale-95 disabled:opacity-60"
      >
        Continue
      </button>
    </form>
  );
}
