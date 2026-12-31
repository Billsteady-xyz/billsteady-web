import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AskScreen } from "./AskScreen";

let payments: Record<string, unknown>[] = [];
let calls: { url: string; body: Record<string, unknown> | null }[] = [];
let online = true;
/** When set, only this request has been paid. */
let paidSecret: string | null = null;

beforeEach(() => {
  payments = [];
  calls = [];
  online = true;
  paidSecret = null;
  localStorage.clear();
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : null });
    if (!online) return Promise.reject(new TypeError("Failed to fetch"));
    const secret = calls[calls.length - 1].body?.secret;
    const body = url.endsWith("/billers")
      ? [{ serviceId: "ikeja-electric", displayName: "Ikeja Electric" }]
      : { payments: paidSecret === null || paidSecret === secret ? payments : [] };
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function ask() {
  render(<AskScreen onLeave={() => {}} />);
  fireEvent.change(await screen.findByLabelText("Meter number"), { target: { value: "4501-2345 678" } });
  fireEvent.change(screen.getByLabelText(/How much/), { target: { value: "5,000" } });
  fireEvent.change(screen.getByLabelText("Your phone number"), { target: { value: "0803-123-4567" } });
  fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: "Mama Bisi" } });
  fireEvent.click(screen.getByRole("button", { name: "Make my link" }));
  await screen.findByRole("heading", { name: "Send your link" });
}

const statusCalls = () => calls.filter((c) => c.url.endsWith("/requests/status"));
const paid = { status: "paid", amountKobo: 500000, token: "12345678901234567890", units: "9 kWh", createdAt: "" };

it("asks calmly while waiting, shows the token when it comes, then stops asking", async () => {
  await ask();
  expect(statusCalls()).toHaveLength(1);
  expect(statusCalls()[0].body).toMatchObject({ billerId: "ikeja-electric", customerRef: "45012345678" });

  vi.useFakeTimers();
  cleanup();
  calls = [];
  render(<AskScreen onLeave={() => {}} />); // the page was closed and opened again
  await act(() => vi.advanceTimersByTimeAsync(30_500));
  expect(statusCalls().length).toBeGreaterThanOrEqual(3);
  expect(statusCalls().length).toBeLessThanOrEqual(5);

  payments = [paid];
  await act(() => vi.advanceTimersByTimeAsync(10_500));
  expect(screen.getByText("1234 5678 9012 3456 7890")).toBeInTheDocument();
  const asked = statusCalls().length;
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(statusCalls()).toHaveLength(asked);
});

it("never puts the secret in the link it sends", async () => {
  await ask();
  const { secret } = JSON.parse(localStorage.getItem("billsteady.ask.v1")!) as { secret: string };
  const text = new URL(screen.getByRole<HTMLAnchorElement>("link", { name: "Send on WhatsApp" }).href).searchParams.get("text")!;
  expect(text).toContain("₦5,000");
  expect(atob(text.split("#pay=")[1].replace(/-/g, "+").replace(/_/g, "/"))).not.toContain(secret);
});

it("says so when the payment did not buy light, and lets them send again", async () => {
  payments = [{ ...paid, status: "failed", token: null }];
  await ask();
  expect(await screen.findByText(/the light was not bought/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Send on WhatsApp" })).toBeInTheDocument();
});

it("keeps the request when the connection drops, and offers a retry if the list won't load", async () => {
  await ask();
  online = false;
  cleanup();
  const first = render(<AskScreen onLeave={() => {}} />);
  expect(await screen.findByText(/We'll keep checking/)).toBeInTheDocument();
  first.unmount();
  localStorage.clear();
  render(<AskScreen onLeave={() => {}} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("No connection");
  online = true;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByLabelText("Meter number")).toBeInTheDocument();
});

it("still shows the token when the old link is paid after they changed the request", async () => {
  await ask();
  paidSecret = (JSON.parse(localStorage.getItem("billsteady.ask.v1")!) as { secret: string }).secret;
  fireEvent.click(screen.getByRole("button", { name: /Change something/ }));
  cleanup(); // the page was closed and opened again
  await ask();
  expect(screen.queryByText("Your earlier request was paid")).toBeNull();

  payments = [paid];
  cleanup();
  render(<AskScreen onLeave={() => {}} />);
  expect(await screen.findByText("Your earlier request was paid")).toBeInTheDocument();
  expect(screen.getByText("1234 5678 9012 3456 7890")).toBeInTheDocument();
  // The new request is untouched.
  expect(screen.getByRole("heading", { name: "Send your link" })).toBeInTheDocument();
});

it("keeps the token on the page after 'Ask again'", async () => {
  await ask();
  cleanup();
  payments = [paid];
  render(<AskScreen onLeave={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Ask again" }));
  expect(await screen.findByLabelText("Meter number")).toBeInTheDocument();
  expect(await screen.findByText("1234 5678 9012 3456 7890")).toBeInTheDocument();
});
