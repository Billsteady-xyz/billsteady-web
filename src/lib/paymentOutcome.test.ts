import { Account, Asset, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

// What the SDK's signAndSend does after the wallet signs, per test.
let afterSigning: () => Promise<unknown>;
let rpcStatus: Record<string, unknown>;

vi.mock("@stellar/stellar-sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@stellar/stellar-sdk")>()),
  contract: {
    Client: {
      from: async () => ({
        pay: async () => ({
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
  rpc: { getTransaction: async () => rpcStatus },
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
    const result = await payBill({ ...request, onSigned: (h) => events.push(h) });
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

describe("checkOnChain", () => {
  const signedAt = 1_800_000_000_000;
  const at = (s: number) => signedAt / 1000 + s;

  it("trusts a final status", async () => {
    rpcStatus = { status: "SUCCESS" };
    expect(await checkOnChain(HASH, signedAt)).toBe("success");
    rpcStatus = { status: "FAILED" };
    expect(await checkOnChain(HASH, signedAt)).toBe("not_paid");
  });

  it("stays unknown while the payment could still land", async () => {
    rpcStatus = { status: "NOT_FOUND", latestLedgerCloseTime: at(PAYMENT_VALID_SECONDS), oldestLedgerCloseTime: at(-9e5) };
    expect(await checkOnChain(HASH, signedAt)).toBe("unknown");
  });

  it("is not_paid once the window has closed within retained history", async () => {
    rpcStatus = { status: "NOT_FOUND", latestLedgerCloseTime: at(3600), oldestLedgerCloseTime: at(-9e5) };
    expect(await checkOnChain(HASH, signedAt)).toBe("not_paid");
  });

  it("stays unknown when the node no longer holds that history", async () => {
    rpcStatus = { status: "NOT_FOUND", latestLedgerCloseTime: at(9e5), oldestLedgerCloseTime: at(3600) };
    expect(await checkOnChain(HASH, signedAt)).toBe("unknown");
  });
});
