# Portal

A phone-first **PWA** backed by a **Render** deployment: React + Vite client, Hono API,
Postgres on **Neon**, and passwordless sign-in with a six-digit code emailed to the user.

The reasoning behind every choice — including what this architecture cannot do — is in
**[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

---

## Live deployment

| | |
| --- | --- |
| App (open on a phone) | <https://portal-pwa.onrender.com> |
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
Utilities  → Notes, Live share, Collage maker, Share portal
Admin      → Users (only rendered for an admin)
Log out    → always visible, on every screen including a game
```

| Path | Screen | Menu |
| --- | --- | --- |
| `/` | Notes (the portal's original screen) | Utilities |
| `/utilities/portal` | **Share this portal** — the address to copy, plus a QR code | Utilities |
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
exactly notes, live share and the collage maker, and Games must list every registered game. A
seventh game therefore cannot ship without appearing in the menu.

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
in `~/collage-maker`, and it is the one feature here that was not written for this portal. It is
the real thing rather than a rewrite: the tiling, merge absorption, undo history, framing, text
geometry, rotation snap and export sizing all run the same TypeScript that was ported from the
app's Android-free Kotlin, and the app's own JUnit tests were ported verbatim to guard it.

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

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | API (watch mode) + PWA dev server together |
| `pnpm dev:api` / `pnpm dev:pwa` | Run one side only |
| `pnpm test` | Integration tests (real Postgres, real auth, real routes) + headless game-engine tests + the 176 ported collage-maker tests |
| `pnpm typecheck` | Typecheck every package |
| `pnpm build` | Production build of the PWA |
| `pnpm db:migrate` | Apply migrations |
| `pnpm --filter @portal/api db:generate` | Generate SQL migrations after a schema edit |

## Layout

```
apps/api      Hono service — auth, notes + per-game scores API, schema, migrations, tests
apps/pwa      React app — sign-in, notes, games hub, service worker, manifest
apps/pwa/src/games         registry, shared slugs, one folder per game (no React in engines)
apps/pwa/src/components    AppShell + TopNav: the one header every signed-in screen renders
apps/pwa/src/collage       the collage maker: ported core modules, their tests, the app itself
apps/pwa/collage.html      its document (a second Vite entry, embedded at /utilities/collage)
docs          ARCHITECTURE.md, COLLAGE-MAKER-PORT.md
render.yaml   API + Postgres + static site, as code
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

The collage maker needs **no new Render resource**: it ships inside the same static site as a
second HTML entry, so it is CDN-served, never sleeps, and costs nothing extra.
