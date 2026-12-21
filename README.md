# Portal

A phone-first **PWA** backed by a **Render** deployment: React + Vite client, Hono API,
Postgres on **Neon**, and passwordless sign-in with a six-digit code emailed to the user. The
utilities include notes, live location sharing, a chess tactics trainer and a collage maker.

The reasoning behind every choice — including what this architecture cannot do — is in
**[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

---

## Live deployment

| | |
| --- | --- |
| App (open on a phone) | <https://portal-pwa.onrender.com> |
| Chess trainer | <https://portal-pwa.onrender.com/utilities/chess> |
| Coach explanations | `/api/chess/explain` (live mode: DeepSeek `deepseek-flash`) |
| API | <https://portal-api-7i3v.onrender.com/api/health> |
| Plan | free — API sleeps after 15 min idle (~30 s to wake) |
| Database | **Neon**, branch `production` (free tier; not Render Postgres — see below) |

Sign-in codes are emailed via Resend from `login@tempgps.com`, on a domain verified in Resend
(SPF/DKIM/DMARC published at Amazon Route 53), so any valid address can sign in — not just the
Resend account owner. A copy deployed from scratch must verify its own sending domain and set
`MAIL_FROM`; the shared Resend test sender only delivers to the account owner. If the credentials
are ever absent, the app says so plainly and writes codes to the server log instead of pretending
to send. See `docs/ARCHITECTURE.md` §12 for everything verified on this deployment, including why
the `/api/*` rewrite destination must be copied from the API's real hostname.

The chess trainer is deployed at `/utilities/chess`. Its `0006_chess_profile.sql` migration is
applied in Neon; the static site serves the chess document, puzzle data, Stockfish engine and
service worker. The public/static/API/migration layer was verified on 18 Dec 2026; the
authenticated import and personal-puzzle flow still needs a sign-in with a real emailed code to be
verified against production.

FR-7 coach explanations are deployed (commit `01186f1`; the grounded-square-reference fallback fix is `a34f0fa`). The live API reports
`explanation: { mode: "llm", model: "deepseek-flash" }`; `/api/chess/explain` is present and
returns 401 without a session; and the production Neon database has the `chess_explanation`,
`chess_explanation_vote` and `chess_llm_usage` tables. The service worker is v46. A direct
DeepSeek call succeeded. The owner confirmed the authenticated live path in Chrome: the review
shows **AI coach · cached** with a grounded explanation. The explanation section now also has
First / Previous / Next / Last controls that step the same board, for readers who do not parse SAN;
the current worker carries them. Without a key the same route deliberately falls back to the deterministic
template.

---

## Run it locally

No database to install, no cloud account, no email provider. The API embeds Postgres 18
(PGlite) on disk, and prints sign-in codes to its own log.

```bash
pnpm install
pnpm db:migrate      # creates apps/api/.pglite from the committed SQL migrations
pnpm dev             # API on :8787, app on :5173
```

Open <http://localhost:5173>, enter any email address, then read the code from the API log:

```
  ┌─ dev OTP ────────────────────────────────
  │  to:   you@example.com
  │  code: 588847
  └──────────────────────────────────────────
```

To use a real Postgres instead, set `DATABASE_URL` in `apps/api/.env` (see `.env.example`).
To send real email, set `RESEND_API_KEY` and `MAIL_FROM` — over HTTPS, never SMTP
(Render blocks outbound SMTP, including 587 on free instances).

## Screens

The client routes on the path — no router dependency, one namespace for games so the URL can
grow. Every signed-in screen renders the same header, so its two top menus and the log-out
button are always on screen:

```
Games      → every game in the registry, plus the hub
Utilities  → Notes, Live share, Chess tactics, Collage maker, Share portal
Admin      → Users (only rendered for an admin)
Log out    → always visible, on every screen including a game
```

| Path | Screen | Menu |
| --- | --- | --- |
| `/` | Notes (the portal's original screen) | Utilities |
| `/utilities/portal` | **Share this portal** — the address to copy, plus a QR code | Utilities |
| `/utilities/chess` | **Chess tactics** — themed puzzles, rating, review and daily sessions | Utilities |
| `/utilities/collage` | **Collage maker** — photos into a grid, then export | Utilities |
| `/share` | **Live Share** hub — active shares, recently ended ones, display name | Utilities |
| `/share/new` | Start a share: duration, people, consent, then location permission | Utilities |
| `/share/<id>` | One share: list or map, pause/end/leave, invite links | Utilities |
| `/join/<token>` | Single-use invite link — works signed out (sign in, then join) | Utilities |
| `/admin/users` | **Management** — who has used the portal, how often, when last | Admin (owner only) |
| `/play` | Games hub — one card per game, with your best and the top score | Games |
| `/play/<slug>` | That game: `asteroids`, `space-invaders`, `tetris`, `connect4`, `pacman`, `snake` | Games |
| `/play/<slug>/scores` | That game's board — top 20 runs, or match records for a versus game | Games |
| `/scores` | Legacy alias → the default game's board (bookmarks, cached shells) | Games |

The split is a product rule rather than an arrangement of the code, so it is data
(`apps/pwa/src/components/TopNav.tsx`) and it is tested (`TopNav.test.tsx`): Utilities must list
exactly notes, live share, chess tactics, the collage maker and the share portal; Games must list
every registered game. A seventh game therefore cannot ship without appearing in the menu.

`AppShell` renders that header for every signed-in route, so a screen supplies only its
`<main>`. The game shell is full-bleed and `position: fixed`; it starts below the header rather
than behind it (`--topnav-h`, measured from the real bar), which is what keeps the menus reachable
mid-game.

**Live Share** is a time-boxed, consent-first location-sharing session: pick a duration, send a
single-use link, and everyone in the share sees everyone else until it stops or expires. It is
foreground-only by design — a browser cannot track in the background — so the UI is honest about
freshness ("last seen 4 minutes ago") instead of pretending. No history is stored, and paused or
ended shares have their coordinates cleared. Requirements and the API contract are in
[docs/LIVE-SHARE-REQUIREMENTS.md](docs/LIVE-SHARE-REQUIREMENTS.md); tests are in
`apps/api/src/shares.test.ts`.

Each game is its own lazy chunk (`React.lazy` via the registry), so opening one never downloads
another's engine: the initial shell is ~101 KB gzipped and the Asteroids chunk is ~8 KB on top.
A game's slug is its identity everywhere — the URL, the API path, and the `game` column that
scopes its board.

**Adding a game** is one registry entry, one definition, and an engine:

```
apps/pwa/src/games/registry.ts        the one list: slug, title, blurb, lazy component
apps/pwa/src/games/slugs.ts           the slugs alone (dependency-free, imported by the API tests)
apps/pwa/src/games/shared/            ArcadeShell, formatting, the test harness
apps/pwa/src/games/<slug>/            engine + definition.tsx + a three-line Game.tsx
```

Everything a game should not re-implement lives in `games/shared/ArcadeShell.tsx`: the canvas
and the engine's lifecycle, the HUD frame, the touch controls, the start/paused/game-over
overlays, the score-saving panel (rank, nickname, retry, session expiry), mute, toasts, and the
links to `/play` and the board. A game supplies a **definition** — its controls, a HUD renderer,
an intro renderer, an engine factory, and a mapping from its result to `{ score, level }` — and
`Game.tsx` is three lines. `games/asteroids/Game.tsx` is literally the whole of that game's
integration.

The engines themselves stay React-free and take the shell's callbacks as opaque events, so a
60 fps loop never re-renders the component tree.

Each game is a port of a standalone single-file HTML build into typed modules, one folder each.
An `engine.ts` owns the canvas and the frame loop, `constants.ts` the tuning, `sprites.ts` or
`audio.ts` the assets; a `definition.tsx` describes the game to the shell; and `Game.tsx` wires
the two together in three lines. Engines know nothing about React — they report score, phase and
game-over events through callbacks, and the shell draws the HUD, menus and game-over panel. That
split is what keeps 60 fps out of the component tree.

A finished run is saved with a nickname, and each board is server-side and per game. There are
two kinds of result, and they do not share a table or a route:

```
GET  /api/games                  → { games: [{ slug, kind, top, you }] }   the hub, one card per game

score games (asteroids, space-invaders, tetris, pacman, snake)
GET  /api/games/<slug>/scores    → { game, kind: "score", scores: [{ id, playerName, score, level, createdAt, isYou }], you: { score, level, createdAt, rank } | null }
POST /api/games/<slug>/scores    → { game, score: { …entry }, rank }        body: { score, level, playerName? }

versus games (connect4) — a match produces a winner, not a score
GET  /api/games/<slug>/matches   → { game, kind: "versus", records: [{ playerName, wins, losses, draws, played, rank, isYou }], you: … | null }
POST /api/games/<slug>/matches   → { game, record, rank }                    body: { outcome: "win" | "loss" | "draw", playerName? }

GET  /api/scores · POST /api/scores   alias for the default game (asteroids)

chess trainer (one JSONB progress document per account)
GET  /api/chess/profile              → { profile, updatedAt }      null when nothing is saved
PUT  /api/chess/profile              → { profile, updatedAt }      body: { profile }
DELETE /api/chess/profile            → 204                         removes only the caller's chess data
POST /api/chess/import               → { platform, username, games, fetchedAt }
                                      body: { platform, username, max? }  public rated standard games
POST /api/chess/explain              → { key, explanation, source, model, cached, votes }
                                      body: { puzzleId, kind, fen, solverColor, solution, wrongMove?, refutation?, bestEvalCp?, wrongEvalCp?, theme? }
POST /api/chess/explain/vote         → { helpful, unhelpful, vote }  body: { key, vote }
```

All require a session. An unknown slug is a `404`, not a new empty board — the server validates
against its own allowlist (`apps/api/src/games.ts`), and a test proves every game the client can
play has a board there. Boards are capped at 20 rows; ties are ordered by time, so an equal score
never demotes an earlier run. Scores are client-reported — validation bounds them (≤ 1 000 000
points, level ≤ 100, 24-character name) but a determined player can still claim any number; see
`docs/ARCHITECTURE.md` §6 for why that is accepted and what it would take to fix.

### Sound

Every game makes noise, but browsers only allow audio after a user gesture: the
first tap on **Launch** is what unlocks it. Two things make a silent device
distinguishable from a broken one — **muting and unmuting the ♪ button plays a
short confirmation beep**, and every sound retries `AudioContext.resume()`, so a
context the browser suspended (backgrounded tab, phone call, iOS interruption)
does not leave the game mute for the rest of the session.

If you hear nothing at all: on iOS the hardware **silent switch mutes Web Audio**
and there is no in-page workaround; on Android check the *media* volume, not the
notification volume; and in-app browsers (Instagram, X, Facebook) can block audio
outright. The confirmation beep is the fastest test of which case you are in.

## Management (owner only)

`/admin/users` lists **who has used the portal, how often, and when last** — three columns, each
sortable (click to flip direction). It is behind an `Admin` top menu that only renders for an
administrator, and behind a route that answers **`404`** to everyone else rather than `403`, so it
never confirms that a management surface exists to someone who cannot use it.

- **Who is an admin** is one list on the server: `ADMIN_EMAILS` (comma-separated, case-insensitive),
  defaulting to `thanh.l.chung@gmail.com`. The client has no copy of that rule — `/api/me` returns
  `isAdmin` and the menu hangs off it, so the item and the 404 cannot disagree.
- **"Times used" counts visits, not requests.** A visit is the first authenticated request after 30
  quiet minutes (`VISIT_WINDOW_MS` in `apps/api/src/usage.ts`), recorded in a `user_usage` row by the
  same middleware that gates every authenticated route — so a new route cannot forget to account for
  itself. Counting requests would be meaningless (a screen load is several), and counting `session`
  rows would under-report, because Better Auth deletes a session on sign-out.
- **Last used** is written by the same upsert, so the list is one join with no scheduler involved.
- The list is read-only: no delete, no impersonation, no editing. Nothing else has been asked for.

Tests: `apps/api/src/app.test.ts` covers the 404 for non-admins, the visit window (three requests =
one visit, a later visit = two), and `/api/me`'s flag; `apps/pwa/src/lib/user-sort.test.ts` covers
the ordering, including the tie-break that keeps the list stable.

## Collage maker

The Utilities **Collage maker** (`/utilities/collage`) is a web port of the separate Android app
in `~/collage-maker`. It is the real thing rather than a rewrite: the tiling, merge absorption,
undo history, framing, text geometry, rotation snap and export sizing all run the same TypeScript
that was ported from the app's Android-free Kotlin, and the app's own JUnit tests were ported
verbatim to guard it.

- **176 ported tests** live in `apps/pwa/src/collage/core/*.test.ts` and run with the rest of
  `pnpm test`. They are the acceptance criteria, not a sample: `GridEditorTest` alone contributes
  39, and the partition module reproduces Kotlin's exact `require` messages and `deserialize`
  decisions.
- **The gesture machine** is a pure reducer over pointer samples — no DOM, no canvas, no timers —
  so long-press-to-delete and the one-second rotation snap are testable without a device.
- **Exports** are WYSIWYG at 1080 / 1440 / 2160 / 2880 / 4096 px in JPEG or PNG, with Share where
  `navigator.canShare` offers it.
- **It stays a separate document** (`/collage.html`, a second Vite entry) embedded in an iframe.
  Its stylesheet is transcribed from the Android layout and owns `html`/`body`/`dialog`, and it
  needs `touch-action: none` on the document so a two-finger pinch is not claimed by the browser.
  See `apps/pwa/src/collage/app.ts` for the full reasoning, and `docs/ARCHITECTURE.md` §7c.

The verification harness travels with it: loading `/collage.html?autotest=1` (and `domtest`,
`clicktest`, `mergetest`, `dialogtest`, …) runs the in-page checks — canvas pixels, real
`PointerEvent` gestures, every dialog, a real export — and writes a JSON verdict into the DOM.
Those checks are a lazily-loaded chunk, so a normal visit never downloads them.

**Known gaps**, all stated rather than hidden:

| Gap | Detail |
| --- | --- |
| Photos are not persisted | A reload restarts with empty tiles. IndexedDB is the planned fix (§4.1 of the port's feasibility doc). |
| Fonts differ from Android | Six of the ten Android families have no web equivalent; each maps to the nearest CSS stack. A product decision, not a bug. |
| iOS Safari is unmeasured | Canvas area limit, two-finger twist delivery and Web Share inside an iframe all need a real iPhone. |
| HEIC may not decode | Chrome generally cannot; Safari can. |

The port's own report — what was verified and how, and what remains untested on a device — is
kept as [docs/COLLAGE-MAKER-PORT.md](docs/COLLAGE-MAKER-PORT.md).

## Chess trainer

The Utilities **Chess tactics** (`/utilities/chess`) is the chess tactics trainer migrated from
`~/chess` into the portal. It shares the portal's sign-in, typed API, Render static site and the
same Neon/Postgres database; it has no second account system, OTP service or API deployment.

- **Features:** themed puzzles, adaptive Glicko-2 rating, placement, hints, legal-move highlights,
  alternate-solution checking through Stockfish, 15 theme lessons, spaced review, theme mastery,
  daily sessions, a progress screen, and practice/board/data settings.
- **Personal puzzles (FR-6):** link a public Lichess or Chess.com username; the portal API fetches
  recent rated standard games one request at a time with 429 backoff. The browser queues them,
  analyses the player's moves with the same Stockfish worker while not training, flags >= 2-pawn
  blunders and missed wins, and turns each flagged moment into a personal puzzle with the engine's
  best line, an estimated rating and heuristic theme tags. A Personal training mode selects them.
  Personal puzzles require that stored engine line (or checkmate): a different, even equally
  winning, move is rejected and consumes an attempt. Ordinary, daily, theme and review puzzles
  keep the equally-winning alternate check.
- **Weakness profile and bias:** imported blunders and missed wins are grouped by opening,
  middlegame and endgame, and flagged for time pressure. Weak-theme selection now includes
  imported blunder themes, and the share of mixed practice reserved for weak themes is configurable
  (default 40%).
- **Coach explanations (FR-7):** the review's Details tab can request a 2–4 sentence explanation of
  the key idea or the player's rejected move. The portal API replays and validates the position,
  stored line, wrong move and engine refutation, sends only the legal move vocabulary to an
  OpenAI-compatible server-side LLM, and rejects any answer that names a move outside the validated
  lines. Without a key, a provider failure, or an exhausted budget it returns a deterministic
  template. Explanations are cached globally per position/question, helpful/not-quite votes are
  stored per user, and a monthly provider spend ceiling (default $5) is reserved before each call.
  The response carries its source; the UI labels AI versus template answers. The explanation
  section also has First / Previous / Next / Last step controls, with the current move shown, so
  the board can be followed without reading chess notation. A miss later in a line sends the
  exact FEN before that move plus the engine's best line there and refutation; attempts recorded
  before those fields existed derive the FEN from their played moves.
- **Accessibility.** The board is a single keyboard stop: arrow keys move a square cursor,
  Enter/Space selects or moves, and a live region announces the square, piece and state. Square
  and piece labels, the SAN move field and the existing move announcements remain. The board's
  piece drag handles are removed from the tab order (pointer drag still works), selected/hint
  states get white/black contrast rings, and the Forest notation and light-theme gold text were
  corrected. An automated test asserts every text token pair and board notation meets 4.5:1. The
  checked-king marker now uses the same large outer-ring geometry as a capturable-target marker
  (red instead of black), so it is not hidden behind the king.
- **Explore moves either side.** Selecting a piece of the colour not to move switches the side
  to move for that move (clearing en passant), so a White piece can be tried even when the reviewed
  position has Black to move; Explore promotions use the same adjustment.
- **Review evaluation rail.** While the setting is on, the 12px rail gutter is reserved for the
  whole session, so the board keeps the same width and position through solving, review and
  Explore; solving shows a subtle empty track. The Stockfish rail renders only in review
  (including Explore), never while solving, placement is active or in a lesson, with the player's
  colour at the bottom and a logistic scale. The score readout moved from the board footer into
  the review panel (`Stockfish · you +1.2 d10`), so footer wrapping cannot resize the board.
  Engines are shared, depth 10, debounced at 200 ms, stale-result-safe and cached by position. The
  rail eases: segment heights animate over 700 ms (cubic-bezier 0.22, 1, 0.36, 1), the loading
  state dims over 200 ms, and while a new position is searched the rail holds its previous height
  (the readout shows "…") so it glides straight to the new score rather than jumping to 50%. It
  resets to 50/50 only when the player's colour or puzzle changes; reduced motion still snaps. A
  Board-tab Settings switch ("Show evaluation in review") turns it off.
- **Play Stockfish.** A dedicated Play tab starts a full game from the standard position as White
  or Black against the shared Stockfish worker. Five strength presets (Beginner ~800 through
  Expert 2000+) map to a UCI Skill Level and fixed depth. By default the player's move lands and
  Stockfish waits for **Confirm**; **Undo** takes the move back before the computer replies.
  After Stockfish replies, **Take back** removes the player's move and the reply together (never
  the opening computer move alone), so the player can try again. **Live evaluation** (rail and
  score readout) and **Best move hint** (SAN in the panel plus a themed board arrow and from/to
  hints for the player's turn) are separate toggles, both off by default; older profiles with the
  combined switch on migrate to both on. The engine runs when either assistance is enabled, and
  the hint hides while Stockfish is thinking or the player's move waits for Confirm. Play always
  reserves the 18 px evaluation gutter (with a subtle placeholder when the rail is off), so the
  board keeps the same fitted size and position whether either switch is on or off. Difficulty,
  both Play assists and confirmation persist in the profile. After each Play search the engine
  restores Skill Level 20,
  so review evaluation and alternative-move checks remain full strength. The Play screen uses the
  same padded `train-screen` shell and compact 42 px header as Train, so the fitted Play board has
  the same size and position as the Train board (verified at 360, 512 and 1000×700 dp). On phones
  the Confirm/Undo/Take back actions stay in the 44 px board footer with a 200 px dock; on desktop
  they move into the side panel so the footer matches Train's 20 px and the board fit stays equal.
  Worker v43.
- **Wrong-move feedback.** A rejected move plays a distinct descending square-wave “no” tone,
  separate from the solved chirp and the softer hint/time-out miss. The source and destination
  squares flash red with an × on the destination while the move is undone; a rejected capture
  therefore shows the captured piece back under the ×. The dock message turns red, the squares
  clear after 700 ms, and screen readers get an “incorrect move” square description. The Personal
  strict-line fix uses the same cue.
- **Board motion.** The 190 ms piece slide is driven explicitly from the app's last move rather
  than the library's FEN-difference inference, so up/left moves and bishop/knight slides behave
  exactly like right/down ones. Review steps, Explore, SAN entry and automatic replies animate;
  manual drags skip the extra slide because the piece already followed the pointer. Last-move
  source/destination tints, selection, hints and focus rings transition over 160–180 ms. The
  destination square gets a one-off 120 ms settle pulse (45% tint settling into the final 30%
  tint), and a king first entering check gets a single 550 ms halo pulse. The global
  `prefers-reduced-motion` rule collapses all of them. Legal-move dots are still
  `background-image` markers and snap.
- **One portal account.** `/api/chess/profile` stores one JSONB document per user. The sync
  bridge uploads changes, reconciles a new device against the server copy, and asks which copy to
  keep when both have genuinely different progress. Signing out of the portal clears the chess
  local cache, so the next account starts from its own server copy.
- **Local-first, inside the portal.** The board and the puzzle collection still work from the
  browser; sync failures leave training usable and catch up when the portal is reachable. The
  portal's service worker caches the chess document, then the puzzle JSON and Stockfish worker
  after first use, so the trainer can continue offline once opened. It does not put 7 MB of chess
  assets in every portal install that never opens chess.
- **Second document.** `/utilities/chess` is an iframe around `/chess.html`, a third Vite entry
  alongside `index.html` and `collage.html`. Its full-height board layout owns `html`/`body`; its
  hash routes (`#/train`, `#/play`, `#/progress`, `#/settings`) keep deep links in the frame from resolving
  to the portal's `index.html`. See `apps/pwa/src/screens/ChessScreen.tsx`.
- **License.** The chess trainer and its bundled Stockfish engine are **GPL-3.0-only** (Stockfish
  is GPL). The module's license and notices are in `apps/pwa/src/chess/`, and the engine's are in
  `apps/pwa/public/engine/COPYING.txt`. The portal itself has no declared license, so incorporating
  this module is a licensing decision the repository owner should make before distributing it.
- **Tests:** the chess core's 56 tests, its 135 PWA tests, the API profile/import/explanation
  integration tests, and the portal's chess browser smoke cover the port; the smoke now includes
  an import, real Stockfish analysis and the Personal mode. Provider fetching is unit-tested for
  Lichess/Chess.com normalization and 429 backoff; explanation tests cover legal-line grounding,
  invented-move fallback, caching, voting, the rendered prompt and the budget ceiling. The
  explanation UI and its new step-through controls were browser-checked through the template path
  at the device's 512 dp width, keyboard board navigation was exercised through a real move, and
  a later-miss Qc1 explanation was verified with the real pre-miss FEN and engine PVs. The review
  eval rail was browser-checked at 512 and 360 dp, including the settings-off path, and the board
  stayed 462 px through solving and review after the gutter was reserved. The square transition
  was verified in computed styles and reduced motion was confirmed at 0.01 ms; the landing and
  check pulses were verified on the correct b1/h1 squares. The explicit slide was verified for
  all six review steps (including bishop f2-g3 and knight b3-c1), Explore Qb2/Qc1 and bishop
  g3-e5/e5-g3, each with the expected 190 ms offset.
  The original full chess
  browser suite was not moved wholesale; the source and its feature-level checks remain in
  `~/chess`.

![Chess tactics inside the portal](/docs/screenshots/chess-portal-welcome.png)

![Importing Lichess games in the chess settings tab](/docs/screenshots/chess-stage4-import.png)

![Requesting a coach explanation and stepping through the line](/docs/screenshots/chess-explanation.png)

![Keyboard board navigation in the chess trainer](/docs/screenshots/chess-a11y-keyboard.png)

![Enlarged red check ring around the checked king](/docs/screenshots/chess-check-ring.png)

![Review evaluation rail with the score readout in the review panel](/docs/screenshots/chess-eval-bar.png)

![Explore moving White's queen while Black is the reviewed side to move](/docs/screenshots/chess-explore-either-side.png)

![Play against Stockfish with move confirmation before the computer replies](/docs/screenshots/chess-play-confirm.png)

![Play with the optional live evaluation rail](/docs/screenshots/chess-play-eval.png)

![Take back the player move and Stockfish's reply](/docs/screenshots/chess-play-takeback.png)

![Train and Play boards at 360 dp: same fitted size and position](/docs/screenshots/chess-play-board-match.png)

![Play with live evaluation off and Best move hint on: the arrow remains and the board stays put](/docs/screenshots/chess-play-best-move.png)

![Separate Live evaluation and Best move hint switches in the Play settings](/docs/screenshots/chess-play-split-options.png)

![A Personal puzzle rejecting an off-line move and consuming an attempt](/docs/screenshots/chess-personal-strict.png)

![A rejected capture: red source/destination squares and an × while the pawn is restored](/docs/screenshots/chess-wrong-move.png)

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | API (watch mode) + PWA dev server together |
| `pnpm dev:api` / `pnpm dev:pwa` | Run one side only |
| `pnpm test` | Integration tests (real Postgres, real auth, real routes) + headless game-engine tests + the 176 collage-maker port tests + 135 chess PWA tests + 56 chess-core tests |
| `pnpm typecheck` | Typecheck every package |
| `pnpm build` | Production PWA build, including the chess second document |
| `pnpm --filter @portal/pwa test:chess` | Only the ported chess PWA unit tests |
| `pnpm smoke:chess` | Self-contained browser smoke: starts API + PWA, signs in, imports a game, runs Stockfish analysis, opens a personal puzzle and signs out |
| `pnpm db:migrate` | Apply migrations |
| `pnpm --filter @portal/api db:generate` | Generate SQL migrations after a schema edit |

## Layout

```
apps/api      Hono service — auth, notes + per-game scores API, schema, migrations, tests
apps/pwa      React app — sign-in, notes, games hub, service worker, manifest
apps/pwa/src/games         registry, shared slugs, one folder per game (no React in engines)
apps/pwa/src/components    AppShell + TopNav: the one header every signed-in screen renders
apps/pwa/src/collage       the collage maker: ported core modules, their tests, the app itself
apps/pwa/src/chess         the chess trainer: screens, sync, core widgets, its tests
apps/pwa/chess.html        its document (a third Vite entry, embedded at /utilities/chess)
apps/pwa/public/data       Lichess puzzle JSON (4.8 MB, intentionally lazy/cache-after-first-use)
apps/pwa/public/engine     Stockfish 10 WASM + GPL notice
packages/chess-core        pure chess rules, selection, Glicko-2, lessons, review and daily logic
docs          ARCHITECTURE.md, COLLAGE-MAKER-PORT.md
render.yaml   API + static site, as code
```

## Deploying

`render.yaml` defines the two Render resources (API + static site) — **no database**, on purpose.
Push to a repo, then **New → Blueprint** in Render. Values that must be set in the Dashboard after
the first deploy: `BETTER_AUTH_URL`, `TRUSTED_ORIGINS`, `RESEND_API_KEY`, `MAIL_FROM`, and the two
Neon URLs (`DATABASE_URL` pooled, `DATABASE_URL_UNPOOLED` direct). The static site's `/api/*`
rewrite must point at the API's actual hostname. The full runbook — including the two things worth verifying before
real users touch it — is in [§10 of the architecture doc](docs/ARCHITECTURE.md#10-runbook).

Costs: **$0** to prototype, **~$7/month** for a deployment with a paid API instance — the
database is Neon's free tier, outside Render, so there is no database line to pay for and nothing
that expires. Render's own free Postgres was deleted once the app moved: it expires 30 days after
creation, keeps no backups, and allows one per workspace.

The collage maker and chess trainer need **no new Render resource**: they ship inside the same
static site as second HTML entries, so they are CDN-served, never sleep, and cost nothing extra.
The static build filter includes `packages/chess-core/**`; the API owns the chess profile migration
and route. The chess data and engine are served as static files and cached after first use.
