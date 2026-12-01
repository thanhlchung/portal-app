import { useEffect, useRef } from "react";

/**
 * Collage maker at `/utilities/collage`.
 *
 * It is an `<iframe>` around a second document (`/collage.html`, a separate Vite
 * entry), not a React screen, and that is a deliberate trade:
 *
 * - The app's CSS is transcribed from the Android layout and owns `html`,
 *   `body`, `header`, `footer`, `dialog` and bare `button` selectors. Sharing a
 *   document with the portal means rewriting all of it, and the transcription is
 *   the part of this port that was actually verified against the source.
 * - It needs `touch-action: none` on the *document* so the browser cannot claim
 *   a two-finger pinch for page zoom. That global must not leak into the portal.
 * - Its dialogs are native `<dialog>` modals in the top layer. In one document
 *   they would sit under the portal's sticky header and be hit-tested against
 *   it — the exact bug described in §5.5 of WEB-PORT-FEASIBILITY.md.
 *
 * The cost is one extra document fetch on first visit, and `allow` has to be
 * spelled out for the features the app uses across the frame boundary.
 *
 * ## The frame is fitted to what the user can actually see
 *
 * The collage maker fills its frame with a canvas and a footer, and that footer
 * (Undo / Zoom / Export) must never fall below the visible edge — it is the only
 * way to finish an edit. Two different things can put it there, and the inner
 * document cannot see either of them:
 *
 * 1. **A system bar the frame runs underneath.** CSS reserves `env(safe-area-
 *    inset-*)` for that, but the value is 0 inside a frame, so the portal does
 *    it (`padding` on `.collage-screen`) — that is the installed-app fix.
 * 2. **A layout viewport taller than the screen.** Android Chrome hides its own
 *    toolbar when the page scrolls, which grows the layout viewport to the full
 *    screen; a page sized to `100dvh` is then taller than what is on screen, and
 *    the bottom of the frame is off it. `env()` reports nothing here, and in the
 *    browser — as opposed to the installed app — it is not a system bar at all.
 *
 * So the height is also clamped in script against `visualViewport`, which is the
 * one value that means "what the user can see" in both cases, and the screen is
 * kept from scrolling so the browser has no reason to hide its toolbar.
 */
export default function CollageScreen() {
  const screenRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const screen = screenRef.current;
    if (!screen) return;

    const previousOverflow = document.documentElement.style.overflow;
    // Nothing on this screen scrolls, so the browser never hides its toolbar to
    // make room for content and never grows the viewport past the screen.
    document.documentElement.style.overflow = "hidden";

    const fit = () => {
      const viewport = window.visualViewport;
      // `offsetTop` is where the visual viewport starts inside the layout
      // viewport; adding the two gives the visible bottom edge in page pixels.
      const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
      const top = screen.getBoundingClientRect().top;
      // `max(0, …)` keeps a degenerate measurement (a mid-rotation frame with a
      // zero-height viewport) from producing a negative height.
      const available = Math.max(0, visibleBottom - top);
      if (available > 0) screen.style.maxHeight = `${Math.round(available)}px`;
    };

    window.scrollTo(0, 0);
    fit();

    const viewport = window.visualViewport;
    window.addEventListener("resize", fit);
    window.addEventListener("scroll", fit, { passive: true });
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);

    return () => {
      document.documentElement.style.overflow = previousOverflow;
      window.removeEventListener("resize", fit);
      window.removeEventListener("scroll", fit);
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      screen.style.removeProperty("max-height");
    };
  }, []);

  return (
    <main className="collage-screen" ref={screenRef}>
      <iframe
        className="collage-frame"
        src="/collage.html"
        title="Collage maker"
        // Web Share lets the finished collage go straight to Photos or a chat
        // app on a phone; it is policy-gated even for a same-origin frame.
        allow="web-share; clipboard-write"
      />
    </main>
  );
}
