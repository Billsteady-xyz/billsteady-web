# BillSteady

**Someone in Nigeria sends a link. Someone abroad pays the light bill from
their own Stellar wallet. The electricity token appears on the first person's
phone.**

Try it (Stellar testnet, free test money): https://billsteady-web.vercel.app

> **This is a testnet preview.** The Stellar payment is real testnet money
> moving through a deployed Soroban contract. The step after it, buying
> electricity from VTpass, is **simulated**: the token you see is twenty zeros.
> The VTpass client is written from its public documentation and has never run
> against an account. No real bill gets paid.

## Why

Prepaid meters in Nigeria run on a 20-digit token. When someone abroad pays for
family at home, the token goes to the payer, who has to pass it on while the
house sits in the dark. BillSteady sends it to the person standing at the meter.

## Try it in three minutes

You need no Nigerian meter and no wallet install.

1. **The person at home.** Open the site and tap **No wallet? Ask someone to pay
   for your light**. Use any 11 digits as the meter, `0803 123 4567` as the
   phone, and any amount from ₦50. Tap **Copy the link**.
2. **The person who pays.** Open the link in another browser or a private window.
   Connect a wallet: [Albedo](https://albedo.link) works in the browser with
   nothing to install. New wallets get free test XLM from the **Wallet** tab.
   Continue, get a price, then sign and pay.
3. **Back at home.** The token appears on the first page within ten seconds.

Or skip the link and pay a bill directly from **Pay a bill**.

## Proof on Stellar

| | |
| --- | --- |
| Router contract (testnet) | [`CCTMNS55XRTO54S4FBQ3Y2MBYNONKJ3DFUYZDFEGTABEBPBYZFWSPZOA`](https://stellar.expert/explorer/testnet/contract/CCTMNS55XRTO54S4FBQ3Y2MBYNONKJ3DFUYZDFEGTABEBPBYZFWSPZOA) |
| Payment made through this site | [`0bf25878…2ebe`](https://stellar.expert/explorer/testnet/tx/0bf25878c760bd20b2daf6ec0599b38f44933a888364104528d7ed6470a22ebe) |
| Payment whose confirmation was cut off, recovered by the scheduled job | [`0ae62646…cc56`](https://stellar.expert/explorer/testnet/tx/0ae626468708daaf265050a300e8dbc5a95cf107206fb3a268a1b27861d2cc56) |

## How it works

```
 Home (no wallet)            Payer (own wallet)                BillSteady
 ───────────────             ──────────────────                ──────────
 makes a secret S
 link has SHA-256(S) ──────► opens link, signs in (SEP-10)
                             gets a price ───────────────────► locks rate, amount, order_ref
                             signs router.pay() ──► Stellar
                                 payer ──► settlement address, in one transfer
                                                               reads BillPaid from the chain,
                                                               checks payer, token, amount, biller,
                                                               order_ref, then buys the token
 asks with S ◄──────────────────────────────────────────────── token
```

- **No keys, no deposits, no balance in the contract.** `pay()` moves XLM or USDC
  from the payer to the biller's registered settlement address in one transfer,
  and only the payer's own signature can start it. Changing that address takes
  2 of 3 signers.
- **You still trust whoever owns the settlement address** from the moment you pay
  until the bill is bought. On testnet that is a test account of ours. For real
  money it has to be a licensed partner's.
- **The chain is the proof, not the browser.** The backend ignores what the
  client claims and reads the contract event itself. The bill is bought only
  after that.
- **A closed tab can't lose a payment.** The hash is saved before the
  transaction is sent, and a job reads the contract's events every five minutes
  to settle anything the browser never reported.
- **Unknown is not failed.** If the biller's answer is unclear, the order waits
  and asks again. It never buys twice.

### Choices behind the link

- The link carries only the **hash** of the secret, so it can be forwarded to a
  whole family group. Anyone in it can pay. Only the asker's phone can read the
  token.
- The details sit after the `#`, which browsers don't send to servers.
- Asking stores nothing on our side, so there is nothing to spam.
- The asker is **not** shown the transaction or the payer's address. On a public
  ledger, either one would show the family everything the payer owns.
- Two relatives can open the same link. The second is told it is already paid.
  Two people signing within the same few seconds can still both pay.

## How to run

Needs Node 22+ and pnpm.

```bash
pnpm install
VITE_API_BASE_URL=https://lxozpxviolshuthqnuat.supabase.co/functions/v1 \
VITE_SEP10_SERVER_SIGNING_KEY=GA7AVBKMFILOG4LOJTJTM7QJYII27VU5OWJOK7OUUROBSDAPJNFTDSO3 \
pnpm dev
```

Both values are public. This runs the app on your machine against the hosted
testnet backend. To run your own, see
[billsteady-backend](https://github.com/Billsteady-xyz/billsteady-backend).

```bash
pnpm test        # unit tests
pnpm test:e2e    # browser tests; needs Google Chrome
pnpm lint && pnpm typecheck
```

The browser tests check sign-in challenges for real, against challenges signed
with a throwaway key. The wallet, the Soroban call and the backend are mocked
there. The real ones were exercised separately, by the payments linked above.

## What isn't done

- **VTpass is simulated**, as above. A sandbox account is the next step.
- **Not legal to run for real money yet.** Turning stablecoins into naira bill
  payments needs a licensed partner in Nigeria and legal advice.
- **The contract is unaudited**, and there is no mainnet deployment.
- **Refunds are sent by a person.** The app records and shows them.
- Payments were tested with a scripted wallet. Not yet tested on physical phones.
- Demand is unproven. A survey is running; it has no answers yet.

## The rest of the project

- [billsteady-contracts](https://github.com/Billsteady-xyz/billsteady-contracts): the Soroban router (Rust)
- [billsteady-backend](https://github.com/Billsteady-xyz/billsteady-backend): sign-in, prices, payment checks, settlement (Supabase, Deno)
- [billsteady-landing](https://github.com/Billsteady-xyz/billsteady-landing): the public site

MIT licensed. See [LICENSE](LICENSE).
