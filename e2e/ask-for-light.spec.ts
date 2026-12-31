import { expect, test, type Page } from "@playwright/test";
import { mockCommonBackend } from "./fixtures/mockBackend";

/** Two phones: Mum's, with no wallet, and her daughter's. The mock backend
 * hashes the secret like the real one, so the key in the link must match. */
const WALLET = "GA5VFTEXVQ424W3S4CWMLRRTSRBCDLJGRCLPXXKINZUTZSBCZFTWJ2P6";
const TOKEN = "12345678901234567890";
const ORDER_REF = "11".repeat(32);

interface Server {
  quote: Record<string, unknown> | null;
  status: string;
  alreadyPaid?: boolean;
}

async function mockBackend(page: Page, server: Server) {
  await page.route("**/requests/billers", (r) =>
    r.fulfill({ json: [{ serviceId: "ikeja-electric", displayName: "Ikeja Electric (DisCo)" }] }));
  await page.route("**/requests/status", async (r) => {
    const { secret } = r.request().postDataJSON() as { secret: string };
    const { createHash } = await import("node:crypto");
    const mine = server.quote?.watchKey === createHash("sha256").update(secret).digest("hex") && server.status !== "quote";
    await r.fulfill({
      json: {
        payments: mine
          ? [{ status: server.status, amountKobo: 500000, token: server.status === "paid" ? TOKEN : null, units: null, createdAt: "" }]
          : [],
      },
    });
  });
  await page.route("**/bills/verify", (r) =>
    r.fulfill({
      json: {
        billerId: "ikeja-electric", onchainBillerId: "ikeja_electric", billerName: "Ikeja Electric (DisCo)",
        customerRef: (r.request().postDataJSON() as { customerRef: string }).customerRef,
        customerName: "BISI ADEYEMI", amountKobo: null,
      },
    }));
  const order = () => ({
    id: "order-1", status: server.status, billerServiceId: "ikeja-electric", onchainBillerId: "ikeja_electric",
    billerName: "Ikeja Electric (DisCo)", customerRef: server.quote?.customerRef, amountKobo: server.quote?.amountKobo,
    assetCode: "USDC", assetAmountStroops: "32000000", rateNgnPerAsset: 1550, orderRefHex: ORDER_REF,
    stellarAddress: WALLET, onchainTxHash: null, providerRef: null, failureReason: null,
    token: server.status === "paid" ? TOKEN : null,
    createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 300_000).toISOString(),
  });
  await page.route("**/payment-orders", async (r) => {
    if (r.request().method() !== "POST") return r.fulfill({ json: [] });
    if (server.alreadyPaid)
      return r.fulfill({ status: 409, json: { error: "Someone has already paid this request. Nothing was taken from you.", code: "request_already_paid" } });
    server.quote = r.request().postDataJSON() as Record<string, unknown>;
    await r.fulfill({ json: order() });
  });
  await page.route("**/onchain-confirmed", async (r) => {
    server.status = "paid";
    await r.fulfill({ json: order() });
  });
}

async function makeLink(mum: Page): Promise<string> {
  await mum.goto("/");
  await mum.getByRole("button", { name: "Ask someone to pay" }).click();
  await mum.getByLabel("Meter number").fill("4501 2345 678");
  await mum.getByLabel(/How much/).fill("5,000");
  await mum.getByLabel("Your phone number").fill("0803 123 4567");
  await mum.getByLabel(/Your name/).fill("Mama Bisi");
  await mum.getByRole("button", { name: "Make my link" }).click();
  const href = await mum.getByRole("link", { name: "Send on WhatsApp" }).getAttribute("href");
  const text = new URL(href!).searchParams.get("text")!;
  return text.slice(text.indexOf("http"));
}

test("Mum asks, her daughter pays, and the token appears on Mum's phone", async ({ browser }) => {
  const server: Server = { quote: null, status: "quote" };
  const mum = await (await browser.newContext()).newPage();
  const daughter = await (await browser.newContext()).newPage();
  const errors: string[] = [];
  for (const p of [mum, daughter]) p.on("pageerror", (e) => errors.push(e.message));
  await mockBackend(mum, server);
  await mockCommonBackend(daughter, { walletAddress: WALLET });
  await mockBackend(daughter, server);

  const link = await makeLink(mum);
  const secret = await mum.evaluate(() => (JSON.parse(localStorage.getItem("billsteady.ask.v1")!) as { secret: string }).secret);
  expect(Buffer.from(new URL(link).hash.slice(5), "base64url").toString()).not.toContain(secret);

  await daughter.goto(link);
  await expect(daughter.getByText("Mama Bisi asks you to pay ₦5,000 for light")).toBeVisible();
  await daughter.getByRole("button", { name: "Connect wallet" }).click();
  await expect(daughter.getByLabel("Meter number")).toHaveValue("45012345678");
  await daughter.getByRole("button", { name: "Continue" }).click();
  await expect(daughter.getByText("BISI ADEYEMI · 45012345678")).toBeVisible();
  await expect(daughter.getByLabel("Amount to pay (₦)")).toHaveValue("5000");
  await daughter.getByRole("button", { name: "Get price" }).click();
  await daughter.getByRole("button", { name: "Sign & pay" }).click();
  await expect(daughter.getByText("Mama Bisi can see this on their phone now.")).toBeVisible();
  await expect(daughter.getByText("asks you to pay")).toHaveCount(0);

  // Mum closed the page meanwhile. The same phone still finds it.
  // She comes back to the front page, not to the page she left.
  await mum.goto("about:blank");
  await mum.goto("/");
  await mum.getByRole("button", { name: "See my request" }).click();
  await expect(mum.getByRole("heading", { name: "Light has been paid for" })).toBeVisible();
  await expect(mum.getByText("1234 5678 9012 3456 7890")).toBeVisible();

  // Someone else who was sent the link sees the request, never the token.
  const other = await (await browser.newContext()).newPage();
  await mockCommonBackend(other, { walletAddress: WALLET });
  await mockBackend(other, server);
  await other.goto(link);
  await expect(other.getByText("Mama Bisi asks you to pay")).toBeVisible();
  await expect(other.getByText("1234 5678")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("paying a different meter is not reported to the person who asked", async ({ page, browser }) => {
  const server: Server = { quote: null, status: "quote" };
  const mum = await (await browser.newContext()).newPage();
  await mockBackend(mum, server);
  await mockCommonBackend(page, { walletAddress: WALLET });
  await mockBackend(page, server);
  await page.goto(await makeLink(mum));
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.getByLabel("Meter number").fill("99999999999");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Get price" }).click();
  await expect(page.getByRole("button", { name: "Sign & pay" })).toBeVisible();
  expect(server.quote?.customerRef).toBe("99999999999");
  expect(server.quote).not.toHaveProperty("watchKey");
});

test("a second relative is told it is already paid", async ({ page, browser }) => {
  const server: Server = { quote: null, status: "quote", alreadyPaid: true };
  const mum = await (await browser.newContext()).newPage();
  await mockBackend(mum, server);
  await mockCommonBackend(page, { walletAddress: WALLET });
  await mockBackend(page, server);
  await page.goto(await makeLink(mum));
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Get price" }).click();
  await expect(page.getByText("Someone has already paid this request.")).toBeVisible();
});

test("a damaged link and a bad meter number say what to do", async ({ page }) => {
  await mockBackend(page, { quote: null, status: "quote" });
  await page.goto("/#pay=broken");
  await expect(page.getByText("This link is damaged. Ask them to send it again.")).toBeVisible();
  await page.goto("/#ask");
  await page.getByLabel("Meter number").fill("12");
  await page.getByLabel(/How much/).fill("5000");
  await page.getByLabel("Your phone number").fill("12345");
  await page.getByLabel(/Your name/).fill("Mama");
  await page.getByRole("button", { name: "Make my link" }).click();
  await expect(page.getByRole("alert")).toContainText("Check the meter number");
  await page.getByLabel("Meter number").fill("45012345678");
  await page.getByRole("button", { name: "Make my link" }).click();
  await expect(page.getByRole("alert")).toContainText("Nigerian mobile number");
});
