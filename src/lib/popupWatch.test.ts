import { afterEach, describe, expect, it, vi } from "vitest";
import { withPopupWatch } from "./popupWatch";

const original = window.open;
const never = () => {
  window.open("https://wallet.example");
  return new Promise<string>(() => {});
};

describe("withPopupWatch", () => {
  afterEach(() => {
    window.open = original;
  });

  it("rejects when the browser blocks the popup", async () => {
    window.open = vi.fn(() => null);
    await expect(withPopupWatch(never)).rejects.toThrow(/popup was blocked/);
  });

  it("rejects when the user closes the popup without answering", async () => {
    window.open = vi.fn(() => ({ closed: true }) as Window);
    await expect(withPopupWatch(never, 5, 5)).rejects.toThrow(/closed the wallet/);
  });

  it("keeps an answer that arrives as the wallet closes its own window", async () => {
    window.open = vi.fn(() => ({ closed: true }) as Window);
    const answer = withPopupWatch(
      () => {
        window.open("https://wallet.example");
        return new Promise<string>((r) => setTimeout(() => r("signed"), 30));
      },
      5,
      200,
    );
    await expect(answer).resolves.toBe("signed");
  });

  it("leaves window.open as it found it", async () => {
    const open = vi.fn(() => null);
    window.open = open;
    await withPopupWatch(async () => "extension wallet, no popup");
    expect(window.open).toBe(open);
  });
});
