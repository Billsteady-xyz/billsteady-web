import { lazy, type ReactNode, Suspense, useCallback, useState } from "react";
import { IS_TESTNET } from "./lib/network";
import { useAuth } from "./lib/useAuth";
import { ConnectWalletScreen } from "./screens/ConnectWalletScreen";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { BrandMark, HistoryIcon, PayIcon, WalletIcon } from "./components/icons";

// Lazy: each of these pulls in @stellar/stellar-sdk, which is most of this
// app's JS weight. None of it is needed until the user is actually
// connected, so it shouldn't be part of the bundle the user downloads just
// to see the "Connect wallet" screen.
const WalletScreen = lazy(() => import("./screens/WalletScreen").then((m) => ({ default: m.WalletScreen })));
const PayBillScreen = lazy(() => import("./screens/PayBillScreen").then((m) => ({ default: m.PayBillScreen })));
const HistoryScreen = lazy(() => import("./screens/HistoryScreen").then((m) => ({ default: m.HistoryScreen })));

const PendingPayments = lazy(() =>
  import("./components/PendingPayments").then((m) => ({ default: m.PendingPayments })),
);

type Tab = "wallet" | "pay" | "history";

const TABS: { id: Tab; label: string; Icon: typeof WalletIcon }[] = [
  { id: "wallet", label: "Wallet", Icon: WalletIcon },
  { id: "pay", label: "Pay a bill", Icon: PayIcon },
  { id: "history", label: "History", Icon: HistoryIcon },
];

/** Loads and fails on its own, without taking the rest of the app down. */
function Section({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary>
      <Suspense
        fallback={
          <div role="status" className="flex flex-1 items-center justify-center p-6 text-sm text-stone-600">
            Loading…
          </div>
        }
      >
        {children}
      </Suspense>
    </ErrorBoundary>
  );
}

export default function App() {
  const [tab, setTab] = useState<Tab>("pay");
  const auth = useAuth();
  // Bumped when an earlier payment is resolved, so History reloads.
  const [historyVersion, setHistoryVersion] = useState(0);
  // Bumped when a payment is left unresolved, so the banner picks it up.
  const [pendingVersion, setPendingVersion] = useState(0);
  const refreshHistory = useCallback(() => setHistoryVersion((n) => n + 1), []);

  return (
    <div className="min-h-dvh-fallback mx-auto flex max-w-md flex-col">
      <header
        className="sticky top-0 z-10 flex items-center gap-2 border-b border-brand-100 bg-white/95 p-4 backdrop-blur"
        style={{ paddingTop: "max(1rem, env(safe-area-inset-top))" }}
      >
        <BrandMark />
        <div>
          <h1 className="text-lg font-bold leading-tight text-brand-700">BillSteady</h1>
          <p className="text-xs text-stone-600">Pay a bill with XLM or USDC</p>
        </div>
      </header>
      {IS_TESTNET && (
        <p className="bg-sunrise-100 px-4 py-2 text-center text-xs font-semibold text-stone-800">
          Test version: uses free test money. No real bill gets paid.
        </p>
      )}

      <main className="flex flex-1 flex-col pb-2">
        {!auth.isAuthenticated || !auth.address || !auth.token ? (
          <ConnectWalletScreen
            onConnect={auth.signIn}
            onApprove={auth.approveSignIn}
            onCancel={auth.cancelSignIn}
            awaitingApproval={auth.awaitingApproval}
            connecting={auth.connecting}
            notice={auth.notice}
            error={auth.error}
          />
        ) : (
          <>
            <Section>
              <PendingPayments
                key={`${auth.address}-${pendingVersion}`}
                token={auth.token}
                address={auth.address}
                onResolved={refreshHistory}
              />
            </Section>
            {/* Hidden, not unmounted, and in its own error boundary: nothing
                that happens in another tab may abandon a payment that is
                waiting for the wallet. */}
            <div className={tab === "pay" ? "flex flex-1 flex-col" : "hidden"}>
              <Section>
                <PayBillScreen
                  key={auth.address}
                  active={tab === "pay"}
                  token={auth.token}
                  address={auth.address}
                  sign={auth.signTransaction}
                  onOpenWallet={() => setTab("wallet")}
                  onUnresolved={() => setPendingVersion((n) => n + 1)}
                />
              </Section>
            </div>
            {tab === "wallet" && (
              <Section>
                <WalletScreen address={auth.address} onDisconnect={auth.signOut} />
              </Section>
            )}
            {tab === "history" && (
              <Section>
                <HistoryScreen key={historyVersion} token={auth.token} address={auth.address} />
              </Section>
            )}
          </>
        )}
      </main>

      {auth.isAuthenticated && (
        <nav
          className="sticky bottom-0 flex border-t border-brand-100 bg-white/95 p-1.5 backdrop-blur"
          style={{ paddingBottom: "max(0.375rem, env(safe-area-inset-bottom))" }}
        >
          {TABS.map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`flex flex-1 flex-col items-center gap-0.5 rounded-lg py-2 text-xs font-medium transition-colors active:scale-95 ${
                  active ? "bg-brand-50 text-brand-700" : "text-stone-600"
                }`}
                aria-current={active ? "page" : undefined}
              >
                <Icon className={`h-5 w-5 ${active ? "text-brand-600" : "text-stone-400"}`} />
                {label}
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
