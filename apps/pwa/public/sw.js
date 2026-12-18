/**
 * Service worker.
 *
 * Strategy, and why:
 * - Navigations: network-first, fall back to the cached shell. A deploy is
 *   picked up immediately when online, and the app still opens offline.
 *
 *   The fallback is a trap worth naming: returning to a backgrounded tab on a
 *   sleeping mobile radio can fail the network fetch and serve a shell from a
 *   *previous* deploy, leaving the user on old JavaScript. The app therefore
 *   compares its own bundle hash against the server's on every resume and
 *   reloads once if they differ (src/lib/update.ts).
 * - Hashed build assets (/assets/*): cache-first. They are immutable.
 * - /api/*: never cached here. The app's own query cache owns offline data,
 *   and caching responses here would risk serving one user's data to the next
 *   person to open the app.
 */

// Bumped whenever the shell changes: a new worker purges the old caches, so a
// returning user cannot be left on a shell that predates a screen's existence
// (/play and /scores arrived with v3; the /play/<slug> hub with v4; Space
// Invaders with v5; Tetris with v6; Connect 4 and match records with v7;
// its difficulty picker with v8; Pac-Man with v9; game audio with v10;
// Connect 4's sound kit with v11; the two top menus, log out on every screen
// and the collage maker with v12; the colour picker's fit-to-frame layout and an
// error surface inside the collage document with v13; the colour dialog's closed
// state, which it had stopped rendering, with v14; the sample panel as the full
// allocated estate, so zoom can fill the dialog, with v15; safe-area insets
// reserved around the collage frame and the game shell, which an installed app
// needs, with v16; the colour swatches and the wheel on one line, with v17;
// the collage frame fitted to the visual viewport, with v18; the admin users
// screen and usage accounting, with v19; the users refresh button and a header
// that keeps "Log out" on one line with three menus, with v20; the "Starting the
// server" notice for a cold start, with v21; the Share portal screen with its
// own QR encoder, with v22; the merge-size badge on large merge drags, with
// v23; the Snake game, with v24).
const VERSION = "v27";
const SHELL_CACHE = `portal-shell-${VERSION}`;
const ASSET_CACHE = `portal-assets-${VERSION}`;

// `/collage.html` and `/chess.html` are second documents (the Collage maker and
// the chess trainer), so they are cached by name: a navigation to either must
// never be answered with the portal shell, which would render the portal inside
// the frame.
const SECOND_DOCUMENTS = new Set(["/collage.html", "/chess.html"]);
const SHELL = [
  "/",
  "/index.html",
  "/collage.html",
  "/chess.html",
  "/manifest.webmanifest",
  "/icons/icon.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE && key !== ASSET_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Same-origin only.
  if (url.origin !== self.location.origin) return;

  // API traffic: hands off.
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    // Only the portal shell may be cached under `/index.html`. A navigation inside
    // a second document's iframe (`/collage.html`, `/chess.html`) is also a
    // navigation request, and caching that response under the shell's name would
    // replace the portal with the embedded app for every offline launch afterwards.
    const isShellNavigation = !SECOND_DOCUMENTS.has(url.pathname);
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isShellNavigation) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put("/index.html", copy));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(SHELL_CACHE);
          // Serve the same document offline when it is one we hold (the collage
          // maker); otherwise the portal shell, which is what client-side routes
          // resolve against.
          return (
            (await cache.match(url.pathname, { ignoreVary: true })) ??
            (await cache.match("/index.html", { ignoreVary: true })) ??
            Response.error()
          );
        }),
    );
    return;
  }

  if (
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/icons/") ||
    // Chess's puzzle JSON and Stockfish worker are static, unversioned assets.
    // Cache them after the first use so a later offline launch of the trainer
    // has its data and engine; they are deliberately not in the install-time
    // SHELL list (7 MB would slow every portal install that never opens chess).
    url.pathname.startsWith("/data/") ||
    url.pathname.startsWith("/engine/")
  ) {
    event.respondWith(
      caches.match(request, { ignoreVary: true }).then(
        (cached) =>
          cached ??
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
});
