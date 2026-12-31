import { afterEach, describe, expect, it, vi } from "vitest";
import { askLink, type AskPayment, createAsk, loadEarlierAsks, loadMyAsk, mainPayment, parseAsk, readRoute, retireMyAsk, saveMyAsk } from "./ask";

const DETAILS = {
  billerId: "ikeja-electric",
  meter: "45012345678",
  meterType: "prepaid" as const,
  phone: "0803 123 4567",
  amountKobo: 500000,
  name: "Màmá Bísí 🌞",
};

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("ask for light links", () => {
  it("survives the trip through a link, accents and emoji included, without the secret", async () => {
    const mine = await createAsk(DETAILS);
    const link = askLink(mine.ask, "https://x.test");
    expect(link).toMatch(/^https:\/\/x\.test\/#pay=[A-Za-z0-9_-]+$/);
    expect(readRoute(new URL(link).hash)).toEqual({ page: "pay", ask: mine.ask });
    expect(JSON.stringify(readRoute(new URL(link).hash))).not.toContain(mine.secret);
    expect(mine.ask.key).not.toBe(mine.secret);
  });

  it("matches the hash the backend computes", async () => {
    vi.spyOn(crypto, "getRandomValues").mockImplementation((a) => {
      (a as Uint8Array).fill(0x5e);
      return a;
    });
    const { secret, ask } = await createAsk(DETAILS);
    expect(secret).toBe("5e".repeat(32));
    // printf '5e%.0s' {1..32} | shasum -a 256
    expect(ask.key).toBe("8414cd6b08e92be7f34132d9f8fabaa0cf0f072bab807b434e7ff02efc918a1e");
  });

  it("refuses anything a stranger could have tampered with", async () => {
    const { ask } = await createAsk(DETAILS);
    const bad: Record<string, unknown>[] = [
      { amountKobo: -1 }, { amountKobo: 1.5 }, { amountKobo: "500" }, { amountKobo: 1e300 },
      { meter: "" }, { meter: "4501 <b>" }, { meterType: "free" }, { billerId: "../x" },
      { phone: "javascript:alert(1)" }, { name: "x".repeat(31) }, { name: "Mama\u202Egnp" }, { name: 5 },
      { key: "ab" }, { key: undefined },
    ];
    for (const change of bad) expect(parseAsk({ ...ask, ...change }), JSON.stringify(change)).toBeNull();
    expect(parseAsk({ ...ask, extra: "dropped" })).toEqual(ask);
    for (const hash of ["#pay=", "#pay=%%%", "#pay=e30", "#pay=bnVsbA"]) expect(readRoute(hash)).toEqual({ page: "damaged" });
    for (const hash of ["", "#", "#other"]) expect(readRoute(hash)).toEqual({ page: "home" });
  });

  it("remembers a request on this phone, and ignores a corrupted one", async () => {
    const mine = await createAsk(DETAILS);
    expect(saveMyAsk(mine)).toBe(true);
    expect(loadMyAsk()).toEqual(mine);
    localStorage.setItem("billsteady.ask.v1", '{"secret":"x"}');
    expect(loadMyAsk()).toBeNull();
    vi.stubGlobal("localStorage", { setItem: () => {
      throw new Error("full");
    } });
    expect(saveMyAsk(mine)).toBe(false);
  });

  it("keeps the last five replaced requests, and never drops one it could not store", async () => {
    let earlier = loadEarlierAsks();
    expect(earlier).toEqual([]);
    const all = await Promise.all(Array.from({ length: 6 }, () => createAsk(DETAILS)));
    for (const a of all) {
      saveMyAsk(a);
      earlier = retireMyAsk(a, earlier);
    }
    expect(loadMyAsk()).toBeNull();
    expect(loadEarlierAsks()).toEqual([...all].reverse().slice(0, 5));
    localStorage.setItem("billsteady.ask.earlier.v1", '[{"secret":"x"},null,5]');
    expect(loadEarlierAsks()).toEqual([]);

    const removeItem = vi.fn();
    vi.stubGlobal("localStorage", { removeItem, setItem: () => {
      throw new Error("full");
    } });
    expect(retireMyAsk(all[0], [])).toEqual([all[0]]);
    expect(removeItem).not.toHaveBeenCalled();
  });

  it("shows the payment that bought light, whatever else happened", () => {
    const p = (status: AskPayment["status"]) => ({ status }) as AskPayment;
    expect(mainPayment([])).toBeNull();
    expect(mainPayment([p("failed"), p("paid")])?.status).toBe("paid");
    expect(mainPayment([p("failed"), p("paying")])?.status).toBe("paying");
    expect(mainPayment([p("refunded"), p("failed")])?.status).toBe("refunded");
  });
});
