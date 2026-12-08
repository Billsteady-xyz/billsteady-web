# Contributing to billsteady-web

This repo is the React + Vite PWA (wallet connect, SEP-10 sign-in, pay a bill). It's one of four BillSteady repos: [`billsteady-backend`](https://github.com/Billsteady-xyz/billsteady-backend), [`billsteady-contracts`](https://github.com/Billsteady-xyz/billsteady-contracts), [`billsteady-landing`](https://github.com/Billsteady-xyz/billsteady-landing). BillSteady is a non-custodial bill-pay app for Nigeria on Stellar. Users pay electricity, airtime, data and cable bills in XLM or USDC from their own wallet, and we never hold funds or keys.

## Finding and claiming work

1. Pick an open issue. Each one states the problem, evidence, scope, "done when" checks and what's out of scope. Issues labelled `good first issue` don't need knowledge of the whole system. The `size: trivial`, `size: medium` and `size: high` labels give the rough effort.
2. Comment on the issue to claim it, with a sentence on how you plan to do it. The maintainer assigns it to you. Please hold one claimed issue at a time.
3. If an assigned issue has no PR or progress update for 7 days, it may be unassigned so someone else can pick it up.
4. For anything not covered by an issue, open an issue first. PRs without an agreed issue may be closed.

The maintainer aims to reply to new issues, claims and PRs within 2 working days.

## Making a change

You need Node 20+ and pnpm. Before opening a PR, run the same checks CI runs:

```sh
pnpm install --frozen-lockfile
pnpm test        # Vitest unit tests
pnpm lint
pnpm typecheck
pnpm build
pnpm test:e2e    # Playwright (not yet in CI - see #2)
```

PR rules:
- Keep each PR to one issue, and put `Closes #N` in the description.
- Add or update tests for the behaviour you change. A fix should come with a test that fails without it.
- Keep the diff focused: no drive-by refactors or reformatting outside the issue's scope.
- CI must be green before review.

## Project rules

- Never put secrets in `VITE_*` variables: everything prefixed `VITE_` ships in the client bundle.
- Amounts are integer minor units (kobo, stroops) end to end. No floats, ever.

## Reporting a security problem

Don't open a public issue. Report it privately through GitHub: go to the **Security** tab of this repo, then **Report a vulnerability**. See [SECURITY.md](SECURITY.md) for the security model.

## License

By contributing, you agree that your contributions are licensed under this repo's [MIT License](LICENSE).
