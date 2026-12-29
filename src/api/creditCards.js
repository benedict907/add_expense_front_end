import { firebaseAuth } from "../firebase";

/**
 * Thin client for the credit-card endpoints on the FastAPI backend.
 *
 * Auth is the signed-in user's Firebase ID token, verified server-side. No
 * shared secret, Gmail token or PDF password ever reaches the browser.
 */

const BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

async function authHeaders() {
  const user = firebaseAuth?.currentUser;
  if (!user) throw new Error("You are not signed in.");
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

// ---------- waking the backend ----------
//
// The host puts an idle backend to sleep. The next request wakes it, which can
// take a minute, and the host may refuse requests meanwhile. Those refusals
// carry no CORS headers, so the browser reports only "Failed to fetch".
//
// A plain GET wakes it before anything is sent that must not run twice.

const AWAKE_FOR = 10 * 60 * 1000; // shorter than the host's idle limit
const PING_TIMEOUT = 75 * 1000;
// Few and spaced out: hammering a sleeping host gets the wake-up refused.
const PING_RETRY_DELAYS = [5000, 15000, 30000];
const SHOW_WAKING_AFTER = 2000;

const ASLEEP =
  "The server is not responding. It may still be waking up — wait a few minutes, then try again. Nothing was saved.";
const DROPPED =
  "The connection to the server dropped, so this may or may not have finished. Check before trying again.";

let awakeUntil = 0;
let waking = null;
let slow = false;
const listeners = new Set();

const setSlow = (value) => {
  slow = value;
  listeners.forEach((notify) => notify());
};

/** For useSyncExternalStore: whether a wake-up is taking noticeably long. */
export const subscribeWaking = (notify) => {
  listeners.add(notify);
  return () => listeners.delete(notify);
};
export const isWaking = () => slow;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function ping() {
  for (let attempt = 0; ; attempt += 1) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), PING_TIMEOUT);
    try {
      // Any readable answer means the app itself is up.
      await fetch(`${BASE}/`, { signal: abort.signal });
      return;
    } catch {
      if (abort.signal.aborted || attempt >= PING_RETRY_DELAYS.length) throw new Error(ASLEEP);
    } finally {
      clearTimeout(timer);
    }
    await sleep(PING_RETRY_DELAYS[attempt]);
  }
}

/** Resolve once the backend answers. Callers at the same time share one wake-up. */
export function wakeBackend() {
  if (!BASE || Date.now() < awakeUntil) return Promise.resolve();
  if (!waking) {
    const timer = setTimeout(() => setSlow(true), SHOW_WAKING_AFTER);
    waking = ping()
      .then(() => {
        awakeUntil = Date.now() + AWAKE_FOR;
      })
      .finally(() => {
        clearTimeout(timer);
        waking = null;
        setSlow(false);
      });
  }
  return waking;
}

/**
 * `repeatable` marks requests that are safe to send twice. Only those are
 * retried when the connection drops after sending.
 */
async function request(path, { method = "GET", body, repeatable = method !== "POST" } = {}) {
  if (!BASE) {
    throw new Error(
      "VITE_API_URL is not set — the dashboard cannot reach the sync backend."
    );
  }

  const send = async () => {
    await wakeBackend();
    const headers = await authHeaders();
    try {
      return await fetch(`${BASE}/credit-cards${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      awakeUntil = 0;
      return null;
    }
  };

  const response = (await send()) || (repeatable ? await send().catch(() => null) : null);
  if (!response) throw new Error(DROPPED);
  awakeUntil = Date.now() + AWAKE_FOR;

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { detail: text };
  }

  if (!response.ok) {
    throw new Error(data?.detail || `Request failed (${response.status})`);
  }
  return data;
}

export const getConfig = () => request("/config");

export const syncStatements = ({ month, cardIds, force = false } = {}) =>
  request("/sync", { method: "POST", body: { month, cardIds, force } });

export const previewCard = (cardId, month) =>
  request(`/preview?cardId=${encodeURIComponent(cardId)}${month ? `&month=${month}` : ""}`);

export const assignOwner = (statementId, transactionId, { ownerId, applyRule = true, ruleScope = "card" }) =>
  request(
    `/transactions/${encodeURIComponent(statementId)}/${encodeURIComponent(transactionId)}/owner`,
    { method: "PATCH", body: { ownerId, applyRule, ruleScope } }
  );

/** Assign one person across a whole month, optionally limited to some cards. */
export const assignOwnerBulk = ({
  ownerId,
  month,
  cardIds,
  onlyUnassigned = true,
  spendOnly = true,
  applyRule = true,
}) =>
  request("/transactions/bulk-owner", {
    method: "PATCH",
    body: { ownerId, month, cardIds, onlyUnassigned, spendOnly, applyRule },
  });

/** Set (or clear) an EMI plan's owner on every month, past and future. */
export const assignEmiPlanOwner = ({ cardId, tenure, startMonth, ownerId, transactions }) =>
  request("/emi-plans/owner", {
    method: "PATCH",
    body: { cardId, tenure, startMonth, ownerId, transactions },
  });

export const createOwner = (name, color) =>
  // The id comes from the name, so a repeat rewrites the same person.
  request("/owners", { method: "POST", body: { name, color }, repeatable: true });
