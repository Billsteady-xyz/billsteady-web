import { beforeEach, describe, expect, it, vi } from "vitest";

const notify = vi.fn();
const chain = vi.fn();
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  notifyOnchainPayment: notify,
}));
vi.mock("./payment", () => ({ checkOnChain: chain }));

const { ApiError } = await import("./api");
const { confirmPayment } = await import("./confirm");
const { listPending, savePending } = await import("./pending");

const payment = { orderId: "o", txHash: "aa", address: "GA", billerName: "DStv", amountKobo: 1, validUntil: 1 };
const lagging = () => new ApiError(400, "not found yet", "onchain_verification_failed");

describe("confirmPayment", () => {
  beforeEach(() => {
    localStorage.clear();
    savePending(payment);
    notify.mockReset();
    chain.mockReset().mockResolvedValue("unknown");
  });

  it("retries while the backend's node catches up, then forgets the pending payment", async () => {
    notify.mockRejectedValueOnce(lagging()).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    notify.mockResolvedValueOnce({ status: "paid" });
    expect(await confirmPayment("t", payment, [0, 0])).toMatchObject({ kind: "order" });
    expect(listPending("GA")).toEqual([]);
  });

  it("keeps the payment when the outcome stays unknown", async () => {
    notify.mockRejectedValue(lagging());
    expect(await confirmPayment("t", payment, [0])).toMatchObject({ kind: "unknown" });
    expect(notify).toHaveBeenCalledTimes(2);
    expect(listPending("GA")).toEqual([payment]);
  });

  it("does not treat an order still at 'quote' as confirmed", async () => {
    notify.mockResolvedValue({ status: "quote" });
    expect(await confirmPayment("t", payment, [])).toMatchObject({ kind: "unknown" });
    expect(listPending("GA")).toHaveLength(1);
  });

  it("says it is safe to pay again only when the chain is certain", async () => {
    notify.mockRejectedValue(lagging());
    chain.mockResolvedValue("not_paid");
    expect(await confirmPayment("t", payment, [])).toEqual({ kind: "not_paid" });
    expect(listPending("GA")).toEqual([]);
  });

  it("stops at once on an expired session and keeps the payment for the next sign-in", async () => {
    notify.mockRejectedValue(new ApiError(401, "expired", "unauthorized"));
    expect(await confirmPayment("t", payment, [0, 0])).toMatchObject({ kind: "unknown" });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(chain).not.toHaveBeenCalled();
    expect(listPending("GA")).toHaveLength(1);
  });
});
