# BillSteady Web

Pay real Nigerian bills (electricity, airtime, data, cable, school fees)
straight from your Stellar wallet, in XLM or USDC. Non-custodial, always —
BillSteady never holds your funds; every payment is signed by your own
wallet and moves directly to the biller.

**Live:** https://billsteady-web.vercel.app

## Status (as of 2026-11-12)

This repo pivoted from a naira-only "no crypto" bill planner to this
non-custodial Stellar/stablecoin bill-pay app — see CLAUDE.md for the full
reasoning. The old planner UI (PlannerScreen/BillsScreen/AskForTimeScreen,
`planner.ts`) has been removed entirely, not extended.

**Built:**
- Wallet connect via Stellar Wallets Kit (Varial, formerly Freighter; Lobstr, xBull, Albedo,
  Rabet — hand-picked, not the kit's full default set; see `src/lib/wallet.ts`
  for why) and SEP-10 Web Authentication (client side) against
  `billsteady-backend`'s `sep10-auth` function.
- Three screens: **Wallet** (real XLM/USDC balances via Horizon), **Pay a
  bill** (server-driven biller catalogue → verify → server quote → sign &
  pay, invoking `billsteady-contracts`' `BillPaymentRouter.pay()`),
  **History** (past payments, including the "refund due" state).
- The backend owns the quote. `POST /payment-orders` sends only the bill,
  the signed-in wallet and an idempotency key; the response supplies the
  naira amount, the NGN/asset rate, the exact stroop amount, the 32-byte
  `order_ref` and its expiry. The browser never invents a rate, an amount
  or an `order_ref` (that used to be client-side; it is not any more).
- A biller whose amount cannot be verified (prepaid electricity) asks the
  payer for a naira amount instead of failing or guessing one.
- Settlement is reported honestly: `paid` means the biller was paid;
  `failed` means the on-chain payment landed but delivery did not, shown as
  "Payment received" plus "a refund is owed", never "Paid". An `unconfirmed`
  result keeps the tx hash and tells the user not to pay twice.
- Code-split so the initial bundle (before connecting a wallet) stays
  **~53KB gzip** — under this product's 200KB first-load budget. The
  heavy pieces (`@stellar/stellar-sdk`, the wallet connector SDKs) only
  load once the user taps "Connect wallet," not before. This needed real
  restructuring, not just hoping Vite would tree-shake it away — see
  `src/App.tsx`'s `lazy()` screen imports and `src/lib/wallet.ts`'s
  dynamic-imported kit.

**Genuinely verified:** 55/55 Vitest tests, clean typecheck/lint, clean
production build, 16/16 Playwright E2E tests (see "End-to-end tests" below),
smoke-tested (`vite preview` + curl) that the built app serves correctly.
The API client, request payloads, response types and UI status handling are
reconciled against `billsteady-backend`'s `README.md` and its
`supabase/functions/_shared/api-handler.ts`, and `pay()` against
`billsteady-contracts`' `router/` interface — not inferred from docs alone.

**Exercised for real on 2026-12-28 (testnet, local backend):** the production
build in Chrome with nothing mocked in the app, against a local Postgres +
PostgREST + Edge Functions stack, live Soroban RPC and the deployed router.
Covered: sign-in, funding from Friendbot, a paid bill, a declined signature,
a tab closed right after signing, and a confirmation that never reached the
backend. The wallet was a scripted stand-in for the Rabet extension. Real
Albedo was only opened and closed, never used to sign.

This is how two money bugs were found that every mocked test had missed:
`payBill` used Node's `Buffer`, so every browser payment failed; and a
timeout after signing said "Payment failed", inviting a second payment.

**Two real bugs were found and fixed while building the E2E suite — not
hypothetical, both would have shipped silently:**
1. `src/lib/sep10.ts`'s `requestChallenge` did `new URL(relativePath)` with
   no base, which throws in this app's default `VITE_API_BASE_URL=""`
   config. Every unit test mocked `requestChallenge` entirely, so none of
   them ever executed this line. Fixed by passing `window.location.origin`
   as the base.
2. Nothing caught a failure in any SEP-10 step after a successful wallet
   connect (the challenge request, `validateChallenge`'s real
   cryptographic checks, signing, the token exchange). A failure there —
   which will happen in production for ordinary reasons: a network
   hiccup, a misconfigured server key, a malformed challenge — left the
   user stuck on the connect screen with no visible error and an
   unhandled promise rejection in the console. `src/lib/useAuth.ts` now
   wraps the whole `signIn` flow in a try/catch with its own error state,
   not just `wallet.ts`'s connect-specific one.

Both were caught by the E2E suite asserting no uncaught page error
occurred during each flow, not by any unit test — see the comment at the
top of `e2e/pay-bill.spec.ts`.

**Not verified, stated plainly:**
- No payment signed with a real wallet extension or with Albedo's own
  window in this round, and nothing on a physical phone.
- The current code has not run against the **deployed** Supabase project,
  and real VTpass verification responses are unseen (no sandbox account).
- `VITE_ROUTER_CONTRACT_ID` and `VITE_USDC_ISSUER` have verified testnet
  defaults in `src/lib/stellar.ts`; there is deliberately no mainnet
  router default because no mainnet deployment exists yet.
- `VITE_SEP10_SERVER_SIGNING_KEY`: this app pins the expected server
  signing key via env var rather than fetching it from a
  `<home-domain>/.well-known/stellar.toml` (which the full SEP-10 spec
  describes) — a deliberate simplification for a backend that's a
  Supabase Edge Function, not a domain hosting its own stellar.toml. The
  actual security-relevant check (verifying the challenge's signature
  against a known, trusted key before signing anything) still happens;
  it's just sourced from config instead of a TOML fetch.
- The backend currently settles **no** bill in non-demo mode: the on-chain
  payment is verified and recorded, but there is no VTpass `/pay` call
  yet, so the order is marked `failed` and a refund is owed. The UI says
  this. Do not read "pay flow works" as "users can pay real bills yet".

## Why this is not ready for real users yet

The app itself is shippable; the surrounding business and infrastructure
are not. Real launch requires: a provisioned Supabase project and deployed
Edge Functions, a VTpass (or equivalent) production/sandbox account, a
licensed partner or merchant-of-record, a legal opinion on the
stablecoin-to-naira flow, an external smart-contract audit, and a mainnet
router deployment. None of those are code changes in this repo.

## Related repos

- [billsteady-backend](https://github.com/Billsteady-xyz/billsteady-backend) — Supabase backend
- [billsteady-contracts](https://github.com/Billsteady-xyz/billsteady-contracts) — the `BillPaymentRouter` Soroban contract
- [billsteady-landing](https://github.com/Billsteady-xyz/billsteady-landing) — the public landing page (live, reflects this same pivot)

## Development

```bash
pnpm install
pnpm dev        # start the dev server
pnpm test       # unit test suite (Vitest)
pnpm lint       # eslint
pnpm typecheck  # tsc
pnpm build      # production build
```

## End-to-end tests

`pnpm test:e2e` runs 16 Playwright tests against a built + previewed
app: the full connect → balances → pick a bill → verify → server quote →
sign & pay → history flow; the amount-required path for a biller that
cannot price at verification; a recorded settlement failure (asserting the
UI says "Payment received"/refund owed and never "Paid"); a bill-verification
failure; a retryable biller-catalogue failure; a wallet-connect failure;
a SEP-10 challenge that fails real validation; and lost, uncertain, rejected
and interrupted payments, expired sessions, popup wallets and new wallets — each asserting the UI
shows something honest and that no uncaught page error occurred (see the
two bugs above, both caught exactly this way).

**What's real vs. mocked**, since there's no real wallet extension or live
backend in this environment:
- **Real**: `src/lib/sep10.ts`'s `validateChallenge` runs its actual
  cryptographic/structural checks against a genuinely signed challenge
  transaction built in `e2e/fixtures/sep10Challenge.ts` (using a fixed,
  published, test-only keypair in `e2e/fixtures/testServerKeypair.ts` —
  never funded, never meaningful outside this fixture). The UI's full
  state machine runs for real: every screen transition, every API call's
  arguments, every error path.
- **Mocked via a test-only code seam**: `src/lib/wallet.ts`'s wallet kit
  and `src/lib/payment.ts`'s `payBill` each have a branch gated behind
  `VITE_E2E_MOCK === "true"` (only ever set by `playwright.config.ts`'s
  `webServer.env` — dead code in any real build, dev, or prod
  environment). The wallet mock reads test-configured behavior from
  `window.__E2E__`, set per-test via `page.addInitScript`. The payment
  mock deliberately does NOT try to fake Soroban RPC's JSON-RPC traffic —
  that's `billsteady-contracts`' own job, already proven on testnet there
  (see that repo). It still calls the real `signTransaction` callback, so
  the UI → wallet wiring is genuinely exercised.
- **Mocked via network interception**: the backend API
  (`src/lib/api.ts`'s endpoints — biller catalogue, bill verification,
  quotes, settlement, history) and Horizon account balances are mocked with
  `page.route`, so the suite needs no running backend.
  The mocks return the exact shapes the backend's handler produces, and the
  suite asserts the request payloads too (no client `orderRefHex`; the
  quote's stroop amount and on-chain biller id reach `pay()` unchanged).

**What this does not prove**: that a real wallet browser extension, the
real deployed `billsteady-backend`, or the real `billsteady-contracts`
router behave the same way as these mocks assume. Reconcile against those
repos' real interfaces before trusting this end to end.

## License

MIT — see [LICENSE](LICENSE).
