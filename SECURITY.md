# Security

The BillSteady web app is non-custodial by architecture, not policy. This
file describes the security model and how to report a problem.

## Security model

- **No secrets in the client bundle.** Everything with a `VITE_` prefix is
  public by definition; private keys and API keys never go here. The only
  key in the app is the SEP-10 server's *public* signing key, which is
  supposed to be public.
- **The browser never invents money values.** The backend owns the quote
  (rate, stroop amount, 32-byte `order_ref`, expiry). The client signs
  exactly those values; it cannot invent a rate, an amount, or an
  `order_ref`.
- **Every payment is signed by the user's own wallet** and calls the router
  contract directly — funds move payer-to-settlement with no custody.
- **SEP-10 is validated, not trusted.** The client verifies the challenge's
  signature against a known, pinned server key before signing anything.
- **Money is integer minor units.** Kobo and stroops are handled as integers
  (and stroops as strings on the wire), never floats.

## Status (honest)

12 Vitest tests + 7 Playwright E2E tests pass; the E2E suite catches
unhandled page errors and has already found two real bugs. The suite uses a
test-only mock seam for the wallet and backend API, so it proves the UI
state machine and API wiring, not a real wallet extension or a live backend.

## Reporting a vulnerability

Please report security issues privately, not in a public issue: use GitHub's
private vulnerability reporting (this repo's **Security** tab → **Report a
vulnerability**). Do not disclose a suspected vulnerability in an issue or PR
until it has been addressed.
