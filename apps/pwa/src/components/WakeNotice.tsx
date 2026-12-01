import { useEffect, useState, useSyncExternalStore } from "react";
import { apiWake } from "../lib/api-wake";

/**
 * "Waking the server… 14 s", shown while an API request has been in flight long
 * enough to be a cold start rather than a slow answer.
 *
 * Why a fixed banner and not a layout element: this appears in the middle of the
 * first screen a user touches, and anything that pushes the content down makes the
 * page feel broken in a second way — the collage maker's export bug was exactly
 * that, a status message reflowing the buttons. It floats under the header, is
 * `pointer-events: none`, and disappears on its own when the request settles.
 *
 * The copy is deliberately specific about *why*: a bare spinner at 26 seconds reads
 * as a hang, while "the free server sleeps when idle" reads as a system doing what
 * it said it would.
 */
export function WakeNotice() {
  const { waking, since } = useSyncExternalStore(
    apiWake.subscribe,
    apiWake.getSnapshot,
    apiWake.getSnapshot,
  );
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!waking) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [waking]);

  if (!waking || since === null) return null;

  const seconds = Math.max(0, Math.round((now - since) / 1000));

  return (
    <div className="wake-notice" role="status" aria-live="polite">
      <span className="wake-spinner" aria-hidden="true" />
      <span className="wake-text">
        <strong>Starting the server{seconds > 0 ? ` — ${seconds}s` : ""}</strong>
        <span className="wake-detail">
          It sleeps when idle, so the first request can take up to a minute.
        </span>
      </span>
    </div>
  );
}
