import { useEffect, useState } from "react";
import { LockIcon, WalletIcon } from "../components/icons";
import { loadMyAsk } from "../lib/ask";
import { IS_TESTNET } from "../lib/network";
import { preloadWallet } from "../lib/wallet";

export function ConnectWalletScreen({
  onConnect,
  onApprove,
  onCancel,
  onAsk,
  awaitingApproval,
  connecting,
  notice,
  error,
}: {
  onConnect: () => void;
  onApprove: () => void;
  onCancel: () => void;
  /** Absent when they came to answer someone else's request. */
  onAsk?: () => void;
  awaitingApproval: boolean;
  connecting: boolean;
  notice: string | null;
  error: string | null;
}) {
  return (
    <>
    {onAsk && !awaitingApproval && <AskFirst onAsk={onAsk} />}
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
        <WalletIcon className="h-8 w-8" />
      </div>
      {awaitingApproval ? (
        <ApproveStep onApprove={onApprove} onCancel={onCancel} busy={connecting} />
      ) : (
        <>
          <h2 className="mt-5 text-xl font-bold text-stone-900">Connect your Stellar wallet</h2>
          <p className="mt-2 max-w-xs text-sm text-stone-600">
            Use Varial (formerly Freighter), Lobstr, xBull, Albedo or Rabet. No new account, and we never ask for your secret phrase.
          </p>
          {notice && !error && (
            <p role="status" className="mt-4 max-w-xs rounded-xl bg-sunrise-100 p-3 text-sm text-stone-800">
              {notice}
            </p>
          )}
          <button type="button" onClick={onConnect} disabled={connecting} className="btn-primary mt-6 px-7">
            {connecting ? "Connecting…" : "Connect wallet"}
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="mt-3 max-w-xs text-sm text-red-600">
          {error}
        </p>
      )}
      <p className="mt-5 flex items-center gap-1.5 text-xs text-stone-600">
        <LockIcon className="h-3.5 w-3.5" /> Only you can approve payments, in your own wallet.
      </p>
      {IS_TESTNET && !awaitingApproval && (
        <p className="mt-6 max-w-xs text-xs text-stone-600">
          New to this?{" "}
          <a href="https://albedo.link" target="_blank" rel="noreferrer" className="btn-link">
            Albedo
          </a>{" "}
          works in your phone's browser with nothing to install. You can get free test XLM after you connect.
        </p>
      )}
    </div>
    </>
  );
}

/** Whoever needs the light comes first, and the way back to a request they
 * already sent: they were told the token would be here. */
function AskFirst({ onAsk }: { onAsk: () => void }) {
  const [sent] = useState(() => loadMyAsk() !== null);
  return (
    <section aria-label="Ask for light" className="card m-4 mb-0 border-l-4 border-l-sunrise-500">
      <h2 className="text-lg font-bold text-stone-900">{sent ? "You asked for light" : "Need light at home?"}</h2>
      <p className="mt-1 text-sm text-stone-600">
        {sent
          ? "See if it has been paid, and get your token."
          : "Send a link to family abroad. They pay, and the token comes to your phone. You need no wallet."}
      </p>
      <button type="button" onClick={onAsk} className="btn-primary mt-3 w-full">
        {sent ? "See my request" : "Ask someone to pay"}
      </button>
    </section>
  );
}

function ApproveStep({ onApprove, onCancel, busy }: { onApprove: () => void; onCancel: () => void; busy: boolean }) {
  useEffect(() => {
    preloadWallet().catch(() => {});
  }, []);
  return (
    <>
      <h2 className="mt-5 text-xl font-bold text-stone-900">One more tap</h2>
      <p className="mt-2 max-w-xs text-sm text-stone-600">
        Approve the sign-in to prove this wallet is yours. It costs nothing and moves no money.
      </p>
      <button type="button" onClick={onApprove} disabled={busy} className="btn-primary mt-6 px-7">
        {busy ? "Waiting for your wallet…" : "Approve sign-in"}
      </button>
      <button type="button" onClick={onCancel} disabled={busy} className="btn-link mt-4 text-sm">
        Use a different wallet
      </button>
    </>
  );
}
