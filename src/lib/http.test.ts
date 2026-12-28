import { afterEach, describe, expect, it, vi } from "vitest";
import { errorFields, fetchJson } from "./http";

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
