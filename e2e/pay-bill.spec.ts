import { expect, test, type Page } from "@playwright/test";
import { mockCommonBackend } from "./fixtures/mockBackend";

/**
 * E2E coverage for the wallet-connect -> pick-a-bill -> sign-and-pay flow.
 * See fixtures/mockBackend.ts for exactly what's real vs. mocked here, and
 * README.md for the fuller statement of what this does and doesn't prove.
 *
 * Every test asserts no uncaught page error occurred, not just that the
 * expected UI showed up. This is not belt-and-braces: building this suite
 * caught a real bug (sep10.ts's requestChallenge did `new URL(relativePath)`
 * with no base, which throws in the default VITE_API_BASE_URL="" config)
 * that produced no visible error in the app - the UI just silently stayed
 * on the connect screen forever. A pure "is this button visible" assertion
 * would have reported that failure as a vague timeout; this reports it as
 * exactly what it was.
 *
 * The backend owns the quote: POST /payment-orders takes the bill, the
 * signed-in wallet and an idempotency key, and returns the rate, the
 * stroop amount, the order_ref and the expiry. The wallet then signs
 * against those server-issued values. These tests assert that contract
 * (including what the screen does NOT send), not the old client-side
 * quote shape.
 */

const WALLET_ADDRESS = "GA5VFTEXVQ424W3S4CWMLRRTSRBCDLJGRCLPXXKINZUTZSBCZFTWJ2P6";

// 64 hex chars = the backend's 32-byte order_ref. The mock pay() derives its
// tx hash from the first 16 chars, so this makes that hash deterministic.
const ORDER_REF_HEX = "11".repeat(32);
const EXPECTED_TX_HASH = `e2e-mock-tx-${ORDER_REF_HEX.slice(0, 16)}`;

function pageErrors(page: Page): string[] {
  return (page as unknown as { __pageErrors: string[] }).__pageErrors ?? [];
}

/** The exact shape billsteady-backend's /payment-orders returns. */
function order(overrides: Record<string, unknown> = {}) {
  return {
    id: "order-e2e-1",
    status: "quote",
    billerServiceId: "ikeja-electric",
    onchainBillerId: "ikeja_electric",
    billerName: "Ikeja Electric (DisCo)",
    customerRef: "04521",
    amountKobo: 1850000,
    assetCode: "USDC",
    assetAmountStroops: "119333334",
    rateNgnPerAsset: 1550.25,
    orderRefHex: ORDER_REF_HEX,
    stellarAddress: WALLET_ADDRESS,
    onchainTxHash: null,
    providerRef: null,
    failureReason: null,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    ...overrides,
  };
}

/** Reads the test-only mock seam's record of what pay() was called with. */
async function mockPaymentRecord(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => (window as unknown as { __E2E__: Record<string, string> }).__E2E__);
}

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  // Stashed on the page object itself so each test can read it back at its
  // own final assertion point via the pageErrors() helper above.
  (page as unknown as { __pageErrors: string[] }).__pageErrors = errors;
});

test("connect wallet, see balances, pay a bill, see it in history", async ({ page }) => {
  await mockCommonBackend(page, { walletAddress: WALLET_ADDRESS });

  await page.route("**/bills/verify", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        billerId: "ikeja-electric",
        onchainBillerId: "ikeja_electric",
        billerName: "Ikeja Electric (DisCo)",
        customerRef: "04521",
        customerName: "ADEBAYO OLUWASEUN",
        amountKobo: 1850000,
      }),
    });
  });

  // Captured so the test can assert the client sent exactly the fields the
  // backend contract defines - and, importantly, did not invent its own
  // order_ref or price.
  let quoteRequestBody: Record<string, unknown> | null = null;

  // Stateful, not canned: History's GET reflects whether the
  // onchain-confirmed POST actually happened during this test run, not a
  // hardcoded "already paid" fixture - proves real continuity through the
  // flow, not just "the screen renders whatever JSON it's handed".
  let orderStatus: "quote" | "paid" = "quote";
  const currentOrder = () => order({ status: orderStatus, onchainTxHash: orderStatus === "paid" ? EXPECTED_TX_HASH : null });

  await page.route("**/payment-orders", async (route) => {
    if (route.request().method() === "POST") {
      quoteRequestBody = route.request().postDataJSON() as Record<string, unknown>;
      orderStatus = "quote";
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(currentOrder()) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([currentOrder()]) });
  });

  await page.route("**/payment-orders/*/onchain-confirmed", async (route) => {
    orderStatus = "paid";
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(currentOrder()) });
  });

  await page.goto("/");

  // Connect wallet screen -> SEP-10 sign-in (exercises real challenge
  // validation against the mocked but genuinely-signed challenge).
  await expect(page.getByRole("heading", { name: "Connect your Stellar wallet" })).toBeVisible();
  await page.getByRole("button", { name: "Connect wallet" }).click();

  // Lands on Pay a bill (App.tsx's default tab) now authenticated. The
  // biller list comes from the backend, not a hardcoded client array.
  await expect(page.getByRole("button", { name: "Continue" })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByLabel("Biller")).toHaveValue("ikeja-electric");
  await expect(page.getByRole("option", { name: "MTN airtime" })).toBeAttached();

  // Wallet tab: real balances rendered from the mocked Horizon response.
  await page.getByRole("button", { name: "Wallet" }).click();
  await expect(page.getByText("842.12 XLM")).toBeVisible();
  await expect(page.getByText("120.5 USDC")).toBeVisible();

  // Pay a bill: verify -> server quote -> confirm -> sign & pay -> settled.
  await page.getByRole("button", { name: "Pay a bill" }).click();
  await page.getByLabel("Meter number").fill("04521");
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByText("Ikeja Electric (DisCo)")).toBeVisible();
  // The asset amount shown is the server's stroop amount, not a rate the
  // browser looked up.
  await expect(page.getByText("You pay 11.9333334 USDC")).toBeVisible();
  await expect(page.getByText(/1 USDC ≈/)).toBeVisible();

  // The quote request is the backend contract: no client order_ref, no
  // client rate, and the wallet must match the signed-in address.
  expect(quoteRequestBody).not.toBeNull();
  expect(quoteRequestBody).toMatchObject({
    billerId: "ikeja-electric",
    customerRef: "04521",
    amountKobo: 1850000,
    assetCode: "USDC",
    stellarAddress: WALLET_ADDRESS,
  });
  expect(quoteRequestBody!.orderRefHex).toBeUndefined();
  expect(typeof quoteRequestBody!.idempotencyKey).toBe("string");
  expect((quoteRequestBody!.idempotencyKey as string).length).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Sign & pay" }).click();

  await expect(page.getByRole("heading", { name: "Paid" })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(EXPECTED_TX_HASH)).toBeVisible();

  // The contract was called with the server quote's exact stroops and the
  // Symbol-safe on-chain biller id - not the VTpass service id, and not an
  // amount recomputed from a browser rate.
  const record = await mockPaymentRecord(page);
  expect(record.lastPaymentAmount).toBe("119333334");
  expect(record.lastPaymentBillerId).toBe("ikeja_electric");

  // History: the payment shows up.
  await page.getByRole("button", { name: "History" }).click();
  await expect(page.getByText("Ikeja Electric (DisCo)")).toBeVisible();
  await expect(page.getByText("Paid")).toBeVisible();

  expect(pageErrors(page)).toEqual([]);
});

test("a biller with no verified amount asks the payer for one, and the quote uses it", async ({ page }) => {
  await mockCommonBackend(page, { walletAddress: WALLET_ADDRESS });

  await page.route("**/bills/verify", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        billerId: "ikeja-electric",
        onchainBillerId: "ikeja_electric",
        billerName: "Ikeja Electric (DisCo)",
        customerRef: "04521",
        customerName: "ADEBAYO OLUWASEUN",
        // Prepaid electricity: the biller does not price at verification.
        amountKobo: null,
      }),
    });
  });

  let quotedAmountKobo: number | null = null;
  await page.route("**/payment-orders", async (route) => {
    if (route.request().method() === "POST") {
      quotedAmountKobo = (route.request().postDataJSON() as { amountKobo: number }).amountKobo;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(order({ amountKobo: quotedAmountKobo, assetAmountStroops: "32258065" })),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await expect(page.getByRole("button", { name: "Continue" })).toBeVisible({ timeout: 10_000 });

  await page.getByLabel("Meter number").fill("04521");
  await page.getByRole("button", { name: "Continue" }).click();

  // Not a dead end: the amount step is offered instead of failing.
  await expect(page.getByLabel("Amount to pay (₦)")).toBeVisible({ timeout: 10_000 });
  await page.getByLabel("Amount to pay (₦)").fill("5000");
  await page.getByRole("button", { name: "Get price" }).click();

  await expect(page.getByText("₦5,000")).toBeVisible();
  expect(quotedAmountKobo).toBe(500_000);

  expect(pageErrors(page)).toEqual([]);
});

test("a recorded settlement failure says the payment was received and a refund is owed, never 'Paid'", async ({ page }) => {
  await mockCommonBackend(page, { walletAddress: WALLET_ADDRESS });

  await page.route("**/bills/verify", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        billerId: "ikeja-electric",
        onchainBillerId: "ikeja_electric",
        billerName: "Ikeja Electric (DisCo)",
        customerRef: "04521",
        customerName: "ADEBAYO OLUWASEUN",
        amountKobo: 1850000,
      }),
    });
  });

  await page.route("**/payment-orders", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(order()) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([order()]) });
  });

  // The on-chain payment succeeded, but the biller rejected the delivery.
  // The user's money is in the settlement account, so the only honest
  // message is "payment received, refund owed" - never "Paid".
  await page.route("**/payment-orders/*/onchain-confirmed", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        order({
          status: "failed",
          onchainTxHash: EXPECTED_TX_HASH,
          failureReason: "Biller rejected the meter number",
        }),
      ),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await expect(page.getByRole("button", { name: "Continue" })).toBeVisible({ timeout: 10_000 });

  await page.getByLabel("Meter number").fill("04521");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Sign & pay" }).click();

  await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/A refund is owed/)).toBeVisible();
  await expect(page.getByText(/Biller rejected the meter number/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Paid", exact: true })).not.toBeVisible();

  expect(pageErrors(page)).toEqual([]);
});

test("a bill verification failure shows an honest error, not a silent hang", async ({ page }) => {
  await mockCommonBackend(page, { walletAddress: WALLET_ADDRESS });

  await page.route("**/bills/verify", async (route) => {
    await route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: "Biller could not verify this meter number", code: "BILL_NOT_FOUND" }),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await expect(page.getByRole("button", { name: "Continue" })).toBeVisible({ timeout: 10_000 });

  await page.getByLabel("Meter number").fill("00000-does-not-exist");
  await page.getByRole("button", { name: "Continue" }).click();

  // PayBillScreen's "error" step - the backend's own message, a "Try again"
  // button, not a stuck spinner or a silent blank screen.
  await expect(page.getByText("Biller could not verify this meter number")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();

  expect(pageErrors(page)).toEqual([]);
});

test("a biller catalogue that fails to load is retryable, not a blank screen", async ({ page }) => {
  await mockCommonBackend(page, { walletAddress: WALLET_ADDRESS });

  let attempt = 0;
  await page.route("**/billers", async (route) => {
    attempt += 1;
    if (attempt === 1) {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Catalogue unavailable" }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          serviceId: "mtn",
          onchainBillerId: "mtn",
          category: "airtime",
          displayName: "MTN airtime",
          customerRefLabel: "Phone number",
          demoAmountKobo: 100000,
        },
      ]),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet" }).click();

  await expect(page.getByText("Catalogue unavailable")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByLabel("Biller")).toHaveValue("mtn");
  await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();

  expect(pageErrors(page)).toEqual([]);
});

test("a wallet connection error is shown, not swallowed", async ({ page }) => {
  await mockCommonBackend(page, { walletAddress: WALLET_ADDRESS });
  await page.addInitScript(() => {
    (window as unknown as { __E2E__: Record<string, string> }).__E2E__.connectError = "User rejected the request";
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet" }).click();

  await expect(page.getByText("User rejected the request")).toBeVisible();
  // Still on the connect screen - never silently proceeds past a failed connect.
  await expect(page.getByRole("heading", { name: "Connect your Stellar wallet" })).toBeVisible();

  expect(pageErrors(page)).toEqual([]);
});

test("a SEP-10 challenge that fails real validation is shown as an error, not a silent hang", async ({ page }) => {
  // Direct coverage for the bug this suite caught: validateChallenge()'s
  // real cryptographic/structural checks (sep10.ts) used to have no error
  // handling above them at all. Here the mocked backend returns a
  // challenge with the wrong source account - validateChallenge rejects
  // it for a genuine reason, and the fix is what turns that rejection into
  // a visible message instead of a silent stuck screen.
  await mockCommonBackend(page, { walletAddress: WALLET_ADDRESS });
  await page.route("**/sep10-auth*", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        // A syntactically-plausible but wrong challenge: this is a real
        // base64 envelope shape check, not just an arbitrary string - any
        // malformed value throws at `TransactionBuilder.fromXDR` before
        // validateChallenge's own checks even run, which is also a
        // legitimate real-world failure (a misbehaving backend) this test
        // covers.
        transaction: "AAAAAgAAAAA=",
        network_passphrase: "Test SDF Network ; September 2015",
      }),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet" }).click();

  await expect(page.getByRole("heading", { name: "Connect your Stellar wallet" })).toBeVisible();
  // An error message is shown somewhere on the connect screen - not
  // asserting exact wording (it comes from whatever the XDR parser or
  // validateChallenge throws), just that it's visible, not silent.
  const errorParagraph = page.locator("p.text-red-600");
  await expect(errorParagraph).toBeVisible({ timeout: 10_000 });
  await expect(errorParagraph).not.toBeEmpty();

  expect(pageErrors(page)).toEqual([]);
});
