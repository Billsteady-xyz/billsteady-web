import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "./errorText";
import { errorFields, fetchJson, withTimeout } from "./http";

describe("fetchJson", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("times out when the body stalls after the headers arrived", async () => {
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => ({
      status: 200,
      ok: true,
      text: () =>
        new Promise((_resolve, reject) =>
          init.signal!.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError"))),
        ),
    }));
    await expect(fetchJson("/x", {}, 10)).rejects.toThrow(/aborted/);
  });

  it("survives a non-JSON error page", async () => {
    vi.stubGlobal("fetch", async () => ({ status: 502, ok: false, text: async () => "<html>" }));
    const res = await fetchJson("/x");
    expect(res).toEqual({ status: 502, ok: false, body: null });
    expect(errorFields(res.body)).toEqual({});
  });
});

describe("withTimeout", () => {
  it("gives up on work that never finishes, with a readable reason", async () => {
    const err = await withTimeout(new Promise(() => {}), 10).catch((e: unknown) => e);
    expect(errorText(err, "fallback")).toMatch(/taking too long/);
  });

  it("passes results and errors through", async () => {
    await expect(withTimeout(Promise.resolve(1), 1000)).resolves.toBe(1);
    await expect(withTimeout(Promise.reject(new Error("no")), 1000)).rejects.toThrow("no");
  });
});
