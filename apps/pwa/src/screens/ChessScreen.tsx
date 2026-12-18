import { useEffect, useRef } from "react";

/**
 * Chess at `/utilities/chess`.
 *
 * It is an `<iframe>` around a second Vite entry (`/chess.html`), following the
 * collage maker's pattern. The chess trainer owns `html`/`body`, a full-height
 * board layout, its own hash-router and a large offline data/engine payload;
 * keeping it in its own document prevents those globals from leaking into the
 * portal and lets the portal's worker cache it as a second shell.
 *
 * The outer portal shell supplies sign-in and the top menus. The chess document
 * has no account UI; it calls the portal's `/api/chess/profile` through the same
 * first-party cookie.
 *
 * Like the collage frame, the height is clamped to the visual viewport so an
 * installed app's bottom safe area cannot hide the board controls. The portal
 * reserves the safe-area band on this side of the frame boundary; `env()` is 0
 * inside a frame.
 */
export default function ChessScreen() {
  const screenRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const screen = screenRef.current;
    if (!screen) return;

    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";

    const fit = () => {
      const viewport = window.visualViewport;
      const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
      const top = screen.getBoundingClientRect().top;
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
    <main className="chess-screen" ref={screenRef}>
      <iframe
        className="chess-frame"
        src="/chess.html"
        title="Chess tactics trainer"
        allow="clipboard-write"
      />
    </main>
  );
}
