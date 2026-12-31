import { useCallback, useEffect, useRef, useState } from "react";
import { Asset } from "@stellar/stellar-sdk";
import {
  type AssetCode,
  type Biller,
  type BillerCategory,
  type BillVerification,
  type MeterType,
  type PaymentOrder,
  createQuote,
  fetchBillers,
  formatAssetAmount,
  verifyBill,
} from "../lib/api";
import type { Ask } from "../lib/ask";
import { fetchBalances, type WalletBalances } from "../lib/balances";
import { setPaymentInProgress } from "../lib/chunkReload";
import { confirmPayment } from "../lib/confirm";
import { errorText } from "../lib/errorText";
import { formatBalance, formatKobo, nairaInputToKobo } from "../lib/format";
import { withTimeout } from "../lib/http";
import { explorerTxUrl, IS_TESTNET, SUPPORT_URL } from "../lib/network";
import { orderRefFromHex } from "../lib/orderRef";
import { PaymentRejectedError, PaymentUncertainError, type PreparedPayment, preparePayment } from "../lib/payment";
import { type PendingPayment, removePending, savePending } from "../lib/pending";
import { stellarConfig, USDC_ISSUER } from "../lib/stellar";
import { preloadWallet } from "../lib/wallet";
import { WarningIcon } from "../components/icons";
import { TokenCard } from "../components/TokenCard";

type Step = "pick" | "amount" | "verifying" | "quoting" | "confirm" | "paying" | "confirming" | "settled" | "unconfirmed";

const CATEGORY_LABEL: Record<BillerCategory, string> = {
  electricity: "Electricity",
  airtime: "Airtime",
  data: "Data",
  cable: "Cable TV",
  school: "School and exams",
};

function tokenContractId(asset: AssetCode): string {
  const token = asset === "XLM" ? Asset.native() : new Asset("USDC", USDC_ISSUER);
  return token.contractId(stellarConfig.networkPassphrase);
}

/** A clock that moved backwards tells us nothing, so that counts as stale. */
function priceIsStale({ arrivedAt, lastsMs }: { arrivedAt: number; lastsMs: number }): boolean {
  const age = Date.now() - arrivedAt;
  return age >= lastsMs || age < -5000;
}

const PREPARE_TIMEOUT_MS = 45_000;
const BALANCE_TIMEOUT_MS = 5_000;

/** Null when the balance is unknown: never block a payment on a guess. */
function spendable(balances: WalletBalances | null, asset: AssetCode): bigint | null {
  if (!balances) return null;
  return asset === "XLM" ? balances.spendableXlm : (balances.usdc ?? 0n);
}

export function PayBillScreen({
  token,
  address,
  active,
  sign,
  ask,
  onAskPaid,
  onAskDone,
  onOpenWallet,
  onUnresolved,
}: {
  token: string;
  address: string;
  /** Whether this tab is the one on screen. */
  active: boolean;
  sign: (xdr: string, address?: string) => Promise<string>;
  /** The request being answered, when opened from a relative's link. */
  ask: Ask | null;
  /** Signed and sent, whatever happens next. */
  onAskPaid: () => void;
  onAskDone: () => void;
  onOpenWallet: () => void;
  /** Called when the user leaves a payment whose outcome is still unknown. */
  onUnresolved: () => void;
}) {
  const [step, setStep] = useState<Step>("pick");
  const [billers, setBillers] = useState<Biller[] | null>(null);
  const [billersError, setBillersError] = useState<string | null>(null);
  const [reloadBillers, setReloadBillers] = useState(0);
  const [balances, setBalances] = useState<WalletBalances | null>(null);
  const [selectedServiceId, setSelectedServiceId] = useState(ask?.billerId ?? "");
  const [customerRef, setCustomerRef] = useState(ask?.meter ?? "");
  const [meterType, setMeterType] = useState<MeterType>(ask?.meterType ?? "prepaid");
  const [phone, setPhone] = useState(ask?.phone ?? "");
  const [chosenAsset, setChosenAsset] = useState<AssetCode | null>(null);
  const [amountInput, setAmountInput] = useState(ask ? String(ask.amountKobo / 100) : "");
  const [verification, setVerification] = useState<BillVerification | null>(null);
  const [quote, setQuote] = useState<PaymentOrder | null>(null);
  const [expired, setExpired] = useState(false);
  const [prepared, setPrepared] = useState<PreparedPayment | null>(null);
  const [prepareAttempt, setPrepareAttempt] = useState(0);
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<PendingPayment | null>(null);

  // One key per payment attempt. Retrying after a lost response must return
  // the same quote/order, not create a second one.
  const idempotencyKey = useRef(crypto.randomUUID());
  // Guard against a second `handlePay` from a double-tap or a duplicated
  // click event before React has re-rendered the paying screen. A ref, not
  // state, because the guard must be visible synchronously within the same
  // event loop turn.
  const payingRef = useRef(false);
  // When the current price arrived and how long it lasts, by this phone's clock.
  const priceWindow = useRef({ arrivedAt: 0, lastsMs: 0 });

  // Start with an asset the wallet can actually spend.
  const asset: AssetCode = chosenAsset ?? (balances && balances.usdc !== null && balances.usdc > 0n ? "USDC" : "XLM");

  useEffect(() => {
    let cancelled = false;
    setBillersError(null);
    fetchBillers(token)
      .then((list) => {
        if (cancelled) return;
        setBillers(list);
        if (ask && !list.some((b) => b.serviceId === ask.billerId)) {
          // Never leave their meter number under a different company.
          setCustomerRef("");
          setErrorMessage("We can't pay the electricity company in this request right now.");
        }
        setSelectedServiceId((current) =>
          list.some((b) => b.serviceId === current) ? current : (list[0]?.serviceId ?? "")
        );
      })
      .catch((err) => {
        if (!cancelled) setBillersError(errorText(err, "Could not load the list of billers."));
      });
    return () => {
      cancelled = true;
    };
  }, [token, reloadBillers, ask]);

  // Re-read whenever the user comes back to the form, e.g. after getting test
  // XLM. A failure is fine: the balance is a hint here, and preparePayment
  // still checks the real thing.
  const onForm = active && step === "pick";
  useEffect(() => {
    if (!onForm) return;
    let cancelled = false;
    fetchBalances(address)
      .then((b) => {
        if (!cancelled) setBalances(b);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [address, onForm]);

  // Swap the pay button for "get a new price" the moment the price expires.
  // Counted from when the price arrived, so a phone with the wrong clock
  // doesn't see every price as already expired.
  useEffect(() => {
    if (!quote) return;
    const lastsMs = Date.parse(quote.expiresAt) - Date.parse(quote.createdAt);
    priceWindow.current = { arrivedAt: Date.now(), lastsMs };
    const check = () => setExpired(priceIsStale(priceWindow.current));
    check();
    const timer = setTimeout(() => setExpired(true), Math.max(lastsMs, 0));
    // Timers stop while a phone sleeps, so check again when it wakes.
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [quote?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- one countdown per price

  // Build and simulate the payment while the user reads the price. It has to
  // be ready before they tap: a popup wallet opened after a slow network call
  // is blocked by mobile browsers.
  const awaitingTap = step === "confirm" && quote?.status === "quote" && !expired;
  useEffect(() => {
    if (!awaitingTap || !quote) return;
    let cancelled = false;
    setPrepared(null);
    setPrepareError(null);
    // The quote's amount, not a number recomputed in the browser.
    const amount = BigInt(quote.assetAmountStroops);
    const ready = Promise.all([
      preparePayment({
        payerAddress: address,
        tokenContractId: tokenContractId(quote.assetCode),
        amount,
        onchainBillerId: quote.onchainBillerId,
        orderRef: orderRefFromHex(quote.orderRefHex),
      }),
      // After a page reload the wallet code isn't loaded yet.
      preloadWallet(),
      // Simulation ignores the network fee and would let a payment through
      // that then fails on the network, costing the user that fee.
      withTimeout(fetchBalances(address), BALANCE_TIMEOUT_MS).catch(() => null),
    ]);
    withTimeout(ready, PREPARE_TIMEOUT_MS)
      .then(([p, , latest]) => {
        const available = spendable(latest, quote.assetCode);
        if (available !== null && available < amount) throw new Error("insufficient balance");
        return p;
      })
      .then((p) => {
        if (!cancelled) setPrepared(p);
      })
      .catch((err) => {
        if (!cancelled) setPrepareError(errorText(err, "This payment can't be made right now. Please try again."));
      });
    return () => {
      cancelled = true;
    };
  }, [awaitingTap, quote, address, prepareAttempt]);

  const biller = billers?.find((b) => b.serviceId === selectedServiceId) ?? null;
  const isElectricity = biller?.category === "electricity";
  /** Still their bill: the payer can edit the form into a different one. */
  const answersAsk = (v: Pick<BillVerification, "billerId" | "customerRef">) =>
    ask !== null && v.billerId === ask.billerId && v.customerRef === ask.meter;

  const createQuoteFor = useCallback(
    async (v: BillVerification, amountKobo: number, assetCode: AssetCode, backTo: Step) => {
      setStep("quoting");
      setErrorMessage(null);
      try {
        const order = await createQuote(token, {
          billerId: v.billerId,
          customerRef: v.customerRef,
          ...(isElectricity ? { meterType, phone: phone.trim() } : {}),
          amountKobo,
          assetCode,
          stellarAddress: address,
          idempotencyKey: idempotencyKey.current,
          ...(ask && v.billerId === ask.billerId && v.customerRef === ask.meter ? { watchKey: ask.key } : {}),
        });
        setQuote(order);
        setStep("confirm");
      } catch (err) {
        setErrorMessage(errorText(err, "Could not get a price. Please try again."));
        setStep(backTo);
      }
    },
    [token, address, isElectricity, meterType, phone, ask],
  );

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    // People type and paste meter and phone numbers with spaces in them.
    const ref = customerRef.replace(/\s+/g, "");
    if (!biller || !ref) return;
    // The details may have changed since the last attempt.
    idempotencyKey.current = crypto.randomUUID();
    setStep("verifying");
    setErrorMessage(null);
    try {
      const v = await verifyBill(token, {
        billerId: biller.serviceId,
        customerRef: ref,
        ...(isElectricity ? { meterType } : {}),
      });
      setVerification(v);

      if (v.amountKobo === null || (answersAsk(v) && meterType === "prepaid")) {
        // The biller doesn't price this at verification time (prepaid
        // electricity, for example). The payer chooses the amount, starting
        // from what they were asked for.
        setStep("amount");
        return;
      }
      await createQuoteFor(v, v.amountKobo, asset, "pick");
    } catch (err) {
      setErrorMessage(errorText(err, "Could not check this bill. Please try again."));
      setStep("pick");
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
    if (verification.minAmountKobo && amountKobo < verification.minAmountKobo) {
      setErrorMessage(`The smallest amount this meter accepts is ${formatKobo(verification.minAmountKobo)}.`);
      return;
    }
    // The amount may differ from the last attempt's.
    idempotencyKey.current = crypto.randomUUID();
    await createQuoteFor(verification, amountKobo, asset, "amount");
  }

  function backToConfirm(message: string) {
    payingRef.current = false;
    setPaymentInProgress(false);
    setErrorMessage(message);
    setPrepareAttempt((n) => n + 1);
    setStep("confirm");
  }

  async function resolve(payment: PendingPayment) {
    setStep("confirming");
    setErrorMessage(null);
    if (quote && answersAsk({ billerId: quote.billerServiceId, customerRef: quote.customerRef })) onAskPaid();
    const outcome = await confirmPayment(token, payment);
    if (outcome.kind === "order") {
      setQuote(outcome.order);
      setStep("settled");
    } else if (outcome.kind === "not_paid") {
      backToConfirm(new PaymentRejectedError().message);
    } else {
      // Do NOT say "payment failed": that could lead to paying twice.
      setUnconfirmed(payment);
      setErrorMessage(errorText(outcome.error, "BillSteady has not confirmed it yet."));
      setStep("unconfirmed");
    }
  }

  async function handlePay() {
    if (!quote || !prepared || payingRef.current) return;
    if (expired || priceIsStale(priceWindow.current)) {
      setExpired(true);
      return;
    }

    payingRef.current = true;
    setPaymentInProgress(true);
    setStep("paying");
    setErrorMessage(null);

    let payment: PendingPayment | null = null;
    try {
      await prepared.submit({
        signTransaction: async (xdr) => ({ signedTxXdr: await sign(xdr, address) }),
        onSigned: ({ hash: txHash, validUntil }) => {
          payment = {
            orderId: quote.id,
            txHash,
            address,
            billerName: quote.billerName,
            amountKobo: quote.amountKobo,
            validUntil,
          };
          savePending(payment);
        },
      });
    } catch (err) {
      if (!(err instanceof PaymentUncertainError)) {
        // Certain that nothing was paid: never signed, or refused.
        const signed = payment as PendingPayment | null;
        if (signed) removePending(signed.txHash);
        backToConfirm(
          err instanceof PaymentRejectedError ? err.message : errorText(err, "Your wallet didn't approve the payment."),
        );
        return;
      }
    }
    if (payment) await resolve(payment);
    setPaymentInProgress(false);
  }

  function newAttempt() {
    onAskDone();
    idempotencyKey.current = crypto.randomUUID();
    payingRef.current = false;
    setStep("pick");
    setVerification(null);
    setQuote(null);
    setPrepared(null);
    setPrepareError(null);
    setErrorMessage(null);
    setUnconfirmed(null);
    setAmountInput("");
    setCustomerRef("");
    setPhone("");
  }

  /** Back to the form with everything the user typed still there. */
  function editDetails() {
    setQuote(null);
    setErrorMessage(null);
    setStep("pick");
  }

  if (step === "settled" && quote) {
    return <SettledView order={quote} askedBy={answersAsk({ billerId: quote.billerServiceId, customerRef: quote.customerRef }) ? ask : null} onDone={newAttempt} />;
  }

  if (step === "unconfirmed" && unconfirmed) {
    return (
      <div className="space-y-4 p-4">
        <div role="alert" className="card flex items-start gap-2 border-l-4 border-l-sunrise-500">
          <WarningIcon className="mt-0.5 h-4 w-4 flex-none text-sunrise-600" />
          <div className="min-w-0 text-sm text-stone-700">
            <p className="font-bold">Your payment was sent, but we haven't confirmed it yet.</p>
            <p className="mt-1">Please don't pay this bill again. We've saved the payment and will keep checking it.</p>
            {errorMessage && <p className="mt-2 text-xs text-stone-600">{errorMessage}</p>}
            <TransactionLink hash={unconfirmed.txHash} />{" "}
            <a href={SUPPORT_URL} target="_blank" rel="noreferrer" className="btn-link">
              Get help
            </a>
          </div>
        </div>
        <button type="button" onClick={() => void resolve(unconfirmed)} className="btn-primary w-full">
          Check again
        </button>
        <button
          type="button"
          onClick={() => {
            newAttempt();
            onUnresolved();
          }}
          className="btn-link min-h-11 w-full text-sm"
        >
          Back to bills
        </button>
      </div>
    );
  }

  if (step === "confirm" && quote) {
    return (
      <div className="space-y-4 p-4">
        <div className="card border-l-4 border-l-brand-600">
          <p className="text-sm font-bold text-brand-700">{quote.billerName}</p>
          <p className="mt-1 break-words text-xs text-stone-600">
            {verification?.customerName ? `${verification.customerName} · ` : ""}
            {quote.customerRef}
          </p>
        </div>
        <div className="card">
          <p className="text-xs text-stone-600">Bill amount</p>
          <p className="text-2xl font-extrabold tabular-nums text-stone-900">{formatKobo(quote.amountKobo)}</p>
          <p className="mt-2 text-sm font-bold text-stone-800">You pay {formatAssetAmount(quote)}</p>
          <p className="mt-1 text-xs text-stone-600">
            1 {quote.assetCode} ≈ {formatKobo(quote.rateNgnPerAsset * 100)} · price held until{" "}
            {new Date(quote.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </p>
        </div>
        {(errorMessage ?? prepareError) && (
          <p role="alert" className="text-sm text-red-600">
            {errorMessage ?? prepareError}
          </p>
        )}
        {expired ? (
          <button
            type="button"
            onClick={() => {
              // A fresh key, or the backend would correctly replay the
              // expired quote we are trying to replace.
              idempotencyKey.current = crypto.randomUUID();
              if (verification) void createQuoteFor(verification, quote.amountKobo, quote.assetCode, "confirm");
            }}
            className="btn-primary w-full"
          >
            Price expired. Get a new price
          </button>
        ) : prepareError ? (
          <button
            type="button"
            onClick={() => {
              setErrorMessage(null);
              setPrepareAttempt((n) => n + 1);
            }}
            className="btn-primary w-full"
          >
            Try again
          </button>
        ) : (
          <button type="button" onClick={() => void handlePay()} disabled={!prepared} className="btn-primary w-full">
            {prepared ? "Sign & pay" : "Getting your payment ready…"}
          </button>
        )}
        <p className="text-center text-xs text-stone-600">You approve this payment in your own wallet.</p>
        <button type="button" onClick={editDetails} className="btn-link min-h-11 w-full text-sm">
          Change details
        </button>
      </div>
    );
  }

  if (step === "verifying" || step === "quoting" || step === "paying" || step === "confirming") {
    const message = {
      verifying: "Checking this bill…",
      quoting: "Getting today's price…",
      paying: "Approve the payment in your wallet. Keep this page open…",
      confirming: "Confirming your payment. This can take a few seconds…",
    }[step];
    return (
      <div role="status" className="flex flex-1 items-center justify-center p-6 text-center text-sm text-stone-600">
        {message}
      </div>
    );
  }

  if (step === "amount" && verification) {
    return (
      <form onSubmit={(e) => void handleAmountSubmit(e)} className="space-y-4 p-4">
        <div className="card border-l-4 border-l-brand-600">
          <p className="text-sm font-bold text-brand-700">{verification.billerName}</p>
          <p className="mt-1 break-words text-xs text-stone-600">
            {verification.customerName} · {verification.customerRef}
          </p>
        </div>
        <label className="block text-sm text-stone-700">
          Amount to pay (₦)
          <input
            className="field"
            inputMode="decimal"
            autoComplete="off"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            placeholder="e.g. 5000"
          />
        </label>
        {errorMessage && (
          <p role="alert" className="text-sm text-red-600">
            {errorMessage}
          </p>
        )}
        <button type="submit" disabled={nairaInputToKobo(amountInput) <= 0} className="btn-primary w-full">
          Get price
        </button>
        <button type="button" onClick={editDetails} className="btn-link min-h-11 w-full text-sm">
          Change details
        </button>
      </form>
    );
  }

  if (!billers) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-stone-600">
        {billersError ? (
          <>
            <p role="alert" className="text-red-600">
              {billersError}
            </p>
            <button type="button" onClick={() => setReloadBillers((n) => n + 1)} className="btn-primary px-5">
              Try again
            </button>
          </>
        ) : (
          <p role="status">Loading billers…</p>
        )}
      </div>
    );
  }

  if (billers.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-stone-600">
        No billers are available right now. Please try again later.
      </div>
    );
  }

  const available = spendable(balances, asset);
  const categories = [...new Set(billers.map((b) => b.category))];
  const refLabel = biller?.customerRefLabel ?? "Customer reference";

  return (
    <form onSubmit={(e) => void handleVerify(e)} className="space-y-4 p-4">
      {errorMessage && (
        <div role="alert" className="card flex items-start gap-2 border-l-4 border-l-red-500">
          <WarningIcon className="mt-0.5 h-4 w-4 flex-none text-red-500" />
          <p className="text-sm text-stone-700">{errorMessage}</p>
        </div>
      )}
      <label className="block text-sm text-stone-700">
        Biller
        <select
          className="field bg-white"
          value={biller?.serviceId ?? ""}
          onChange={(e) => {
            setSelectedServiceId(e.target.value);
            setCustomerRef("");
            setErrorMessage(null);
          }}
        >
          {categories.map((category) => (
            <optgroup key={category} label={CATEGORY_LABEL[category]}>
              {billers
                .filter((b) => b.category === category)
                .map((b) => (
                  <option key={b.serviceId} value={b.serviceId}>
                    {b.displayName}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label className="block text-sm text-stone-700">
        {refLabel}
        <input
          className="field"
          value={customerRef}
          onChange={(e) => setCustomerRef(e.target.value)}
          inputMode={biller?.category === "school" ? "text" : "numeric"}
          autoComplete="off"
          maxLength={40}
        />
      </label>
      {isElectricity && (
        <>
          <fieldset>
            <legend className="text-sm text-stone-700">Meter type</legend>
            <div className="mt-1 flex gap-2">
              {(["prepaid", "postpaid"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={meterType === t}
                  onClick={() => setMeterType(t)}
                  className={`min-h-11 flex-1 rounded-lg border py-2 text-sm font-semibold ${
                    meterType === t ? "border-brand-600 bg-brand-50 text-brand-700" : "border-stone-300 text-stone-600"
                  }`}
                >
                  {t === "prepaid" ? "Prepaid" : "Postpaid"}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="block text-sm text-stone-700">
            Nigerian phone number
            <input
              className="field"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              autoComplete="off"
              maxLength={24}
              placeholder="e.g. 0803 123 4567"
              aria-describedby="phone-hint"
            />
            <span id="phone-hint" className="mt-1 block text-xs text-stone-600">
              Someone at the home. The electricity company may text this number.
            </span>
          </label>
        </>
      )}
      <fieldset>
        <legend className="text-sm text-stone-700">Pay with</legend>
        <div className="mt-1 flex gap-2">
          {(["XLM", "USDC"] as const).map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={asset === a}
              onClick={() => setChosenAsset(a)}
              className={`min-h-11 flex-1 rounded-lg border py-2 text-sm font-semibold ${
                asset === a ? "border-brand-600 bg-brand-50 text-brand-700" : "border-stone-300 text-stone-600"
              }`}
            >
              {a}
            </button>
          ))}
        </div>
        {available !== null && (
          <p className="mt-2 text-xs text-stone-600">
            You can spend {formatBalance(available)} {asset}.{" "}
            {available === 0n && (
              <button type="button" onClick={onOpenWallet} className="btn-link">
                Open your wallet tab
              </button>
            )}
          </p>
        )}
      </fieldset>
      <button type="submit" disabled={!customerRef.trim() || (isElectricity && !phone.trim())} className="btn-primary w-full">
        Continue
      </button>
    </form>
  );
}

function TransactionLink({ hash }: { hash: string }) {
  return (
    <>
      <p className="mt-2 break-all font-mono text-xs text-stone-600">{hash}</p>
      <a href={explorerTxUrl(hash)} target="_blank" rel="noreferrer" className="btn-link mt-1 inline-block py-1 text-xs">
        View transaction
      </a>
    </>
  );
}

/**
 * Reports settlement honestly. "paid" means the biller was paid - on
 * testnet, that the simulated biller step ran. "funded"/"paying" mean the
 * money arrived but the bill is still being paid: NOT a refund. "failed"
 * means a refund is owed. "refunded" means it was already returned.
 */
function SettledView({ order, askedBy, onDone }: { order: PaymentOrder; askedBy: Ask | null; onDone: () => void }) {
  const view = {
    title: "Payment received",
    body: <>We received your payment and we're paying {order.billerName} now. Check History for updates.</>,
  };
  if (order.status === "paid") {
    view.title = IS_TESTNET ? "Test payment complete" : "Paid";
    view.body = IS_TESTNET ? (
      <>
        Your test {order.assetCode} moved on Stellar's test network. {order.billerName} was not really paid.
      </>
    ) : (
      <>{order.billerName} has been paid.</>
    );
  } else if (order.status === "refunded") {
    view.title = "Refunded";
    view.body = <>Your payment was sent back to your wallet.</>;
  } else if (order.status === "failed") {
    view.body = (
      <>
        We received your payment, but the bill was not paid
        {order.failureReason ? `: ${order.failureReason.replace(/\.$/, "")}` : ""}. A refund is owed to you.{" "}
        <a href={SUPPORT_URL} target="_blank" rel="noreferrer" className="btn-link">
          Report it
        </a>{" "}
        with the transaction below. Reports are public, so leave out your meter or phone number.
      </>
    );
  }

  return (
    <div role="status" className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
      <h2 className="text-xl font-bold text-stone-900">{view.title}</h2>
      <p className="mt-2 max-w-xs text-sm text-stone-600">{view.body}</p>
      {askedBy && order.status === "paid" && (
        <p className="mt-2 max-w-xs text-sm font-semibold text-brand-700">
          {askedBy.name || "The person who asked"} can see this on their phone now.
        </p>
      )}
      <TokenCard order={order} />
      {order.onchainTxHash && <TransactionLink hash={order.onchainTxHash} />}
      <button type="button" onClick={onDone} className="btn-primary mt-6 px-6">
        Pay another bill
      </button>
    </div>
  );
}
