import { useCallback, useEffect, useState } from "react";
import { LockIcon } from "../components/icons";
import { fetchBalances, requestTestXlm, type WalletBalances } from "../lib/balances";
import { errorText } from "../lib/errorText";
import { formatBalance } from "../lib/format";
import { IS_TESTNET } from "../lib/network";

export function WalletScreen({ address, onDisconnect }: { address: string; onDisconnect: () => void }) {
  const [balances, setBalances] = useState<WalletBalances | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [funding, setFunding] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setBalances(await fetchBalances(address));
    } catch (err) {
      setError(errorText(err, "Could not load your balance."));
    }
  }, [address]);

  useEffect(() => {
    void load();
  }, [load]);

  async function getTestXlm() {
    setFunding(true);
    setError(null);
    try {
      await requestTestXlm(address);
      await load();
    } catch (err) {
      setError(errorText(err, "Could not get test XLM right now. Please try again in a minute."));
    } finally {
      setFunding(false);
    }
  }

  return (
    <div className="space-y-4 p-4">
      <div className="card">
        <p className="flex items-center gap-1.5 text-xs text-stone-600">
          <LockIcon className="h-3.5 w-3.5" /> Your connected wallet
        </p>
        <p className="mt-1 font-mono text-sm font-semibold text-stone-800">
          <span className="sr-only">{address}</span>
          <span aria-hidden="true">
            {address.slice(0, 6)}…{address.slice(-6)}
          </span>
        </p>
      </div>

      <div className="card" aria-live="polite">
        <p className="text-xs text-stone-600">Your balance</p>
        {!balances && !error && <p className="mt-2 text-sm text-stone-600">Loading…</p>}
        {balances && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <span className="text-lg font-extrabold tabular-nums text-brand-700">{formatBalance(balances.xlm)} XLM</span>
            <span className="text-lg font-extrabold tabular-nums text-stone-800">
              {formatBalance(balances.usdc ?? 0n)} USDC
            </span>
          </div>
        )}
        {balances && !balances.funded && (
          <p className="mt-2 text-sm text-stone-700">This wallet is new. It needs some XLM before it can pay a bill.</p>
        )}
        {error && (
          <p role="alert" className="mt-2 text-sm text-red-600">
            {error}{" "}
            <button type="button" onClick={() => void load()} className="btn-link">
              Try again
            </button>
          </p>
        )}
        {IS_TESTNET && balances && !balances.funded && (
          <button type="button" onClick={() => void getTestXlm()} disabled={funding} className="btn-primary mt-3 w-full">
            {funding ? "Getting test XLM…" : "Get free test XLM"}
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={onDisconnect}
        className="min-h-11 w-full rounded-full border border-stone-300 bg-white py-2.5 text-sm font-semibold text-stone-700 transition-transform active:scale-95"
      >
        Disconnect wallet
      </button>
    </div>
  );
}
