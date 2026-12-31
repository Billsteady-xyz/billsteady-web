import { beforeEach, describe, expect, it } from "vitest";
import { listPending, type PendingPayment, removePending, savePending } from "./pending";

const base: PendingPayment = {
  orderId: "o1", txHash: "aa", address: "GA", billerName: "DStv", amountKobo: 100, validUntil: 1,
};

describe("pending payments", () => {
  beforeEach(() => localStorage.clear());

  it("survives a reload and is scoped to the paying wallet", () => {
    savePending(base);
    savePending({ ...base, orderId: "o2", txHash: "bb", address: "GB" });
    expect(listPending("GA")).toEqual([base]);
    expect(listPending("GB").map((p) => p.txHash)).toEqual(["bb"]);
  });

  it("does not duplicate the same transaction", () => {
    savePending(base);
    savePending(base);
    expect(listPending("GA")).toHaveLength(1);
  });

  it("removes only the resolved payment", () => {
    savePending(base);
    savePending({ ...base, txHash: "bb" });
    removePending("aa");
    expect(listPending("GA").map((p) => p.txHash)).toEqual(["bb"]);
  });

  it.each(["not json", "{}", '[{"orderId":1}]', "null"])("ignores corrupt storage: %s", (raw) => {
    localStorage.setItem("billsteady.pending.v1", raw);
    expect(listPending("GA")).toEqual([]);
  });
});
