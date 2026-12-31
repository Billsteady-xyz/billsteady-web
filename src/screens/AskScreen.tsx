import { useEffect, useState } from "react";
import { TokenCard } from "../components/TokenCard";
import type { MeterType } from "../lib/api";
import {
  askLink,
  type AskPayment,
  createAsk,
  fetchAskBillers,
  fetchAskPayments,
  loadEarlierAsks,
  loadMyAsk,
  mainPayment,
  MAX_NAME,
  type MyAsk,
  parseAsk,
  retireMyAsk,
  saveMyAsk,
} from "../lib/ask";
import { errorText } from "../lib/errorText";
import { formatKobo, nairaInputToKobo } from "../lib/format";

const POLL_MS = 10_000;
const EARLIER_POLL_MS = 30_000;

/** For the person at home. Needs no wallet, account or crypto. */
export function AskScreen({ onLeave }: { onLeave: () => void }) {
  const [mine, setMine] = useState<MyAsk | null>(loadMyAsk);
  const [earlier, setEarlier] = useState(loadEarlierAsks);
  const [remembered, setRemembered] = useState(true);
  return (
    <div className="flex flex-1 flex-col p-4">
      {!mine && <Earlier asks={earlier} />}
      {mine ? (
        <Waiting
          mine={mine}
          remembered={remembered}
          onNew={() => {
            setEarlier(retireMyAsk(mine, earlier));
            setMine(null);
          }}
        />
      ) : (
        <AskForm
          onCreated={(created) => {
            setRemembered(saveMyAsk(created));
            setMine(created);
          }}
        />
      )}
      {mine && <Earlier asks={earlier} />}
      <button type="button" onClick={onLeave} className="btn-link mt-4 min-h-11 text-sm">
        I have a wallet and want to pay a bill
      </button>
    </div>
  );
}

function AskForm({ onCreated }: { onCreated: (mine: MyAsk) => void }) {
  const [billers, setBillers] = useState<{ serviceId: string; displayName: string }[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [billerId, setBillerId] = useState("");
  const [meter, setMeter] = useState("");
  const [meterType, setMeterType] = useState<MeterType>("prepaid");
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    fetchAskBillers()
      .then((list) => {
        if (cancelled) return;
        setBillers(list);
        setBillerId(list[0]?.serviceId ?? "");
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err, "Could not load the electricity companies."));
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const details = {
      billerId,
      meter: meter.replace(/[\s-]/g, ""),
      meterType,
      phone: phone.replace(/[-()]/g, " ").replace(/\s+/g, " ").trim(),
      amountKobo: nairaInputToKobo(amount),
      name: name.trim(),
    };
    if (!/^\d{5,20}$/.test(details.meter)) return setError("Check the meter number. It is only digits, usually 11 or 13.");
    if (!/^(\+?234|0)[789][01]\d{8}$/.test(details.phone.replace(/ /g, "")))
      return setError("Enter a Nigerian mobile number, like 0803 123 4567.");
    if (details.amountKobo <= 0) return setError("Enter how much light you need, in naira.");
    const created = await createAsk(details);
    // The same check the link gets when it is opened, so a link that can't
    // be read is never sent.
    if (!parseAsk(created.ask)) return setError("Something here doesn't look right. Please check each box.");
    onCreated(created);
  }

  if (!billers) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-sm text-stone-600">
        {error ? (
          <>
            <p role="alert" className="text-red-600">{error}</p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="btn-primary px-5">
              Try again
            </button>
          </>
        ) : (
          <p role="status">Loading…</p>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-stone-900">Ask for light</h2>
        <p className="mt-1 text-sm text-stone-600">
          Send a link to someone who can pay. The token comes back to this phone. You need no wallet.
        </p>
      </div>
      <label className="block text-sm text-stone-700">
        Electricity company
        <select className="field bg-white" value={billerId} onChange={(e) => setBillerId(e.target.value)}>
          {billers.map((b) => (
            <option key={b.serviceId} value={b.serviceId}>{b.displayName}</option>
          ))}
        </select>
      </label>
      <label className="block text-sm text-stone-700">
        Meter number
        <input className="field" inputMode="numeric" autoComplete="off" maxLength={30} value={meter} onChange={(e) => setMeter(e.target.value)} />
      </label>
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
        How much? (₦)
        <input className="field" inputMode="decimal" autoComplete="off" maxLength={12} placeholder="e.g. 5000" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <label className="block text-sm text-stone-700">
        Your phone number
        <input className="field" type="tel" autoComplete="tel" maxLength={22} placeholder="e.g. 0803 123 4567" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </label>
      <label className="block text-sm text-stone-700">
        Your name, so they know it's you
        <input className="field" autoComplete="off" maxLength={MAX_NAME} placeholder="e.g. Mama Bisi" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={!meter.trim() || !phone.trim() || !amount.trim() || !name.trim() || !billerId} className="btn-primary w-full">
        Make my link
      </button>
      <p className="text-xs text-stone-600">Anyone with the link can see your meter and phone number. Send it only to people you trust.</p>
    </form>
  );
}

function Waiting({ mine, remembered, onNew }: { mine: MyAsk; remembered: boolean; onNew: () => void }) {
  const [payment, setPayment] = useState<AskPayment | null>(null);
  const [offline, setOffline] = useState(false);
  const [copied, setCopied] = useState<boolean | null>(null);
  const { ask } = mine;
  const link = askLink(ask);
  const message = `Please help me pay for light: ${formatKobo(ask.amountKobo)}. The token comes straight to my phone. ${link}`;
  const paid = payment?.status === "paid";

  useEffect(() => {
    if (paid) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      clearTimeout(timer);
      // Costs data, so only while someone is looking.
      if (document.visibilityState === "visible") {
        try {
          const found = mainPayment(await fetchAskPayments(mine));
          if (stopped) return;
          setPayment(found);
          setOffline(false);
        } catch {
          if (!stopped) setOffline(true);
        }
      }
      if (!stopped) timer = setTimeout(() => void check(), POLL_MS);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    void check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [mine, paid]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const didNotWork = payment?.status === "failed" || payment?.status === "refunded";
  const onItsWay = payment?.status === "funded" || payment?.status === "paying";

  return (
    <div className="space-y-4">
      <div role="status">
        <h2 className="text-xl font-bold text-stone-900">
          {paid ? "Light has been paid for" : onItsWay ? "Paid. Getting your token…" : "Send your link"}
        </h2>
        <p className="mt-1 text-sm text-stone-600">
          {paid
            ? payment.token
              ? `${formatKobo(payment.amountKobo)} was paid for your meter.`
              : `${formatKobo(payment.amountKobo)} was paid. There is no token to type in. If your meter is prepaid, call the person who paid.`
            : onItsWay
              ? "This can take a few minutes. The token will show here."
              : `${formatKobo(ask.amountKobo)} for meter ${ask.meter}. The token will show here when it's paid.`}
        </p>
        {didNotWork && (
          <p className="mt-2 text-sm text-red-600">
            Someone paid, but the light was not bought. Their money is theirs to get back. You can send the link again.
          </p>
        )}
      </div>
      {paid ? (
        <TokenCard order={{ status: "paid", token: payment.token, units: payment.units, customerRef: ask.meter }} />
      ) : (
        !onItsWay && (
          <>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(message)}`}
              target="_blank"
              rel="noreferrer"
              className="btn-primary flex w-full items-center justify-center"
            >
              Send on WhatsApp
            </a>
            <button type="button" onClick={() => void copy()} className="btn-link min-h-11 w-full text-sm">
              {copied ? "Link copied" : "Copy the link"}
            </button>
            {copied === false && (
              <p role="alert" className="break-all text-xs text-stone-700">Could not copy. Press and hold: {link}</p>
            )}
          </>
        )
      )}
      {!paid && (
        <p className="text-xs text-stone-600">
          {offline
            ? "No connection. We'll keep checking."
            : remembered
              ? "You can close this page. Come back on this phone to see the token."
              : "Keep this page open: this browser won't remember your request."}
        </p>
      )}
      <button type="button" onClick={onNew} className="btn-link min-h-11 w-full text-sm">
        {paid ? "Ask again" : "Change something (makes a new link)"}
      </button>
    </div>
  );
}

/** Tokens from links that were sent before the current request. */
function Earlier({ asks }: { asks: MyAsk[] }) {
  return asks.map((a) => <EarlierAsk key={a.ask.key} mine={a} />);
}

function EarlierAsk({ mine }: { mine: MyAsk }) {
  const [payment, setPayment] = useState<AskPayment | null>(null);
  const paid = payment?.status === "paid";

  useEffect(() => {
    if (paid) return;
    let stopped = false;
    const check = () => {
      if (document.visibilityState !== "visible") return;
      fetchAskPayments(mine).then(
        (list) => {
          if (!stopped) setPayment(mainPayment(list));
        },
        () => {}, // The next check may work; there is nothing for them to do.
      );
    };
    check();
    const timer = setInterval(check, EARLIER_POLL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [mine, paid]);

  if (!payment || payment.status === "failed" || payment.status === "refunded") return null;
  return (
    <section role="status" aria-label="Earlier request" className="card my-4">
      <h3 className="font-bold text-stone-900">Your earlier request was paid</h3>
      <p className="mt-1 text-sm text-stone-600">
        {formatKobo(payment.amountKobo)} for meter {mine.ask.meter}.{!paid && " The token will show here."}
      </p>
      {paid && (
        <TokenCard order={{ status: "paid", token: payment.token, units: payment.units, customerRef: mine.ask.meter }} />
      )}
    </section>
  );
}
