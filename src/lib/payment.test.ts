import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Capture what payBill hands the SDK's generated contract client, without
// touching the network. The real SDK (17.x) encodes a plain Uint8Array for a
// BytesN<32> argument and checks its length, so no Buffer is ever needed.
const payCalls: Array<Record<string, unknown>> = [];
vi.mock("@stellar/stellar-sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@stellar/stellar-sdk")>()),
  contract: {
    Client: {
      from: vi.fn(async () => ({
        pay: vi.fn(async (args: Record<string, unknown>) => {
          payCalls.push(args);
          return { signAndSend: async () => ({ sendTransactionResponse: { hash: "ab".repeat(32) } }) };
        }),
      })),
    },
  },
}));

const { payBill } = await import("./payment");

const ORDER_REF = Uint8Array.from({ length: 32 }, (_, i) => i);
const baseOpts = {
  payerAddress: "GB5WS3ACM42XN3AU4UIIL5UZAMUW7JSPUXFCVT7NZDYNLNMBG5X3DL3Y",
  tokenContractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  amount: 304525246n,
  onchainBillerId: "ikeja_electric",
  orderRef: ORDER_REF,
  signTransaction: async (xdr: string) => ({ signedTxXdr: xdr }),
};

describe("payBill", () => {
  let savedBuffer: unknown;

  beforeEach(() => {
    payCalls.length = 0;
    // Browsers have no global Buffer. Vitest runs in Node, where it exists,
    // which is exactly how "Buffer is not defined" reached production: every
    // payment on a real phone failed at "Sign & pay".
    savedBuffer = (globalThis as { Buffer?: unknown }).Buffer;
    delete (globalThis as { Buffer?: unknown }).Buffer;
  });

  afterEach(() => {
    (globalThis as { Buffer?: unknown }).Buffer = savedBuffer;
  });

  it("builds the pay() call without a global Buffer (as in a browser)", async () => {
    const result = await payBill(baseOpts);

    expect(result.hash).toBe("ab".repeat(32));
    expect(payCalls).toHaveLength(1);
    const args = payCalls[0];
    expect(args.order_ref).toBeInstanceOf(Uint8Array);
    expect(Array.from(args.order_ref as Uint8Array)).toEqual(Array.from(ORDER_REF));
  });

  it("passes the server's quote through unchanged (amount, biller, payer, token)", async () => {
    await payBill(baseOpts);

    expect(payCalls[0]).toMatchObject({
      payer: baseOpts.payerAddress,
      token: baseOpts.tokenContractId,
      amount: 304525246n,
      biller_id: "ikeja_electric",
    });
  });

  it("does not mutate the caller's order_ref bytes", async () => {
    const ref = Uint8Array.from(ORDER_REF);
    await payBill({ ...baseOpts, orderRef: ref });
    expect(Array.from(ref)).toEqual(Array.from(ORDER_REF));
  });
});
