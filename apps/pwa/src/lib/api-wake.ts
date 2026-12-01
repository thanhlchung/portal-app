/**
 * "The server is waking up" — detection, not guessing.
 *
 * The API is a Render **free** instance, which spins down after 15 minutes without
 * traffic and takes anywhere from 25 to 60 seconds to answer its first request
 * again. Nothing in the response says so: the request simply sits there. From the
 * user's side that is indistinguishable from a hang, and the screen that suffers
 * most is the first one — sign-in.
 *
 * There is no header, event or status code to read, so the only honest signal is
 * **how long a request has been in flight**. A warm API answers in well under a
 * second; anything still pending after `SLOW_REQUEST_MS` is, in practice, a cold
 * start. The copy says "waking up" rather than claiming to know a cold start,
 * because a very slow network looks identical from here.
 *
 * The tracker wraps `window.fetch` once, at startup, so it covers every caller —
 * the typed Hono client, Better Auth's own requests, the service worker's
 * fetches — rather than only the calls that happen to go through a helper.
 */

/** A request pending longer than this is treated as "the server is waking up". */
export const SLOW_REQUEST_MS = 1500;

export interface WakeSnapshot {
  /** At least one request has been pending past the threshold. */
  waking: boolean;
  /** When the oldest *still-pending* slow request started, for the elapsed counter. */
  since: number | null;
}

export interface WakeWatcher {
  /** Registers a request that has just been sent; returns the token `end` needs. */
  begin(): number;
  /** Retires a request. Safe to call twice, and safe with any token order. */
  end(token: number): void;
  subscribe(listener: () => void): () => void;
  getSnapshot(): WakeSnapshot;
  /** How many requests are in flight right now (for tests and diagnostics). */
  pending(): number;
}

export interface WakeWatcherOptions {
  thresholdMs?: number;
  now?: () => number;
  /** Injected for tests; defaults to `setTimeout`. */
  schedule?: (fn: () => void, ms: number) => unknown;
}

/**
 * Request-lifecycle tracking, factored out of `fetch` so it can be tested without
 * a browser: the transitions are the interesting part.
 *
 * A request becomes "slow" only if it is *still pending* once the threshold has
 * passed — checking at settle time would mark a request that finished in 200 ms
 * merely because a later one took a while.
 */
export function createWakeWatcher({
  thresholdMs = SLOW_REQUEST_MS,
  now = () => Date.now(),
  schedule = (fn, ms) => setTimeout(fn, ms),
}: WakeWatcherOptions = {}): WakeWatcher {
  const pending = new Map<number, number>();
  const slow = new Set<number>();
  let nextToken = 1;
  let armed = false;
  let snapshot: WakeSnapshot = { waking: false, since: null };
  const listeners = new Set<() => void>();

  const publish = (next: WakeSnapshot): void => {
    if (next.waking === snapshot.waking && next.since === snapshot.since) return;
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const recompute = (): void => {
    let oldest: number | null = null;
    for (const token of slow) {
      const startedAt = pending.get(token);
      if (startedAt === undefined) continue;
      if (oldest === null || startedAt < oldest) oldest = startedAt;
    }
    publish({ waking: oldest !== null, since: oldest });
  };

  const arm = (): void => {
    if (armed) return;
    armed = true;
    schedule(() => {
      armed = false;
      const cutoff = now() - thresholdMs;
      for (const [token, startedAt] of pending) {
        if (startedAt <= cutoff) slow.add(token);
      }
      recompute();
      // Keep watching while anything is still pending, so a request sent later
      // also gets its own chance to be judged slow.
      if (pending.size > 0) arm();
    }, thresholdMs + 10);
  };

  return {
    begin(): number {
      const token = nextToken++;
      pending.set(token, now());
      arm();
      return token;
    },
    end(token: number): void {
      pending.delete(token);
      slow.delete(token);
      recompute();
      if (pending.size === 0) armed = false;
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot(): WakeSnapshot {
      return snapshot;
    },
    pending(): number {
      return pending.size;
    },
  };
}

/**
 * The app's one watcher, plus the `fetch` wrapper that feeds it.
 *
 * Installed once, early (see `main.tsx`), and never removed: this is a singleton by
 * nature — two watchers would double-count nothing but would fight over `fetch`.
 */
export const apiWake = createWakeWatcher();

let installed = false;

export function installApiWakeTracking(): void {
  if (installed || typeof window === "undefined" || typeof window.fetch !== "function") return;
  installed = true;

  const original = window.fetch.bind(window);
  window.fetch = async (...args: Parameters<typeof fetch>): Promise<Response> => {
    const token = apiWake.begin();
    try {
      return await original(...args);
    } finally {
      // `finally`, not `then`: a failed or aborted request ends the wait too, and
      // a banner that outlives its request is worse than no banner.
      apiWake.end(token);
    }
  };
}
