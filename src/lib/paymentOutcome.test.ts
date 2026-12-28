import { Account, Asset, Keypair, Networks, NotFoundError, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

// What the SDK's signAndSend does after the wallet signs, per test.
let afterSigning: () => Promise<unknown>;
let rpcStatus: Record<string, unknown>;
let horizonAnswer: () => Promise<{ successful: boolean }>;
let networkNow = Math.floor(Date.now() / 1000);
let timeoutUsed = 0;

vi.mock("@stellar/stellar-sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@stellar/stellar-sdk")>()),
  contract: {
    Client: {
      from: async () => ({
        pay: async (_args: unknown, o: { timeoutInSeconds: number }) => ({
          ...((timeoutUsed = o.timeoutInSeconds), {}),
          signAndSend: async (o: { signTransaction: (xdr: string) => Promise<unknown> }) => {
            await o.signTransaction("unsigned");
            return afterSigning();
          },
        }),
      }),
    },
  },
}));
vi.mock("./stellar", () => ({
  ROUTER_CONTRACT_ID: "C",
  stellarConfig: { networkPassphrase: "Test SDF Network ; September 2015", rpcUrl: "https://rpc.invalid" },
  rpc: { getTransaction: async () => rpcStatus, getLatestLedger: async () => ({ closeTime: String(networkNow) }) },
  horizon: { transactions: () => ({ transaction: () => ({ call: () => horizonAnswer() }) }) },
}));

const { checkOnChain, PAYMENT_VALID_SECONDS, payBill, PaymentRejectedError, PaymentUncertainError } = await import("./payment");

const kp = Keypair.random();
const tx = new TransactionBuilder(new Account(kp.publicKey(), "1"), { fee: "100", networkPassphrase: Networks.TESTNET })
  .addOperation(Operation.payment({ destination: kp.publicKey(), asset: Asset.native(), amount: "1" }))
  .setTimeout(60)
  .build();
tx.sign(kp);
const signedTxXdr = tx.toXDR();
const HASH = Array.from(tx.hash(), (b) => b.toString(16).padStart(2, "0")).join("");

const request = {
  payerAddress: kp.publicKey(),
  tokenContractId: "C",
  amount: 1n,
  onchainBillerId: "dstv",
  orderRef: new Uint8Array(32),
  signTransaction: async () => ({ signedTxXdr }),
};

describe("payment outcome", () => {
  beforeEach(() => {
    afterSigning = async () => ({ getTransactionResponse: { status: "SUCCESS" } });
  });

  it("reports the hash before anything is broadcast", async () => {
    const events: string[] = [];
    afterSigning = async () => {
      events.push("sent");
      return { getTransactionResponse: { status: "SUCCESS" } };
    };
    const result = await payBill({ ...request, onSigned: (s) => events.push(s.hash) });
    expect(events).toEqual([HASH, "sent"]);
    expect(result.hash).toBe(HASH);
  });

  it.each([
    ["the connection drops while sending", "Failed to fetch"],
    ["the network has not included it in time", "Waited 180 seconds for transaction to complete, but it did not."],
    ["the node already has it", 'Sending failed!\n{"status": "DUPLICATE"}'],
  ])("is uncertain, not failed, when %s", async (_name, message) => {
    afterSigning = async () => {
      throw new Error(message);
    };
    const err = await payBill(request).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PaymentUncertainError);
    expect((err as InstanceType<typeof PaymentUncertainError>).hash).toBe(HASH);
  });

  it.each(["ERROR", "TRY_AGAIN_LATER"])("is a definite rejection when the node answers %s", async (status) => {
    afterSigning = async () => {
      throw new Error(`Sending the transaction to the network failed!\n{\n  "status": "${status}"\n}`);
    };
    await expect(payBill(request)).rejects.toBeInstanceOf(PaymentRejectedError);
  });

  it("is a definite rejection when the transaction failed on-chain", async () => {
    afterSigning = async () => ({ getTransactionResponse: { status: "FAILED" } });
    await expect(payBill(request)).rejects.toBeInstanceOf(PaymentRejectedError);
  });

  it("passes the wallet's own refusal through", async () => {
    const refusal = { code: -4, message: "The user rejected this request." };
    await expect(payBill({ ...request, signTransaction: () => Promise.reject(refusal) })).rejects.toBe(refusal);
  });
});

describe("a phone with the wrong clock", () => {
  it.each([
    ["an hour slow", 3600],
    ["an hour fast", -3600],
  ])("%s still gets the normal validity window in network time", async (_name, behind) => {
    networkNow = Math.floor(Date.now() / 1000) + behind;
    await payBill(request);
    expect(Math.abs(timeoutUsed - (PAYMENT_VALID_SECONDS + behind))).toBeLessThanOrEqual(2);
    networkNow = Math.floor(Date.now() / 1000);
  });

  it("records the expiry from the signed transaction itself", async () => {
    const signed: unknown[] = [];
    await payBill({ ...request, onSigned: (s) => signed.push(s) });
    expect(signed).toEqual([{ hash: HASH, validUntil: Number(tx.timeBounds!.maxTime) }]);
  });
});

describe("checkOnChain", () => {
  const validUntil = 1_800_000_000;
  const notFound = (latest: number, oldest: number) => ({
    status: "NOT_FOUND",
    latestLedgerCloseTime: validUntil + latest,
    oldestLedgerCloseTime: validUntil + oldest,
  });

  beforeEach(() => {
    horizonAnswer = () => Promise.reject(new Error("must not be asked"));
  });

  it("trusts a final status", async () => {
    rpcStatus = { status: "SUCCESS" };
    expect(await checkOnChain(HASH, validUntil)).toBe("success");
    rpcStatus = { status: "FAILED" };
    expect(await checkOnChain(HASH, validUntil)).toBe("not_paid");
  });

  it("stays unknown while the payment could still land", async () => {
    rpcStatus = notFound(0, -9e5);
    expect(await checkOnChain(HASH, validUntil)).toBe("unknown");
    rpcStatus = notFound(9e5, -9e5);
    expect(await checkOnChain(HASH, null)).toBe("unknown");
  });

  it("is not_paid once it expired within retained history", async () => {
    rpcStatus = notFound(120, -9e5);
    expect(await checkOnChain(HASH, validUntil)).toBe("not_paid");
  });

  it("asks Horizon when the RPC node no longer holds that history", async () => {
    rpcStatus = notFound(9e5, 3600);
    horizonAnswer = () => Promise.reject(new NotFoundError("Not Found", {} as never));
    expect(await checkOnChain(HASH, validUntil)).toBe("not_paid");
    horizonAnswer = async () => ({ successful: true });
    expect(await checkOnChain(HASH, validUntil)).toBe("success");
    horizonAnswer = () => Promise.reject(new Error("Failed to fetch"));
    await expect(checkOnChain(HASH, validUntil)).rejects.toThrow();
  });
});
