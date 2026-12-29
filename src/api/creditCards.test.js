import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../firebase", () => ({
  firebaseAuth: { currentUser: { getIdToken: async () => "token" } },
}));

const reply = (body = {}, status = 200) => new Response(JSON.stringify(body), { status });
const refused = () => Promise.reject(new TypeError("Failed to fetch"));

describe("reaching a backend that may be asleep", () => {
  let api;
  let pings;
  let calls;
  let onPing;
  let onCall;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    vi.stubEnv("VITE_API_URL", "https://api.test");
    pings = 0;
    calls = 0;
    onPing = () => reply();
    onCall = () => reply({ ok: true });
    vi.stubGlobal("fetch", vi.fn(async (url, options) => {
      if (url === "https://api.test/") return onPing((pings += 1), options);
      return onCall((calls += 1), options);
    }));
    api = await import("./creditCards");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const settle = async (promise) => {
    const result = promise.then((value) => ({ value }), (error) => ({ error }));
    await vi.runAllTimersAsync();
    return result;
  };
  const save = () => api.assignOwner("s", "t", { ownerId: "me" });

  it("shares one wake-up, then goes straight through", async () => {
    await settle(Promise.all([api.wakeBackend(), save(), save()]));
    await settle(save());
    expect([pings, calls]).toEqual([1, 3]);
  });

  it("waits out refused wake-ups before saving once", async () => {
    onPing = (n) => (n < 3 ? refused() : reply());
    expect((await settle(save())).value).toEqual({ ok: true });
    expect([pings, calls]).toEqual([3, 1]);
  });

  it("gives up after four tries with a clear message and sends nothing", async () => {
    onPing = refused;
    expect((await settle(save())).error.message).toMatch(/waking up.*Nothing was saved/);
    expect([pings, calls]).toEqual([4, 0]);
    // A later attempt starts afresh.
    onPing = () => reply();
    expect((await settle(save())).value).toEqual({ ok: true });
  });

  it("stops waiting on a wake-up that never answers", async () => {
    onPing = (n, { signal }) =>
      new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    expect((await settle(save())).error.message).toMatch(/waking up/);
    expect(pings).toBe(1);
  });

  it("retries a dropped save once", async () => {
    onCall = (n) => (n === 1 ? refused() : reply({ ok: true }));
    expect((await settle(save())).value).toEqual({ ok: true });
    expect(calls).toBe(2);
    calls = 0;
    onCall = refused;
    expect((await settle(save())).error.message).toMatch(/dropped/);
    expect(calls).toBe(2);
  });

  it("does not claim nothing was saved once a save has been sent", async () => {
    onPing = (n) => (n === 1 ? reply() : refused());
    onCall = refused;
    expect((await settle(save())).error.message).toMatch(/may or may not/);
    expect(calls).toBe(1);
  });

  it("never sends a sync twice", async () => {
    onCall = refused;
    expect((await settle(api.syncStatements({ month: "2026-12" }))).error.message).toMatch(/dropped/);
    expect(calls).toBe(1);
  });

  it("does not retry an answer from the backend, even an error", async () => {
    onCall = () => reply({ detail: "Unknown owner" }, 400);
    expect((await settle(save())).error.message).toBe("Unknown owner");
    expect(calls).toBe(1);
  });

  it("reports a slow wake-up only while it lasts", async () => {
    onPing = (n) => (n < 2 ? refused() : reply());
    const saving = save();
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.isWaking()).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.isWaking()).toBe(true);
    await settle(saving);
    expect(api.isWaking()).toBe(false);
  });
});
