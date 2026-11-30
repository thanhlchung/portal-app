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
 */
export default function CollageScreen() {
  return (
    <main className="collage-screen">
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
