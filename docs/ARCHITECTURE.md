# Architecture — Portal: a mobile PWA on Render

Status: **proposal, with a working vertical slice behind it**
Scope: one codebase, phone-first UX, email-code sign-in, a small set of persisted resources.
Audience: whoever has to build, operate, and pay for this.

---

## 1. The decision in one page

| Question | Decision |
| --- | --- |
| How do users get the app? | A **PWA** — one responsive web app, installed to the home screen on iOS and Android. No app store, no native binaries. |
| What does Render host? | Two resources: a **static site** (the app) and a **web service** (the API). The database is **Neon**, deliberately outside Render. |
| Language / framework | **TypeScript everywhere**: React 19 + Vite 8 for the client, **Hono** on Node for the API, **Drizzle** for SQL. |
| Authentication | **Better Auth** with the **email-OTP** plugin. Six-digit code, no passwords, no OAuth. |
| Persistence | **Postgres** (Neon in production, embedded PGlite in development) with SQL migrations. |
| Cost | **$0** to prototype; **~$7/month** for a deployment you would let real users touch. |

The important consequence: **there is no app binary**. "Shipping" is a `git push`, and every user is on the new version within one launch. The price of that is a ceiling on some native capabilities — enumerated honestly in §8.

---

## 2. Why a PWA on Render, and what it costs

A PWA is the right call when the product is a form-and-list application rather than something that needs the camera, Bluetooth, background location, or a guaranteed push channel. You get:

- **No review latency.** No App Store review, no Play Store staged rollout. Feature on Tuesday, live on Tuesday.
- **No install friction.** One tap from a link to the home screen, versus a store page and a 50 MB download.
- **One codebase, both platforms, plus desktop.** No Android/iOS divergence, no separate design language for each.
- **Render's static-site tier is free and global-CDN.** The app shell costs nothing to serve and never cold-starts.
- **It is genuinely fast.** This slice ships 97 KB of gzipped JavaScript — a native shell of comparable surface area is not smaller in wall-clock terms on a cold launch.

What you give up, concretely:

1. **No App Store presence.** For a consumer product, store search is a real acquisition channel. A PWA gets none of it.
2. **iOS push requires installation.** Web Push exists on iOS 16.4+, but only for apps the user added to the home screen, and only after a tap. You cannot rely on push for re-engagement.
3. **iOS storage can be evicted.** Safari clears script-writable storage (IndexedDB, localStorage) for sites not added to the home screen after about seven days of non-use. So the local cache is an *accelerator*, never the source of truth.
4. **No email-OTP autofill.** The `one-time-code` autofill affordance is SMS-oriented. A code that arrives by email usually means a trip to the Mail app. The sign-in flow is designed around that (§7).
5. **Some platform chrome is unreachable** — no control over the splash screen on iOS, no true background tasks, and a hard refresh is always one gesture away.

These are acceptable for a portal-class product and unacceptable for, say, a camera-first app. That is the actual decision being made here.

---

## 3. Stack

| Layer | Choice | Version | Why this and not the alternative |
| --- | --- | --- | --- |
| Client | React + Vite | 19.3 / 8.3 | Vite's dev server is instant and its production output is a plain static bundle — exactly what a static site wants. Next.js would drag in a server rendering mode that Render would then have to run, defeating the free static tier. |
| Language | TypeScript | 5.9 | Shared types from database row to React prop. This is the main reason the stack is not, say, Go + React. |
| API | Hono on Node | 4.13 | ~15 KB, Web-standard `Request`/`Response`, and a **typed RPC client** (`hc<AppType>`) so the app's API calls are type-checked against the server's routes with no schema generation step. Express gives none of that; Fastify needs extra machinery. |
| Validation | Zod + `@hono/zod-validator` | 4.6 / 0.9 | One schema per route does double duty: runtime rejection *and* the request-body type the client sees. |
| Database | Postgres (Render) / PGlite (dev) | 18 | Real relational semantics, real migrations, and `PGlite` gives every developer a genuine Postgres 18 in-process with no install. |
| Query builder | Drizzle ORM | 0.45 | SQL-shaped, fully typed, generates plain `.sql` migrations you can read and review. Prisma's engine binary is a poor fit for Termux/ARM development and its generated client is a heavier abstraction. |
| Auth | Better Auth + email-OTP | 1.7 | Sessions, code hashing, attempt limits, expiry, cookie handling, and a React client. Rolling this by hand is ~200 lines of security-critical code; a managed provider (Clerk, Supabase) adds per-MAU cost and a second user store. |
| Email | Resend HTTP API | — | HTTPS, so it works on Render. See §8 for why SMTP is not an option. |
| State | TanStack Query + localStorage persister | 5.108 | Cache-first reads with optimistic writes, and the persisted cache is what makes an offline launch show data instead of a spinner. |

### Repository layout

```
portal-app/
├── apps/
│   ├── api/                    # Hono service → Render web service
│   │   ├── src/
│   │   │   ├── app.ts          # routes, auth gate, exported AppType
│   │   │   ├── auth.ts         # Better Auth + emailOTP configuration
│   │   │   ├── mail.ts         # Resend HTTP client + dev console fallback
│   │   │   ├── routes/notes.ts # notes; routes/chess.ts is the chess document
│   │   │   └── db/             # schema, dual-driver client, migrations
│   │   ├── drizzle/            # generated .sql migrations (reviewed, in git)
│   │   └── src/app.test.ts     # 9 integration tests over the real stack
│   └── pwa/                    # React app → Render static site
│       ├── public/             # manifest, hand-generated icons, service worker
│       ├── scripts/gen-icons.mjs
│       └── src/
│           ├── screens/        # SignInScreen, NotesScreen
│           ├── components/     # CodeInput, InstallPrompt
│           └── lib/            # typed RPC client, auth client, query setup
├── docs/ARCHITECTURE.md
├── packages/chess-core/        # pure chess rules, rating, lessons, review, daily
├── render.yaml                 # API + static site, as code
└── package.json                # pnpm workspace root
```

---

## 4. Request path

```
┌─────────────────────────┐
│ Phone (Safari / Chrome) │
│ installed PWA           │
└───────────┬─────────────┘
            │  GET /                     → app shell from Render's CDN
            │  GET /api/notes            → proxied by the static site
            ▼
┌────────────────────────────┐        ┌──────────────────────────┐
│ Render Static Site (free)  │───────▶│ Render Web Service       │
│ - serves dist/ from the CDN│ rewrite│ - Hono on Node           │
│ - /api/* → api host        │        │ - Better Auth + routes   │
│ - /* → /index.html (SPA)   │        │ - Drizzle + migrations   │
└────────────────────────────┘        └────────────┬─────────────┘
                                                   │ private network
                                                   ▼
                                      ┌──────────────────────────┐
                                      │ Neon Postgres            │
                                      │ user, session, account,  │
                                      │ verification, note …     │
                                      └──────────────────────────┘
                                                   │
                                      outbound HTTPS only
                                                   ▼
                                            Resend /emails
```

**The `/api/*` rewrite is the load-bearing detail.** Because the browser only ever talks to its own origin, the session cookie is **first-party**. That removes an entire class of failure: no CORS preflights, no `SameSite=None`, no third-party cookie blocking, no `credentials: 'include'` debugging. The same shape is reproduced in development by Vite's proxy, so local and production behave identically.

✅ **Confirmed on a live deployment.** `POST /api/auth/email-otp/send-verification-otp` through the static site's origin returned `200 {"success":true}` with the JSON body intact, and the session cookie came back `HttpOnly; Secure; SameSite=Lax` on the *static site's* host — first-party, as designed. Had it failed, the fallback would be calling the API host directly with `credentials: 'include'`, `SameSite=None; Secure` cookies, and `TRUSTED_ORIGINS` set to the static site's origin; the API already supports that (`cors()` with credentials plus `trustedOrigins`).

---

## 5. Authentication: a code sent to an email address

### The flow

```
user                     PWA                        API                     email
 │  type email             │                          │                        │
 ├────────────────────────▶│ POST /api/auth/           │                        │
 │                         │      email-otp/send-…     │                        │
 │                         ├─────────────────────────▶│ generate 6-digit code  │
 │                         │                          │ HASH it, store w/ TTL  │
 │                         │                          ├───────────────────────▶│
 │                         │ 200 {success:true}       │                        │
 │◀────────────────────────┤◀─────────────────────────┤                        │
 │  switch apps, read code │                          │                        │
 │  type 6 digits          │                          │                        │
 ├────────────────────────▶│ POST /api/auth/           │                        │
 │                         │      sign-in/email-otp    │                        │
 │                         ├─────────────────────────▶│ verify hash, attempts  │
 │                         │                          │ create user if new     │
 │                         │ 200 + Set-Cookie         │ create session (30d)   │
 │◀────────────────────────┤◀─────────────────────────┤                        │
 │                         │ GET /api/notes (cookie)  │                        │
```

### The decisions inside it

| Setting | Value | Reasoning |
| --- | --- | --- |
| Code length | 6 digits | Fits the standard one-time-code UI; with hashing + attempt limits, 6 digits is defensible. |
| Expiry | **10 minutes** | The library default is 5. A user has to leave the app, open Mail, and come back; 5 minutes produces false "it expired" failures. |
| Storage | **hashed** | A database leak must not hand over live sign-in codes. This is a one-word config change from the `plain` default and it is the single most important line in `auth.ts`. |
| Attempts | 3 per code | Combined with expiry, brute force is infeasible. |
| Resend | 3 per 60s per address | Plus a client-side 60s countdown so the limit is never felt as an error. |
| New users | created on first successful code | No separate signup flow. The first code *is* registration — which is why `displayNameFromEmail()` exists instead of a name field. |
| Sessions | **90 days**, refreshed weekly while in use, cookie cache 5 min | The user should stop seeing this screen. Absolute expiry only bites after three months of inactivity. Accepted tradeoff: a stolen cookie lives up to 90 days; sign-out revokes server-side, effective within ~5 min. |
| Passwords | **disabled** | `emailAndPassword: { enabled: false }`. The credential surface is exactly one path. |

Also deliberate: the send-code endpoint returns `{success:true}` whether or not the address has an account. The integration test asserts this. It removes an account-enumeration oracle at no UX cost — the user learns everything from the email arriving.

### Threat model notes

- **Codes are single-use** and consumed on success.
- **Attempts are capped** server-side, not just in the UI.
- **Rate limiting** is per-address (3/60s) on top of Better Auth's global limiter — this is what stops an attacker using the endpoint as a free email cannon.
- **Session cookies** are `httpOnly`, `Secure` in production, `SameSite=Lax` — correct and maximally compatible precisely *because* the API is same-origin.
- **Authorization is a `WHERE` clause.** Every note query filters on `userId`, so a wrong or guessed id returns 404 rather than someone else's row. There is no "fetch then check" path to forget.
- **`BETTER_AUTH_SECRET` is required** when `NODE_ENV=production`; boot fails loudly without it rather than signing cookies with a dev constant.

---

## 6. Persistence

```sql
user          (id, email UNIQUE, name, emailVerified, …)     -- Better Auth
session       (id, token UNIQUE, userId→user, expiresAt, …)  -- Better Auth
account       (id, providerId, accountId, userId→user, …)    -- Better Auth
verification  (id, identifier, value, expiresAt, …)          -- the OTPs
note          (id uuid, userId→user, title, body, createdAt, updatedAt)
score         (id uuid, game, userId→user, playerName, score, level, createdAt)
```

**Own the user table.** Using Better Auth's Drizzle adapter means the auth tables live in *this* database, next to application data, joined by real foreign keys. There is no vendor API between the app and who its users are; leaving a managed provider later would be a migration, not an archaeology project.

**Migrations are reviewed SQL in git.** `drizzle-kit generate` emits plain `.sql` from the typed schema; those files are committed, so schema changes show up in code review and production changes are never a surprise `db push`.

**Two drivers, one schema.** `DATABASE_URL` unset → embedded **PGlite**, a real Postgres 18 compiled to WebAssembly, persisted under `apps/api/.pglite`. Set → `node-postgres` against the managed Postgres (Neon in production). Both run the same migration files. This is why `pnpm dev` works on a fresh machine with no database installed and no cloud account, and why local dev cannot silently diverge in dialect or SQL semantics.

**Deletes cascade.** Removing a user removes their sessions, notes and scores — `onDelete: "cascade"` in the schema, so an account deletion is one statement rather than a cleanup job.

**A score belongs to exactly one game.** `score.game` holds the slug, and every read and rank query is scoped by it, so boards never mix. Two composite indexes carry that: `(game, score)` for "top n of this game" and the "how many runs beat this one" rank scan, `(game, userId, score)` for "this player's best in this game". The column defaults to `asteroids`, which is what backfills rows written before the portal had more than one game — the first migration after that change rewrites nothing, it just stops future rows from being ambiguous. Slugs are validated against a server-side allowlist (`apps/api/src/games.ts`), so an unknown game is a 404 rather than a silently created empty board, and that list may legitimately run ahead of the client: porting a game then needs no API change. The client's own slug list lives in a dependency-free module (`apps/pwa/src/games/slugs.ts`) precisely so the API test suite can import it and assert every playable game has a board.

**A leaderboard score is client-reported, and the schema says so.** The Asteroids game runs in the browser, so the server cannot recompute a run: `POST /api/scores` validates bounds (score ≤ 1 000 000, level ≤ 100, a 24-character nickname) and nothing more. The row carries a denormalised `playerName` rather than joining to `user`, because the board is visible to every signed-in player and must never show an email address, and because a rename must not rewrite past results. Ties break on `createdAt`, so an equal score never demotes the earlier run — that rule is what makes `rank` (1 + the number of better runs) stable and repeatable. A cheat-proof board would require server-side simulation, which would defeat the point of a client-side arcade game; this is a leaderboard among people who know each other, not an anti-cheat system.

**What the client caches, and what it does not.** TanStack Query persists the notes list to `localStorage` for offline reads. Score queries are keyed by slug (`["scores", slug]`), so switching games can never show one game's best run for a frame. It is a cache with a `buster` version, never the source of truth — which matters because iOS may evict it (§8).

---

## 7. UX architecture — what actually makes it feel like an app

The gap between "a website that works on a phone" and "an app" is mostly a list of details that are individually small and collectively decisive.

**Sign-in**

- **One field, one question.** Email → code. No password, no name, no terms checkbox in the way.
- **Auto-submit on the sixth digit.** The user never reaches for a button.
- **A single real `<input>`, invisibly stretched over six drawn slots.** Six separate inputs would break paste, break iOS one-time-code autofill, and fight the keyboard. `inputMode="numeric"` + `autoComplete="one-time-code"` + `pattern="[0-9]*"` is what makes the right keyboard appear.
- **The code is in the email subject line**, so it is readable from a notification preview without opening the message — the single biggest lever on completion rate for email-delivered codes.
- **A 60-second resend countdown** instead of a button that errors against the server's rate limit.
- **The pending sign-in survives leaving the app.** Requesting a code means going
  to the mail app, and on a phone that is enough for iOS to discard and relaunch
  the page. The address and step are persisted (10-minute TTL, matching the code),
  so returning lands on the code screen rather than a blank email field. An
  expired code falls back to the email step with the address still filled in.
- **"Paste code from clipboard"**, because the user has just copied it in Mail.
  Clipboard reads need permission on iOS, so the control only renders where the
  API exists, and a refusal falls back to typing.
- **Stale builds self-heal.** A service worker that caches the shell can serve a
  *previous* deploy's shell when a reload happens during a moment of no network —
  returning to a backgrounded tab on a sleeping mobile radio does exactly that.
  The user then runs old JavaScript and every fix since appears missing. The app
  compares its own hashed bundle against the server's on launch and on every
  resume, reloading once (session-guarded) when they differ. Bundle hashes are the
  build id; no version endpoint is needed.
- **Auto-submit is idempotent.** A `submitted` ref prevents the double-submit that a re-render or a stray Enter press would otherwise cause.
- **Errors are sentences, not codes.** "That code didn't work. Check it and try again, or send a new one."

**Touch and layout**

- **`100dvh`, not `100vh`** — Safari's collapsing toolbar otherwise leaves a dead band.
- **`env(safe-area-inset-*)` on every edge** plus `viewport-fit=cover`, so the header clears the notch and the FAB clears the home indicator.
- **16px minimum on every input.** Below that, iOS zooms the whole viewport on focus, and the layout never quite recovers.
- **`-webkit-tap-highlight-color: transparent` and `touch-action: manipulation`** — no grey flash, no 300ms double-tap-zoom delay.
- **Real pressed states** (`transform: scale(0.975)` on `:active`) — the absence of a press response is the most common "this feels like a website" tell.
- **44×44px minimum hit targets**, `:focus-visible` outlines, and every animation inside a `prefers-reduced-motion` guard.
- **System font stack** — zero font downloads, and text that matches the platform's own.

**Perceived performance**

- **Cache-first reads.** The persisted query cache renders the last known list immediately; the network reconciles behind it.
- **Optimistic writes.** A new note appears before the round trip completes, with a `is-pending` dim and a rollback on failure.
- **Skeletons on first load only**, never on a refresh — the shimmer sits where the content will land, so nothing jumps.
- **`networkMode: "offlineFirst"`** and an offline banner that says "showing saved items" rather than failing.

**App-ness**

- **Real manifest**: `display: standalone`, maskable icon inside the safe zone, `theme-color` per colour scheme, a `shortcuts` entry that opens straight into composing.
- **Hand-generated icons** (`scripts/gen-icons.mjs`) — a tiny PNG encoder, so the icon set is versioned code rather than binary blobs nobody can regenerate.
- **A service worker with a stated policy**: network-first navigations with an offline shell fallback, cache-first hashed assets, and **`/api/*` never cached** — caching API responses in the SW could serve one user's data to the next person who opens the app.
- **iOS-specific meta tags** (`apple-mobile-web-app-*`, `apple-touch-icon`) because iOS ignores the manifest for those.
- **An honest install prompt**: a real button on Android where `beforeinstallprompt` exists, and "Tap Share, then Add to Home Screen" on iOS where no API exists. Dismissal is remembered.

---

## 7a. Staying signed in

The user is not asked for a code once a month, or once a week — in practice not
for three months at a stretch. That is already how
it behaves — the code is only needed when there is no valid session cookie.

| Mechanism | Value | Effect |
| --- | --- | --- |
| Session lifetime | `expiresIn: 90 days` | The cookie is issued with `Max-Age=7776000`. |
| Rolling refresh | `updateAge: 7 days` | A returning user's expiry moves forward weekly, so an active user never re-authenticates. |
| Cookie flags | `HttpOnly; Secure; SameSite=Lax` | Not readable by JavaScript, TLS-only, not sent cross-site. |
| Storage | `navigator.storage.persist()` | Asks the browser not to evict the cached list. Sign-in does not depend on it. |

Verified on the live deployment: a cookie captured at 10:49 still authenticated at
12:23 with no code in between. The issued cookie carries `Max-Age=7776000` (90 days),
verified locally against a fresh sign-in.

### The iOS nuance that actually matters

WebKit's ITP deletes **script-written** storage after seven *Safari-use days*
without interaction, and caps client-side cookies (`document.cookie`) at seven
days. Two consequences for us:

- **The session cookie is safe.** It is set by the server with `HttpOnly`, so it
  is not script-writable and is not swept by that rule. Sign-in survives.
- **The cached note list is not.** It lives in `localStorage`, which ITP can clear.
  The cost is one refetch, not a sign-out — which is exactly why the cache is
  modelled as a cache and never as the source of truth.

WebKit also counts usage separately for **home-screen web apps**, which run
outside Safari with their own counter, and states that first-party data in an
installed web app is not expected to be deleted. So on iOS, *installing* is what
makes persistence dependable — one more reason the install prompt on the sign-in
flow is not cosmetic.

References: [ITP 2.3 (script-writable storage, HttpOnly guidance)](https://webkit.org/blog/9521/intelligent-tracking-prevention-2-3/),
[the seven-day cap](https://openpwa.net/reference/storage/safari-seven-day-cap/).

## 7b. Navigation — one header, two top menus, and a log-out that is always there

The portal grew a screen at a time: notes, then games, then live share, then the collage maker, then chess.
Each arrived with its own hand-written header, so which links you could see depended on which
screen you were on — the games hub offered Notes and Share, the scores board offered its own
Refresh and Play, the share screens offered a different set again, and the full-bleed game
screen offered none of it. Nothing was broken; the navigation was simply different in every
place, which is indistinguishable from broken from the user's side.

Two rules replaced that:

1. **There are two top-level menus, and they are the only ones.** `Games` lists every game plus
   the hub. `Utilities` lists notes, live share, chess tactics, the collage maker and the
   share portal — the things that are not games. The split is a product decision, so it is data in
   `apps/pwa/src/components/TopNav.tsx` and it is asserted in `TopNav.test.tsx`: a sixth game
   cannot ship without appearing in the Games menu, and a utility cannot drift into Games.
2. **The header is rendered once, for every signed-in route** (`AppShell`). Screens render only
   their `<main>`; there is nowhere for a screen to forget the menus, because it has no place to
   draw them.

Two implementation details were forced by the phone:

- **The panels are sheets, not dropdowns anchored to their buttons.** On a 360px viewport the
  menu buttons sit close to the right edge, so an anchored 232px panel either overflows the
  viewport or is clipped by it. A fixed-position sheet spanning the width below the bar cannot.
- **The arcade shell starts below the bar rather than behind it.** It is `position: fixed` and
  full-bleed by design, so "the menus are always visible" required an offset: the header
  publishes its real measured height as `--topnav-h` (a `ResizeObserver`, because that height
  moves with the notch inset and with the platform's text-size setting) and `.play` offsets by
  it. The engines are unaffected — they measure their own canvas rect and resize into the
  smaller box.

Sign-in is the deliberate exception: it renders its own bare header and no menus, because there
is no session to end and every menu entry leads back to the gate.

## 7c. The collage maker — why it is a second document

`/utilities/collage` renders an `<iframe>` around `/collage.html`, a second Vite entry sharing
the same build. That is an unusual choice for a React app, and it was made for three concrete
reasons rather than convenience:

1. **The stylesheet is not ours to scope.** It is transcribed from the Android app's
   `activity_main.xml`, `colors.xml` and `themes.xml` — the port's most carefully checked part —
   and it styles `html`, `body`, `header`, `footer`, `dialog` and bare `button`. Sharing a
   document means rewriting every selector, which is exactly the fidelity that was verified.
2. **It needs document-level `touch-action: none`.** The gesture machine owns every touch,
   including two-finger pinches; without the document-level rule the browser claims the pinch
   for page zoom and the second finger never arrives. The portal must not have that global.
3. **Its dialogs are native `<dialog>` modals in the top layer.** In one document they would
   render under the portal's sticky header and be hit-tested against it. That is not
   hypothetical: it is the bug documented in §5.5 of the port's own report, where every tap on a
   dialog radio opened the photo picker because a coordinate-only hit test said the tap belonged
   to the canvas.

The costs are honest ones: one extra document fetch on first visit (a 22 KB gzipped chunk plus a
24 KB HTML file), `allow="web-share; clipboard-write"` spelled out for the features that cross
the frame boundary, and a service-worker special case so an offline navigation to `/collage.html`
is never answered with the portal shell — which would render the portal inside its own frame.

**One more thing the frame boundary costs: the safe-area insets.** `env(safe-area-inset-*)` belongs
to the *top-level* viewport; inside an iframe it evaluates to 0. The portal's own screens pad for the
home indicator, and the collage maker's stylesheet does too — but in the frame that padding resolved
to nothing, and because the portal pads the top of its header and not the bottom of the frame, the
iframe ran to the very bottom of the screen. In a browser tab that is invisible (Chrome's own UI
keeps the page above the system bars). **In the installed app it was not**: Android draws the app
under the navigation bar, so the collage maker's footer — Undo, Zoom, Export — sat behind the system
bar, untappable, with the gesture hint and everything above it perfectly visible. The portal now
reserves `env(safe-area-inset-*)` on its side of the frame boundary (`.collage-screen`), and the
arcade shell reserves the same band (`.play`, which is `position: fixed` and full-bleed). Measured
with the band simulated at 81px — what the phone reports — the frame ends 81px above the viewport
and the collage footer's bottom edge lands 16px inside it, where it was 65px under the bar before.

**A layout viewport taller than the screen is a second, independent way to lose that footer.** The
inset fix works in the installed app because standalone reports the navigation-bar inset. In an
ordinary Chrome tab `env(safe-area-inset-bottom)` is 0 — there is no system bar to reserve, because
Chrome normally keeps the page above it. But Chrome hides its own toolbar as soon as the page
scrolls, and the layout viewport then grows to the whole window: a screen sized to `100dvh` is
taller than what is on screen, the frame's bottom edge is off it, and the collage footer goes with it.
Nothing in CSS reports that — `100dvh` simply says "the viewport", and it is not lying, the viewport
really did grow.

So the collage screen is fitted in script as well as in CSS: `document.documentElement` is made
non-scrollable while it is open (nothing to scroll means no reason for the browser to hide its
toolbar), the page is scrolled back to the top on mount, and the frame's height is clamped to
`visualViewport.offsetTop + visualViewport.height` — the one quantity that means "what the user can
actually see" in both cases — re-applied on `resize`, on `scroll` and on every `visualViewport`
event. Verified by shrinking only the visual viewport (a page-scale factor of 1.2, the same mismatch
from the frame's point of view): the frame clamped from 978px to 807px and the footer's bottom edge
moved from 1008px — 155px below the visible area — to 837px, inside it.

`?diag=1` on any portal URL renders a readout of exactly these numbers (layout viewport, visual
viewport, insets, `dvh`/`svh`/`lvh`, the frame and the collage footer in page coordinates). It exists
because a phone has no console, the failing case cannot be reproduced on the build machine, and an
installed app and a browser tab report different viewports for the same screen — one screenshot of
that panel ends the guessing.

**One addition the app does not have.** While a merge drag is live and the highlight is
bigger than four cells in either direction, the region shows its dimensions in the middle
— `2 × 6`, rows × columns like every other size in this app — on an accent badge, and the
label disappears the moment the merge is committed. Counting cells on a phone stops being
reliable past about four, and a merge is irreversible enough (undo aside) that the size is
worth stating before the finger lifts. It is drawn by the gesture overlay, so it exists
only while the gesture does: the overlay is fed a `GestureFrame`, and the export path has
none. `?mergesizetest=1` asserts it on pixels — accent pixels at the region's centre while
dragging (934), none after release, none for a two-column drag — rather than on the frame,
because an assertion about state would pass even if nothing reached the canvas.

**Two layout deviations from the app, both deliberate.** The first is the title row (the controls
wrap to a second line rather than letting the title truncate, §5.6 of the port report). The second
is the colour rows: the app puts the rainbow "any colour" swatch on its own line above the eight
palette swatches, and this puts it at the end of the same line — `[palette…][wheel][none]`, reading
left to right, in the text dialog's three colour rows and in both of the grid-appearance rows. It
saves a row of height in the tallest dialogs in the app and puts every choice for one colour on one
line. It is asserted in `texttest` and `appearancetest` (`rowShape`: eight swatches, then the wheel,
then "none" where it applies, all on one line) rather than left to the stylesheet, because a reflow
that drops the wheel onto a second line is exactly the kind of change nobody notices until someone
screenshots it.

The ported logic is ordinary TypeScript in `apps/pwa/src/collage/core/`, imported by nothing in
the React app, so a future native shell or CLI renderer can reuse it unchanged.

**One layout deviation inside the frame.** The collage maker's colour picker (a hue ring, a preview
and a snapshot of the collage to sample colours from) is taller than a phone's visible area once
the portal's header is accounted for, so Android's equivalent simply scrolls. In the frame there
is nowhere to scroll to without losing the buttons, so the dialog is a flex column instead: it
never exceeds the frame, everything above the sample is fixed, the sample is the only row that
gives way, and the Cancel / OK row never shrinks. `100vh` inside the frame is the *iframe's*
height, not the screen's, which is why the fix had to be measured on a device-sized viewport rather
than reasoned about: the report came from a real phone where the buttons sat below the fold.

**The sample panel is the allocated estate, not a shrink-wrapped preview.** An earlier version sized
the panel to the collage's own aspect ratio, so the preview showed the collage and nothing else. It
looked tidy and was wrong: it capped the preview at the collage's size, so zooming had less estate
to fill than the dialog could offer. `dialog_colour_picker.xml` gives the `ColourSampleView`
`match_parent` width and a fixed 190dp height, and `ColourSampleView` fits the image inside that box
(`minScale = min(w/iw, h/ih)`) with a reach of `minScale × MAX_MAGNIFICATION` (24×) — so a tall
collage shows bands at 1× and covers the whole panel once pinched. The port now does the same: the
panel spans the dialog's content width at 190px (shortened only to keep the frame's height), the
collage is fitted inside it, and 24× is enough to fill it on both axes. `colourtest` asserts all
three — `panelFillsContentWidth`, `fittedOnOpen`, `zoomFillsPanel` — because "the panel is only as
big as the collage" is a layout bug that looks like a design choice.

**The closed dialog that rendered anyway.** The real cause of both phone reports was one stylesheet
line of mine, not the canvas, the gesture machine or the frame. Making the picker fit meant
`display: flex` on `dialog#colourDialog` — and the UA's `dialog:not([open]) { display: none }` is a
*type*-selector rule, so an id-selector `display` outranks it. The picker therefore rendered from
page load on every visit: a modal-looking "Pick a colour" box with an unpainted wheel (nothing had
ever opened it), the hex value that was the markup's default (`#C8CCD4`), its preview swatch empty,
no backdrop, and a Cancel button that could do nothing at all — `close()` on a dialog that was never
open is a no-op, and even with `open === false` the box stayed on screen. That is both reports: the
"buttons below the fold" one (the box was simply there, taller than the frame) and the "cannot
dismiss" one.

Two lessons, both of which this document already records and which I walked into anyway:

1. **`open` is state; visibility is rendering.** Every check asserted `dialog.open === false`, which
   was true the whole time. The harness now measures the box — `hiddenBeforeOpen` and
   `hiddenAfterOk` in `colourtest` — and reads `display`, so a dialog that is closed on paper but on
   screen fails the check. This is the same trap as `button { display: inline-flex }` vs `[hidden]`,
   and as §5.4's "assert on the rendered effect, not on the state".
2. **A stylesheet rule on an id selector beats the UA's conditional defaults.** Any `display` on
   `dialog`, `[hidden]`, `details > summary` and friends needs its closed/hidden counterpart spelled
   out in the same breath.

**A blank modal, on one phone, once.** The next report was worse than a scroll: the picker appeared
with an empty wheel and an empty preview, and could not be dismissed. It has not been reproduced
here — headless Chromium inside the iframe, at the device's `devicePixelRatio` of 2.8125 and with
the page zoomed to the ~1.2× the screenshot implies, paints and dismisses correctly — so the fixes
are aimed at the mechanisms that can produce it rather than at a confirmed line:

- **The first measurement after `showModal()` is not trusted.** Both canvases are sized from their
  boxes, and a canvas that measures `0 × 0` silently draws nothing (`ringRadius` goes negative and
  `drawWheel` returns). Painting now retries on animation frames until there is something to paint,
  bounded, and says so in the status toast if it never gets there. Verified by forcing a zero-size
  measurement at open: the wheel heals without reopening the dialog.
- **Dismissal has three independent paths**: the Cancel button, a tap on the backdrop, and the
  platform's own cancel (Escape, and the Back button on Android). A dialog that traps the screen is
  worse than a dialog that scrolls.
- **A lost `pointerup` no longer swallows every later tap.** `gestureActive` is reset whenever the
  picker opens, the window loses focus or the document is hidden. This is the one mechanism that
  makes *all* taps — including the dialog's own buttons — stop working while the app still paints,
  which is exactly the reported shape.
- **Failures are visible.** Uncaught errors and rejections in the collage document now surface in
  the status toast and in the diagnostics array. On a phone there is no console, and "the feature
  does nothing" is the failure mode this port keeps meeting.
- **The sample section hides itself** when there is no collage to sample, instead of showing an
  empty box that reads as a rendering failure.

The service worker also had a latent bug found while chasing this: **a navigation inside the
collage maker's iframe is a navigation request**, and the SW was caching every navigation's response
under `/index.html` — so one visit to `/utilities/collage` would replace the cached portal shell
with the collage document, and the next offline launch would open the collage maker instead of the
portal. Only non-collage navigations update the shell cache now (v13).

### The bug a real deployment found: export, twice

The first report after the collage maker went live was *"export appears to be exporting the
collage twice"*, and it was true: the Export button's click handler was **registered twice** —
a duplicated six-line block carried over from the probe — so one press rendered the collage
twice and triggered two downloads. The second export was not merely redundant: `triggerDownload`
revokes the previous object URL, so it also pulled the first export's blob out from under the
browser mid-download.

Two things about it are worth keeping:

1. **A guard, not just a deletion.** The duplicate is gone, but the handler now also sets an
   `exporting` flag for the duration of the render, so two presses in the same task cannot both
   start an export. That is verified deterministically (two synchronous clicks → one download),
   not with a timed double tap: a 2160px JPEG of a 2×2 grid can finish inside 120 ms, so a timed
   test proves nothing either way.
2. **The probe's own check passed while the bug was present**, because it asserted that *a file
   appeared* — and one did. Counting is the assertion that would have caught it, which is the
   same lesson §5.4 of the port report records three times over: a check that observes the wrong
   quantity agrees with a broken feature. The download count is now measured directly, from the
   browser's own `Page.downloadWillBegin` events, and it read **2 before the fix and 1 after** —
   and one for two clicks issued in the same task, which is what the flag buys.

   One operational footnote, because it costs an hour if you misread it: the *first* measurement
   after the fix was deployed still read 2. The deploy was live and the new chunk was on the CDN
   (byte-identical, md5-compared), but `collage.html` is served with `s-maxage=300`, so the edge
   could still hand out the **previous** document — and therefore the previous content-hashed
   chunk — for up to five minutes. Re-running minutes later read 1. A "deployed but nothing
   changed" report is a cache question first and a code question second.

## 7c-bis. The chess trainer — a second document on the portal account

The chess trainer (`/utilities/chess`) is a second Vite document (`/chess.html`) embedded in an
iframe, for the same reasons as the collage maker: it owns `html`/`body` and a full-height board
layout, and keeping those globals out of the portal removes a class of cascading style conflicts.
Its routes are hashes (`#/train`, `#/play`, `#/progress`, `#/settings`) rather than paths. A path route
inside the frame would change the iframe URL to `/progress`; on reload the static site's SPA
fallback would serve the portal's `index.html` inside its own frame. Hashes keep the document
stable while preserving back/forward and deep links.

It differs from the collage maker in one important way: it shares the portal account. There is no
second Better Auth deployment, OTP flow, or API service. The server owns one JSONB document per
user:

```
chess_profile(userId PK -> user(id) ON DELETE CASCADE, data jsonb, createdAt, updatedAt)
GET/PUT/DELETE /api/chess/profile
```

The route validates the transport shape with the same Zod pattern as notes, is behind the global
session gate and a 4 MB body limit, and is scoped only by the session user id. The PWA still keeps
a localStorage copy: the trainer's Glicko-2, review and selection logic is synchronous and must
work with the radio off. The sync bridge activates from the portal session, uploads debounced
changes, reconciles an empty server profile against local progress, and shows a non-dismissible
conflict choice when both sides have different progress. The owner metadata prevents one
account's local copy from uploading into another's fresh account. The portal's sign-out clears the
`chess-tactics:` localStorage prefix along with the query cache.

The portal worker owns the chess load. `/chess.html` joins the install-time shell, and the
second-document navigation exception now covers it so a frame navigation can never replace the
portal's cached `index.html`. The puzzle JSON and Stockfish files are cache-first **after first
use** rather than in the install-time shell: precaching 7 MB would slow every portal install that
never opens chess. The tests force `ignoreVary` when matching cached assets, because the static
CDN and the local preview can vary asset responses by `Origin`; without it the asset is in the
cache but unreachable offline.

The iframe sits under the existing header. At 360×640 the measured frame is 593 px tall and the
trainer's active screen still fits it exactly; the board is smaller than in the standalone app,
which is the honest cost of the portal chrome. No chess account or guest-mode UI ships in this
document: the portal gate (and a direct-open redirect for `/chess.html`) requires a signed-in
portal account. The original standalone trainer remains in `~/chess`, including its guest mode and
full browser suite.

Stage 4 adds game import and personal puzzles. The portal API offers
`POST /api/chess/import`; it validates the public username, fetches Lichess NDJSON or Chess.com
monthly archives sequentially (429 backoff, one request at a time), filters to rated standard
games and returns a normalized shape. The browser deduplicates the games into the profile's import
queue. A runner analyses queued games with the existing Stockfish Web Worker while the user is
not on the training screen: for each player move it compares the engine evaluation before and
after, flags a >= 2-pawn drop or a lost winning position, and builds a puzzle from the position
before the mistake using the engine's principal variation as the solution. The puzzle starts one
ply before the mistake with the opponent's last move as the SolverSession setup, so it reuses the
existing solver format. Theme tags are heuristic and marked as estimates.

FR-7 adds requested coach explanations. The client sends the puzzle FEN, stored UCI line, the
player's wrong move and the engine refutation line/PV plus evaluations to `POST /api/chess/explain`.
The API replays every move with chess.js, derives the allowed SAN vocabulary, builds a tightly
constrained OpenAI-compatible chat prompt, and rejects any model answer that names a move outside
those legal lines or is shorter than two sentences. The result is cached globally by a hash of the
position, question, line, evaluations, model and prompt version. Votes are per user. Before a paid
call the API reserves the worst-case input+output token cost against a monthly ledger using a
conditional upsert, then reconciles the reservation with reported usage; if no key is configured,
the provider fails, the answer is invalid, or the budget is exhausted, the deterministic template
is returned. The API never exposes the key; `/api/config` only advertises template vs LLM mode.

The profile gains an import state (linked accounts, queued games, personal puzzles), a Personal
The profile gains an import state (linked accounts, queued games, personal puzzles), a Personal
training mode, and a configurable `weakThemeShare` (default 0.4). The weakness tab combines
training misses with imported blunder themes, and reads phases and time pressure from the personal
puzzle records. Imported games are capped in the profile and their PGN is dropped after analysis;
the API's 4 MB profile guard stays in force.

The chess source and its bundled Stockfish are GPL-3.0-only. Their license and notices live beside
the source (`apps/pwa/src/chess/`) and engine (`apps/pwa/public/engine/COPYING.txt`). The portal has
no declared license of its own; the repository owner should decide before distributing the
combined app.

## 7d. Management: usage accounting and one admin rule

The owner asked for a screen listing who has used the portal, how often and when last. Two design
decisions shape it, and both are about *where the truth lives*.

**Usage is recorded, not derived.** Nothing in the existing schema could answer "how many times has
this person used the portal": `session` rows are deleted by Better Auth on sign-out, so counting them
would under-report exactly the people who tidy up after themselves, and counting API requests would
count a page load five times. So a `user_usage` row per account holds `useCount`, `firstUsedAt` and
`lastUsedAt`, and a visit is defined as **the first authenticated request after 30 quiet minutes**
(`VISIT_WINDOW_MS`). The counter rides on the middleware that already gates every authenticated
route, so a new route cannot forget to account for itself; the de-duplication is answered from an
in-process `Map` before it costs a query, and the write is `insert … on conflict do update`, which is
also what maintains `lastUsedAt`. A restart only loses the window, which at worst counts one extra
visit. A failed statistics write is logged and never fails the request — a usage counter must not be
able to break a business operation.

**The admin rule exists once, on the server.** `ADMIN_EMAILS` (default: the portal's owner) is read in
`apps/api/src/admin.ts`; `/api/admin/users` compares against it and answers **`404`** to everyone else,
deliberately not `403`, so the route does not confirm that a management surface exists to an account
that cannot use it — the same reasoning the share routes use for another user's id. The client never
holds a copy of the list: `/api/me` reports `isAdmin`, and the `Admin` menu hangs off that. A
client-side email list would have been decoration, and worse, a second place for the rule to drift.

Sorting is client-side (`apps/pwa/src/lib/user-sort.ts`) because the list is small and the interaction
should be instant; the comparator is a pure function with its own tests, including the tie-break that
keeps equal counts ordered by email whichever way the column is sorted.

**Refresh is a button, not a poll.** Usage is recorded by *other people's* requests, so a list that is
a few minutes stale is the normal case rather than a failure — and polling would wake a sleeping free
instance for nobody's benefit. The button refetches the same query key, so React Query keeps the
existing rows visible while the new ones land (no skeleton flash) and the label becomes
"Refreshing…" with the control disabled until it settles, which also makes a double press harmless.

## 7d-bis. The QR code on the Share portal screen

`/utilities/portal` shows the portal's own address, a Copy button and a QR code.
Two decisions worth recording:

**The QR is encoded in the app, not fetched from an image service.** A QR-as-a-service
URL would send "someone opened the share screen, from this IP, now" to a third party on
every view, break with no network, and fight the rule that this app loads no external
assets. `lib/qr.ts` is ~380 lines of the standard: byte mode, error-correction level M,
versions 1–10, Reed–Solomon over GF(256), the two-column zigzag placement, and mask
selection by the four penalty rules. A URL is one short byte string, which is the case
the standard handles most simply, and level M keeps the portal's address at version 3
(29×29) instead of a denser symbol.

**It is verified against a reference encoder, module for module** — not by eye, and not
by "it scanned once". `lib/qr.test.ts` compares every module of six symbols with
matrices produced by the Python `qrcode` package, across versions 1, 3, 7 and 10: the
capacity boundary (a payload that exactly fills version 1), a symbol carrying version
information, one with mixed-size data blocks, and UTF-8. That differential found two
real bugs that a decoder round-trip would have hidden:

1. **The function-module set was too broad** — every module in row 8 and column 8 was
   treated as reserved for format information, but between the finders those rows carry
   *data*. 4–18 modules per symbol came out inverted. It still scanned; it was simply
   wrong, and only a module-level comparison can see the difference, because any mask is
   decodable and the format bits follow whatever mask the encoder chose.
2. **The mask was chosen by scoring the finished symbol** rather than the symbol before
   the format bits are written — which makes each candidate's score depend on its own
   mask. The reference scores the blank form, so matching it meant moving the scoring
   ahead of the format/version writes (and leaving the always-dark module light while
   scoring, exactly as the reference does).

The rendering side is checked too: the browser test samples the drawn canvas at every
module centre and compares it with the matrix computed in Node, which is what catches a
quiet zone, scale or orientation mistake that a pixel-perfect encoder would not.

## 7e. Telling the user the server is waking up

A Render free instance spins down after 15 minutes without traffic and answers its
first request 25–60 s later. Nothing in that response says what happened: the request
simply sits. From the user's side it is indistinguishable from a hang, and the screen
that suffers is the first one — sign-in, where the wait lands in the middle of the
only action available.

There is no header or status code to read, so the signal is **elapsed time**: a warm
API answers in well under a second, so a request still pending after
`SLOW_REQUEST_MS` (1.5 s) is, in practice, a cold start. `lib/api-wake.ts` wraps
`window.fetch` once at startup — covering the typed Hono client, Better Auth's own
requests and the service worker's fetches, not just calls that happen to go through
one helper — and tracks each request's lifecycle; `components/WakeNotice.tsx`
renders "Starting the server — 14s · It sleeps when idle, so the first request can
take up to a minute" while any request is past the threshold.

Four details that make it honest rather than decorative:

- **Slow, not "cold".** A very slow network looks identical from the browser, so the
  copy claims only what is observable.
- **A request becomes slow only if it is still pending** when the threshold passes.
  Judging at settle time would flag a 200 ms request because a later one was slow.
- **`finally`, not `then`.** A failed or aborted request ends the wait; a banner that
  outlives its request is worse than no banner.
- **Out of flow, `pointer-events: none`.** It appears mid-action and must not reflow
  the screen or eat a tap — the export bug in the collage maker was a status message
  that pushed the buttons it was reporting on.

The obvious alternative — polling to keep the instance awake — is the one thing not
to do: the free tier grants 750 instance-hours per workspace per month and *suspends
every free service until the next month* when they run out, and a 15-minute keep-alive
alone is ~730 h. The wait is the free tier; the honest move is to show it.

## 8. Platform constraints that shaped this design

These are the findings that changed decisions, not decoration. Each one is why some obvious-looking choice above is not the choice made.

| Constraint | Consequence in this design |
| --- | --- |
| **Render blocks outbound SMTP**: port 25 for all services, and **465/587 as well on free instances**. ([docs](https://render.com/docs/free.md)) | No nodemailer. Email goes out over **Resend's HTTPS API**. An SMTP client would pass locally and fail in production — the worst kind of bug. |
| **Free web services spin down after 15 min idle, and take about a minute to come back.** ([docs](https://render.com/docs/free.md)) | For a *native* app this would be fatal: the first request of a session would stall ~50s. For this PWA it is survivable — the shell is a free static site that never sleeps — but a **paid instance is the recommendation** the moment anyone real uses it. The sign-in request is the first API call a new user makes, which is exactly the wrong one to make cold. Until then the wait is **made visible**: any request still in flight after 1.5s raises a "Starting the server — 14s" banner under the header (§7e), so a 26-second cold start reads as work rather than a hang. |
| **Free Render Postgres expires 30 days after creation** (14-day grace, then deleted; no backups; one free database per workspace). ([docs](https://render.com/docs/free.md)) | Free tier is for prototypes only. Critically, **after expiry the database is inaccessible — the grace period exists only to upgrade**, so data must be exported before the expiry date. **Taken seriously: the portal moved to Neon's free tier and the Render database was deleted on 2026-12-01.** `render.yaml` now declares no database at all, so a Blueprint sync cannot bring one back; `pnpm --filter @portal/api db:export` / `db:import` were how the move was validated. |
| **`preDeployCommand` is paid-plan only.** ([blueprint spec](https://render.com/docs/blueprint-spec.md)) | Migrations could not assume a pre-deploy hook, so `RUN_MIGRATIONS_ON_BOOT=1` runs them at startup — idempotent, tolerant of concurrent instances, and correct on both tiers. The pre-deploy command is documented in `render.yaml` for when the plan is upgraded. |
| **Static-site rewrites may target a full external URL.** ([docs](https://render.com/docs/redirects-rewrites.md)) | Enables the same-origin API, which is what keeps session cookies first-party. Flagged as a first-deploy verification step (§4) precisely because it is load-bearing. |
| **iOS evicts script-writable storage after ~7 days of non-use** unless installed. | The local cache is an accelerator with a `buster` version, never the source of truth. All state lives in Postgres. |
| **iOS Web Push requires Add to Home Screen (16.4+).** | Push is not a design assumption. Re-engagement has to come from email. |
| **`one-time-code` autofill is SMS-oriented.** | The email code path must be fast *without* autofill: subject-line code, 10-minute expiry, one-tap paste, auto-submit. |
| **A free instance is 512 MB, 0.1 CPU, and gets OOM-killed.** | The start command counts against that budget: launching through `pnpm` cost ~160 MB and 3 s of boot. Production runs `node dist/server.js` directly, and the app logs its RSS every 5 minutes so an OOM is diagnosable rather than mysterious. |
| **Render's default Node is pinned to a moving major.** Unbounded `engines` ranges resolve to `latest`. ([docs](https://render.com/docs/node-version.md)) | `.node-version` pins 24.22.1 and `engines` is bounded `>=22 <27`, so a deploy cannot silently land on a new major. |
| **Render introduced new compute-plan IDs in Aug 2026** (`0.5c-512mb` replacing `starter`). | `render.yaml` uses the current IDs, with the legacy names noted. |

---

## 9. Cost

| Resource | Prototype | Real users |
| --- | --- | --- |
| Static site | **$0** (always, CDN + TLS included) | $0 |
| Web service | **$0** free — *spins down, 750 hrs/month* | **$7/mo** (`0.5c-512mb`) |
| Postgres | **$0** — Neon free tier, outside Render | Neon free tier (paid tiers exist; not needed here) |
| Workspace plan | Hobby **$0** | Hobby $0 / Pro $25 (compliance features) |
| Email | Resend free: **100/day**, 3 domains | Resend Pro from $20/mo |
| App stores | **$0** — no store, no developer accounts | $0 |
| **Total** | **$0** | **~$7/month** |

Compare honestly: a React Native or Flutter app would add $99/year for the Apple Developer Program, a Mac (or an EAS subscription, [$19–199/mo](https://expo.dev/pricing)) for iOS builds, and review latency on every release.

---

## 10. Runbook

### Local development — no accounts, no installs

```bash
pnpm install
pnpm --filter @portal/api db:migrate     # creates apps/api/.pglite (Postgres 18 in WASM)
pnpm dev                                  # API :8787, app :5173
```

Sign in by requesting a code and reading it from the API log:

```
  ┌─ dev OTP ────────────────────────────────
  │  to:   you@example.com
  │  code: 588847
```

### Deploy

1. Push to a Git repo, then in Render: **New → Blueprint**, pick the repo. `render.yaml` creates all three resources.
2. After the first deploy, set the two values Render cannot know in advance:
   - `BETTER_AUTH_URL` = the API's public URL (`https://portal-api.onrender.com`)
   - `TRUSTED_ORIGINS` = the static site's URL (`https://portal-pwa.onrender.com`)
3. **Check the rewrite target.** `render.yaml` assumes the API is named `portal-api`. If it is not, update the `/api/*` rewrite destination on the static site.
4. Set `RESEND_API_KEY` and `MAIL_FROM` (verify the domain in Resend first — DKIM/SPF/DMARC), or leave them unset and read codes from the API logs.
5. On the first deploy that includes chess, confirm migration `0006_chess_profile.sql` ran and
   that `/utilities/chess` loads its frame. The static build filter includes
   `packages/chess-core/**`; a push that touches only that folder must still rebuild the PWA.
6. Smoke test, in order:
   ```bash
   curl https://<api>/api/health
   curl -X POST https://<site>/api/auth/email-otp/send-verification-otp \
        -H 'content-type: application/json' -d '{"email":"you@you.com","type":"sign-in"}'
   ```
   Then the real test: open the site on a phone, sign in, **Add to Home Screen**, and relaunch from the icon.

### Verification checklist before real users

- [ ] `/api/*` rewrite survives POST bodies and cookies (§4)
- [ ] Session survives an app relaunch and a browser restart
- [ ] Codes reject on the 4th attempt; resend is rate limited
- [ ] `BETTER_AUTH_SECRET` set, and boot fails in production without it
- [ ] Postgres moved off the 30-day free plan
- [ ] Web service moved off the free plan (cold starts)
- [ ] Lighthouse mobile: installable, and LCP under 2.5s on throttled 4G
- [ ] VoiceOver / TalkBack pass on the sign-in flow (the code input is a single labelled field)

---

## 11. When to leave this architecture

The PWA choice is reversible in one direction and expensive in the other. Pull the trigger on native if, and only if:

- **Push becomes load-bearing** for the product (not just nice-to-have).
- **Camera, Bluetooth, NFC, or background location** become core. (Camera *capture* still works in a browser; continuous access does not.)
- **Offline is a day-one requirement**, not a fallback, and iOS's storage eviction makes that impossible to guarantee.
- **Store distribution is the acquisition channel.**

The migration is unusually cheap here, and that is by design: Expo brings the same TypeScript, the same React components, and the same Hono API. `apps/pwa` would be moved onto Expo Router, calling the identical `/api/*` behind the identical auth. **Nothing on the server changes.** The decisions to keep from day one: types shared across the wire, auth owned in our own Postgres, and no browser-only assumptions in the data layer.

The other axis — leaving Render — is cheap too. It is a Node process, a Postgres connection string, and a static directory.

---

## 12. What is verified, and what is not

### Verified on a live Render deployment

Deployed 2026-11-18: static site `portal-pwa.onrender.com`, API
`portal-api-7i3v.onrender.com`, and originally a Render Postgres `portal-db` —
**since deleted**, the app now runs on Neon (branch `production`), because the
free database expires 30 days after creation and the move was made before it did.
Each item below was executed against the real URLs:

- **`/api/*` rewrite proxies correctly** — `POST` with a JSON body through the
  static site's origin returned `200 {"success":true}`; methods and bodies
  survive the proxy.
- **Session cookie is first-party** — set on `portal-pwa.onrender.com` as
  `__Secure-better-auth.session_token; HttpOnly; Secure; SameSite=Lax; Max-Age=7776000`.
  No CORS, no `SameSite=None`, no third-party-cookie exposure.
- **Email-code sign-in works end to end** — code read from the service logs,
  exchanged for a session, `/api/me` returned the user.
- **The auth gate holds** — `/api/notes` returns `401` without the cookie.
- **Data is in managed Postgres, not local** — the note and the session survived
  a **redeploy**, which wipes Render's ephemeral filesystem. This is the decisive
  test that `DATABASE_URL` was wired and boot migrations ran (`database schema up
  to date` in the logs). Re-run after the move to Neon: the same test, same
  result.
- **Cross-user isolation in production** — a second account saw an empty list,
  and `PATCH`/`DELETE` against the first user's note id both returned `404`.
- **Static-site behaviour** — SPA fallback serves the shell for deep paths;
  `/sw.js` is `no-cache`; `/assets/*` is `immutable`; the manifest is served as
  `application/manifest+json` (it needed a header rule to be installable).
- **Cold start, measured** — after 17 minutes idle, the first request took
  **26.5 s** (TCP connect 0.12 s, so the time is the instance waking, not the
  network). The next requests took 0.26–0.31 s. This is the concrete number
  behind "move the API to a paid instance": a first-time user signing in would
  wait half a minute for the screen that mails them a code.
- **9/9 integration tests** still pass locally against real Postgres (PGlite),
  and typecheck is clean across both packages.

### Chess trainer deployment (verified 2026-12-18)

The chess trainer was integrated as `/utilities/chess` and deployed through the same GitHub →
Render pipeline. Verified against the live URLs:

- `/chess.html` returns 200 and its hashed chess chunk, `/data/puzzles.json` (4,959,240 bytes) and
  `/engine/stockfish.wasm.js` all return 200.
- `/utilities/chess` returns the portal shell; a signed-out visit shows portal sign-in. A direct
  `/chess.html` also redirects to `/utilities/chess` and the portal sign-in.
- `/sw.js` is v45 after the Play best-move suggestion and lists `/chess.html` as a second document.
- The API's CORS preflight on `/api/chess/profile` now allows `PUT`; `/api/chess/profile` and
  `/api/chess/import` both return `401` without a session. The proxy rewrite and `/api/health`
  remain healthy.
- The production Neon database has `public.chess_profile`, so the boot migration ran.
- **Not yet verified live:** an authenticated import and generated personal puzzle, because that
  needs a real Resend code and there is no mailbox in this environment. The local API used the
  same provider endpoints and the local browser smoke ran the same Stockfish/UI path.

### Coach explanations deployment (verified 2026-12-18)

Commit `01186f1` added FR-7 and was deployed through the same pipeline. Verified live:

- `/api/config` reports `"explanation":{"mode":"llm","model":"deepseek-flash"}`, so the Render
  API has a provider key and is not in template mode. A direct `deepseek-flash` completion with
  `thinking: {"type":"disabled"}` returned the expected content.
- The new routes exist: unauthenticated `/api/chess/explain` and `/api/chess/profile` both return
  `401`; `/api/health` and the portal rewrite remain healthy.
- `/sw.js` is v29 at that deployment and the new hashed chess chunk is served.
- Production Neon contains `chess_explanation`, `chess_explanation_vote` and `chess_llm_usage`,
  so migration `0007_chess_explanations.sql` ran on boot.
- The authenticated live explanation was confirmed by the signed-in owner: the review showed
  **AI coach · cached** with a grounded explanation and votes. The owner also supplied screenshots
  of that state in Chrome.
- A first live explanation was rejected by the grounding check despite DeepSeek being called
  (`chess_llm_usage` showed two calls and no cached explanation). The validator treated prose
  square references such as "the rook on d8" as unnamed pawn moves. Commit `a34f0fa` accepts
  squares drawn from validated lines for bare-square references, strengthens the 2–4 sentence
  instruction, and reports the fallback reason (`invalid_answer`, `provider_error`, `budget`,
  `no_key`) plus a detail in the API response and review UI. The worker was bumped to v28.
- The explanation section now includes First / Previous / Next / Last controls (plus the current
  move and index) on the same board as the Solution tab, with worker v29. This makes the
  notation navigable for readers unfamiliar with SAN; a headless 512 dp browser check stepped
  0/6 → 1/6 → 6/6 → 5/6 against the explanation.

### Board accessibility pass (verified 2026-12-19)

- The board frame is now a single keyboard stop with an arrow-key square cursor, Enter/Space
  selection/activation and a live square/piece/state description. The help text is associated with
  the frame; the library's 19 draggable piece handles are removed from the tab order (pointer and
  touch drag still work).
- The existing SAN move field, square/piece screen-reader labels and TrainScreen move announcements
  remain. A headless 512 dp browser move selected the white rook on e6 with Enter, arrowed to e7
  and played Rxe7; the opponent reply followed.
- Contrast: light-theme `--gold` moved to #8a5d14 (4.88 on page, 5.65 on elevated, 4.69 on
  gold-soft); Forest board notation moved to white (4.54 on its dark square). Selected/hint states
  now add a white/black inner ring, legal-move and check markers use the same two-tone contrast,
  and the keyboard cursor is a white/black dashed ring. `a11y.spec.ts` automates the 4.5:1 check
  for every design-token pair and all four board themes.
- 111 chess PWA tests now pass (including the contrast and keyboard-navigation specs); worker v30.
- Follow-up: a miss later in a line returned `invalid_move` because the API applied the rejected
  move immediately after the setup. The attempt now stores `wrongFen` (the FEN before the miss) and
  the engine best line; old attempts derive the FEN from `movesPlayed`, and a wrong position that
  lies on the stored line reuses that continuation as its best line. The prompt is built at that
  position; the route accepts up to 64 PV plies. Verified in the browser with a Qc1 miss after
  Rxe7/Qb1+ (11-move best line, 21-move refutation). Worker v32. API errors now carry the server's
  human message rather than only the code.
- Review evaluation rail (v33): a 12px vertical Stockfish bar beside the board, review/Explore only
  and never while solving, placement is active or in a lesson. The player's colour is at the
  bottom; `evalView` converts with `scoreForColor`, maps with `1/(1+10^(-cp/400))`, clamps mates and
  labels with `formatScore`. `useEngineEval` uses the shared worker at depth 10, debounces 200ms,
  discards stale generations and caches by the four immutable FEN fields. The board-size measurement
  reserves the 18px rail+gap; the footer shows `Stockfish · you +10.1 d10` with `role=status`, while
  the rail is `aria-hidden` so the readout is the accessible value. A Board-tab Settings switch
  ("Show evaluation in review") defaults on. Browser-checked at 512/360 dp: the rail matched the
  462px board, the player side filled 99.7% for +10.1, no horizontal overflow, solving showed no
  rail and the setting-off path showed none.
- Eval-gutter stability (v35): the original implementation subtracted the rail from board width
  only when review opened, so the board visibly shrank and shifted. The 18px gutter is now reserved
  for every phase while the setting is on, with a subtle placeholder track during solving; the
  readout left the board footer for the review panel. At 512 dp the board measured 462px both
  before and after the solve, the bar stayed aligned, the 360px layout had no horizontal overflow,
  and disabling the setting removed slot, bar and readout. 121 chess PWA tests now pass.
- Board motion (v36): `.square-layer` transitions background-color, box-shadow and outline-color
  over 160–180ms, so the last-move source/destination tint fades to its final colour alongside the
  190ms piece slide; selection, hints and focus rings also settle rather than snap. The global
  `prefers-reduced-motion` rule reduces the computed durations to 0.01ms. Legal-move dots use
  `background-image` and are still instant. The destination square also gets a keyed 120ms
  `square-landing-pulse` (45% select tint fading out over the final tint); the checked king gets a
  keyed 550ms `square-check-pulse`, triggered once by the `checkSquare` transition rather than on
  every render.
- Explicit piece slide (v38): react-chessboard's inferred programmatic animation could skip
  up/left moves (explored Qc1-b2, Rxe7), and review step-through produced no slides. The library
  animation is disabled (`showAnimations: false`); the board updates immediately and wraps the
  target piece in a keyed 190ms `.piece-slide` that animates from the previous square, driven by
  the app's `lastMove` plus `getPositionUpdates`/`getPromotionUpdates` for castling and
  promotion. Manual drops set a skip so the already-dragged piece is not re-slid. The per-square
  `isolation` was removed and z-index layering moved to the pieces/pulses to keep a moving piece
  above neighbouring squares. Verified one 190ms slide for all six review steps (bishop f2-g3,
  knight b3-c1), Explore Qb2/Qc1 and bishop g3-e5/e5-g3, with the expected offsets. 121 chess
  PWA tests pass.
- Play Stockfish (v39): a fourth hash route (`#/play`) and PlayScreen run a full game from the
  standard position as White or Black against the shared Stockfish worker. Five profile-backed
  difficulty presets map to a UCI Skill Level and fixed depth. `StockfishEngine.chooseMove` sets
  the level, searches, and always restores Skill Level 20 in `finally`; `evaluate` also asserts 20
  before analysis so review eval and alternative checks stay full strength. The player's move can
  stop at a confirm step; Undo calls `game.undo()`, and Confirm releases the computer effect. Live
  evaluation is a separate optional profile setting, with the rail reserved beside the board and
  the readout at the top of the panel. Settings now has a Play tab, and difficulty/live-eval/
  confirm are persisted in the profile. After a completed player→computer pair, Take back undoes
  both plies; the opening computer move alone has no button, and the confirm-pending Undo still
  reverts only the unconfirmed player move. The TrainScreen review eval is disabled while the Play
  route is active, and the background import analyser is paused for Play. The board keeps its
  504px fitted width while awaiting confirmation and 486px with the 18px eval gutter; both 512
  and 360 dp were checked. 128 chess PWA tests now pass.
- Personal puzzle exact line (v41): personal puzzles are identified by the `personal` field on the
  Puzzle and skip the shared equally-winning alternate check. A different move goes straight to
  the reject/retry/miss path (consuming an attempt) instead of waiting on `checkAlternative`; a
  checkmate still solves. The wrong-move explanation uses the stored personal best line and the
  imported `evalBeforeCp`. A/B-verified with a KQ-vs-KR fixture: Kb1 solved the normal puzzle but
  in Personal mode showed "Not quite" with 2 of 3 attempts left. 129 chess PWA tests now pass.
- Incorrect-move cue (v42): `playIncorrect` is a descending square-wave minor second; the final
  `finishPuzzle("wrong")` path uses it while hint/time-out misses keep `playMiss`. The retry path
  sets `incorrectMove` for 700ms; `ChessBoard` adds the danger fill/ring to the from/to squares,
  renders an × over the destination, and appends "incorrect move" to the square description. The
  dock feedback turns danger-coloured. Browser-verified with a Personal Qxf6 that captures the
  f6 pawn: the pawn reappeared, h6/f6 flashed red, f6 showed ×, 2 of 3 attempts remained, and the
  cue cleared. 130 chess PWA tests now pass.
- Play board geometry (v43): Play now renders inside `.train-screen` (the 12px side padding the
  Train already had) and uses a compact 42px header. On phones the Play footer is 44px versus
  Train's 20px, so the Play dock is 200px versus 224px; the chrome sums stay equal and the board
  fit is identical. On desktop the Confirm/Undo/Retry/Take back actions move into the side panel
  so the footer is 20px like Train. Measured board rectangles: 310×310 at x34/y155 (360×780),
  462×462 at x34/y332 (512×1109) and 501×501 at x89/y108 (1000×700). At 1000×800 the size matches
  (594×594) with a 1px y offset from dock content. 130 chess PWA tests still pass.
- Eased evaluation rail (v44): `.eval-segment` heights transition over 700ms with
  `cubic-bezier(0.22, 1, 0.36, 1)`; the bar fades between loading/ready opacity over 200ms.
  `EvalBar` keeps a ref of the last ready win probability so a new position holds the previous
  rail height while the readout shows "…", then eases directly to the new score; it resets only
  when `solverColor` changes and Train also keys the bar by puzzle id. Trace at 360dp: review
  opened at 154/154 (50/50), reached 307/0.89 over ~700ms for +10.1; stepping back held
  307/307.09 while loading, then eased to 307.33/0.66 for +10.7. 131 chess PWA tests now pass.
- Play best-move suggestion (v45): with Live evaluation on, `bestMoveSuggestion` converts the
  engine's UCI best move to SAN for the player's turn and Play shows it in the panel (aria-live)
  while `ChessBoard` draws the library arrow in the theme hint colour and from/to hint rings.
  It is hidden when side to move is Stockfish, while the engine thinks, or while a pending move
  waits for Confirm. The option is labelled "Live evaluation & best move" in Play and Settings.
  Browser-verified at 360dp: start showed Best e4 with e2/e4 outline and arrow; pending showed
  none; after the reply Best d4; live evaluation off showed none. 135 chess PWA tests now pass.
- Explore either-side fix (v34): chess.js only generates or mutates moves for the side to move, so
  selecting the colour not to move left a piece selected with no targets. `exploreFenForSide`
  switches the FEN's active colour for that move and clears en passant; legal-target generation,
  click/drop moves, promotion requests and the promotion picker all use that position. At the final
  `r6k/pp2R2p/5p2/3p4/8/3P2b1/P1P3PP/2Q4K b - - 0 27` position, selecting White's queen c1 showed
  targets and Qb2 moved. The reviewed position/eval bar itself remains the stored FEN; each Explore
  move normalises the side again. 121 chess PWA tests now pass.
- Follow-up: the check marker used the same 34% disc as before and was mostly hidden by the king.
  It now uses the capturable-target ring geometry (`transparent 0–54%, white 56–64%, red 66–78%`),
  so the checked king is as obvious as a piece that can be taken. Worker v31.
- Not tested with a physical screen reader in this environment. The ARIA labels, live region,
  tab order and keyboard path were verified in Chromium DOM.

### Verified in a real browser for the two top menus and the collage maker

Checked with headless Chromium driven over the DevTools Protocol on a phone-sized
viewport (`412 × 860`), against the local stack (PGlite + Vite), signing in through the real
emailed-code flow — no mocks, no session injected:

- **The header is on every signed-in screen** — notes, games hub, a game, a game's board, the
  share hub and the collage maker all render both menus and `Log out`.
- **The menus contain what they should.** Games: `All games, Asteroids, Space Invaders, Tetris,
  Connect 4, Pac-Man, Snake`. Utilities: `Notes → /`, `Live share → /share`, `Collage maker →
  /utilities/collage`.
- **A game does not cover the menus.** The playfield's top edge measured exactly the header's
  bottom edge (47 px), and the header was still the element on top at the tap point.
- **The collage maker loads inside its frame** — `/collage.html` resolved, its canvas was
  present, and the portal header stayed above it.
- **The production build passes the port's own in-page checks** — `/collage.html?autotest=1` in
  the Vite build returned `ok: true` with 3 photos placed, a merge absorbed into a single tile
  with no seam pixel, framing, undo, a text box, and JPEG/PNG/4096 px exports.
- **322 unit tests pass** — 141 pre-existing, 5 for the two menus, and 176 ported from the
  Android app — and typecheck is clean.

**Still unverified**, and deliberately not claimed: real fingers on real glass (pinch, twist,
long-press), iOS Safari inside the iframe, and HEIC decoding. A synthetic pointer stream always
agrees with itself — that is the one class of check this device cannot provide.

### Verified in a real browser for Snake

The same harness (`dsh-drive/cdp.mjs`), same viewport and dpr 2.8, same real emailed-code
sign-in, against the local stack. It reads the canvas' pixels rather than trusting a screenshot,
so "the engine drew something" is a measurement:

- **The hub lists six games**, Snake among them, with its blurb and control line.
- **The field draws**: 1,500 accent-green pixels and 237 apple-red pixels on a 20×20 board whose
  grid, frame and pulsing apple are all visible in the screenshot; the per-frame pixel census
  changes between samples, so the loop is running.
- **Keyboard steering ends the run at the wall**, the game-over panel reports `LEVEL 1`, and the
  score saves: `Saved as SNK91 — rank #1`, then the board and the hub card both show it.
- **A touch tap on the d-pad turns the snake** (mint centroid moves down the board), which is the
  one control path the DOM cannot fake through `.click()`.
- **The board is not under the d-pad.** `.play-controls` is a 130 px overlay at the bottom of the
  playfield; the first screenshot showed the bottom two rows behind the buttons, which is why the
  engine now fits its field into the area above it (`CONTROLS_RESERVE`).
- **The live deployment serves it.** The static site's shell bundle carries the `snake` registry
  entry and references its lazy chunk; `/assets/Game-C6v5sK85.js` returns the game from the CDN;
  `/play/snake` resolves to the shell; `/sw.js` is v24; and `portal-api` is running this commit
  (checked through `GET /v1/services/{id}/deploys`, with `/api/health` answering `{"ok":true}`).

**Not claimed:** the signed-in flow *on the live site*. Production mail goes to the account
owner's inbox, which this machine cannot read, so the live check stops at "the right artifacts
are served and the right commit is running" — the interaction checks above ran against the same
code locally.

### Four things only a real deploy could reveal

1. **Service hostnames get a suffix.** `portal-api` was taken, so Render
   assigned `portal-api-7i3v.onrender.com`. A hardcoded rewrite destination —
   which is exactly what the blueprint had — would have 502'd every API call.
   The destination must be copied from the API's real URL after creation.
2. **`envVars` in `POST /v1/services` were silently ignored.** `BETTER_AUTH_SECRET`
   (`generateValue: true`), `NODE_ENV` and `RUN_MIGRATIONS_ON_BOOT` never landed,
   so the service booted without a signing key, threw on the first auth request,
   and died (502). Setting variables per key via
   `PUT /v1/services/{id}/env-vars/{key}` works. **Always list the env vars back
   and confirm they exist.**
3. **Env-var changes do not trigger a deploy.** They need an explicit
   `POST /v1/services/{id}/deploys`, otherwise the old build keeps running with
   the old environment.
4. **The manifest was served as `binary/octet-stream`**, which stops Chrome from
   offering installation. The body was valid JSON, so nothing local could catch
   it. Fixed with a `Content-Type: application/manifest+json` header rule; the
   fix is now in `render.yaml`.

### Leaving the platform's free database without losing data

> **Done.** The portal moved to Neon and `portal-db` was deleted on 2026-12-01, a
> fortnight before it would have expired. The notes below are the record of how the
> move was validated — worth keeping, because the same reasoning applies to any hosted
> Postgres with an expiry date.

Free Render Postgres expires 30 days after creation, offers **no backups**, and only
**one free database may exist per workspace** — so a "restore into a new trial database"
cannot work side by side, and repeating it monthly is a treadmill.

What is possible, established by testing rather than assumption:

| Question | Answer |
| --- | --- |
| Managed backup/export on free? | **No.** `POST /v1/postgres/{id}/export` → `400 {"message":"database is a free tier database"}` |
| External client connection? | **Yes, if allowlisted.** `ipAllowList: []` means internal-only, but the field is **writable on the free plan** via `PATCH /v1/postgres/{id}` with `[{"cidrBlock":"x.x.x.x/32","description":"…"}]`. Verified: connected over the external URL, read every table, then reverted to `[]` and confirmed the door was shut again |
| Is `pg_dump` needed? | **No.** For portal-sized data, a JSON dump of the tables is smaller and simpler, and the schema is reproducible from the committed migrations |
| Can it be restored later? | Only **before** expiry. The 14-day grace is for upgrading, not reading |

So the migration is: temporarily allowlist the client IP → `db:export` → revert → point
`DATABASE_URL` at a permanent database → let boot migrations build the schema → `db:import`.
Import into the same database as a round-trip test *first*: it runs in one transaction,
deletes and re-inserts, and verifies row counts, which proves the import path before it
matters. Keeping `BETTER_AUTH_SECRET` unchanged means imported `session` rows stay valid, so
users are not signed out by the move.

### The OOM kill, and what actually caused it

A free instance has **512 MB** and is restarted if it exceeds it. `portal-api` was
killed this way at **335 MB**. The cause was not the application — it was the
process wrapper around it, in two layers. Measured on the live service, Render's
own memory metric:

| Start command | RSS | Note |
| --- | --- | --- |
| `pnpm --filter @portal/api start` (→ `tsx`) | **335 MB** | esbuild resident for TypeScript |
| `pnpm --filter @portal/api start` (→ `node dist`) | **248 MB** | still a `pnpm` parent process |
| `node apps/api/dist/server.js` | **71–88 MB** | one process, nothing else |

Removing `tsx` helped (−87 MB). Removing the **`pnpm` wrapper** was the bigger
win (−160 MB): `pnpm run` keeps itself resident as the parent of the app, which
on a 0.1-CPU/512 MB instance is a quarter of the budget spent on a launcher.
Locally the same comparison measured 319 MB for the pnpm tree against 193 MB for
`node` alone, with boot time 8.9 s versus 5.6 s.

Two lessons worth keeping:

- **On small instances, the start command is part of the memory budget.** Prefer
  invoking the runtime directly (`node dist/server.js`) over a package-manager
  shim.
- **Instrument before guessing.** `process.memoryUsage()` disagreed with the
  container metric (91 MB versus 248 MB), and that gap was the tell: the app was
  fine and something *around* it was not. A five-minute RSS heartbeat makes that
  visible; without it, an OOM kill leaves no evidence at all.

The service now also sets `NODE_OPTIONS=--max-old-space-size=320`, so V8 collects
before the container limit kills the process.

### Email delivery, wired and verified

`RESEND_API_KEY` and `MAIL_FROM` are set on the service, and `GET /api/config`
reports `{"mailDelivery":"resend"}`. The sender started on Resend's shared test
address and now sends from `login@tempgps.com` on a domain verified in Resend
(SPF/DKIM/DMARC at Amazon Route 53), so arbitrary recipients receive codes. The
code is in the **subject line** (`Your sign-in code: 123456`) so it is readable
from a notification without opening the message. Delivery is confirmed from the
outside by `GET /api/config` → `lastDelivery: { ok: true }`; the client reads
that same outcome and refuses to claim an email was sent when it wasn't.

The client reads that same `/api/config` flag, so a deployment without email
credentials now says *"the code is in the server log"* instead of falsely
claiming an email was sent. That defect only surfaced by using the app.

> The key in use is **sending-only** (it cannot list domains) and the sender is
> Resend's shared test address, which delivers **only to the account owner**.
> Both are correct for verification and wrong for production.

### Still not verified

- **Visual rendering and interaction.** No browser exists on this device, so the
  CSS, safe-area behaviour and the code-input feel have never been seen. This
  remains the highest-risk gap. The Asteroids screens are in the same position:
  the engine is covered by headless simulation tests (positions stay finite
  across the wrap, rocks split, waves advance, the run ends and reports, pause
  freezes), but nothing has confirmed how the HUD, the touch controls or the
  overlays actually look or feel on a phone.
- **The game's frame rate on a low-end phone.** The simulation is cheap (no
  allocation inside the loop beyond particles and bullets), but a 60 fps canvas
  on a 0.1-CPU-class device is unmeasured.
- **Leaderboard trust.** A score is whatever the client says it is, bounded by
  validation only, as described in §6. Nobody has tried to game it.
- **Recipient inbox placement.** A verified domain now permits sending to any
  address, and Resend accepts the send (`lastDelivery.ok: true`), but a young
  domain on shared sending infrastructure can still be filed as spam by Gmail
  or Outlook. Inbox placement for arbitrary recipients has not been measured.
- **iOS specifics**: home-screen install, standalone chrome, storage eviction,
  and how the code-bearing subject line renders in the Mail app.
