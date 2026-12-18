import { Suspense } from "react";
import { AppShell } from "./components/AppShell";
import { ViewportDiag } from "./components/ViewportDiag";
import { WakeNotice } from "./components/WakeNotice";
import { DEFAULT_GAME, findGame, type GameMeta } from "./games/registry";
import { authClient } from "./lib/auth-client";
import { matchPath, usePath } from "./lib/router";
import ActiveShareScreen from "./screens/ActiveShareScreen";
import AdminUsersScreen from "./screens/AdminUsersScreen";
import ChessScreen from "./screens/ChessScreen";
import CollageScreen from "./screens/CollageScreen";
import GameScoresScreen from "./screens/GameScoresScreen";
import GamesLauncher, { RedirectTo } from "./screens/GamesLauncher";
import JoinShareScreen from "./screens/JoinShareScreen";
import NewShareScreen from "./screens/NewShareScreen";
import NotesScreen from "./screens/NotesScreen";
import PortalLinkScreen from "./screens/PortalLinkScreen";
import NotFoundScreen from "./screens/NotFoundScreen";
import ShareHubScreen from "./screens/ShareHubScreen";
import SignInScreen from "./screens/SignInScreen";

/**
 * Route table. Every screen except sign-in needs a session, so the gate lives
 * here rather than in each screen — a new route cannot accidentally ship
 * unauthenticated, matching how the API's own middleware works.
 *
 *   /                       notes                    (Utilities)
 *   /utilities/chess        chess trainer            (Utilities)
 *   /utilities/collage      collage maker            (Utilities)
 *   /share                  live shares hub          (Utilities)
 *   /share/new              start a share
 *   /share/<id>             one share (active or ended)
 *   /join/<token>           single-use invite link
 *   /play                   games hub                (Games)
 *   /play/<slug>            that game
 *   /play/<slug>/scores     that game's board
 *   /scores                 legacy → default game's board
 *
 * Two rules hold the navigation together:
 *
 * 1. **Every signed-in screen is inside `AppShell`**, which renders the two top
 *    menus and the log-out button. A screen therefore renders its own
 *    `<main className="screen">` and nothing above it; a route that forgets the
 *    shell would visibly lose the menus, so there is nowhere to put one.
 * 2. **The menu contents live in `TopNav.tsx`** (`UTILITY_ITEMS`, `gameMenuItems`),
 *    not here: Games lists every registry entry, Utilities lists notes, live
 *    share, the chess trainer and the collage maker.
 *
 * Unknown *games* are reported as such; unknown other paths fall back to notes,
 * so an old bookmark or a stale link still lands somewhere useful.
 */
export default function App() {
  const { data: session, isPending } = authClient.useSession();
  const path = usePath();
  // `?diag=1` renders a viewport readout above everything (see ViewportDiag).
  const routes = renderRoutes({ session, isPending, path });
  return (
    <>
      {/* Above the routes: a cold start lands on whichever screen is first, and on
          sign-in that is not inside AppShell. */}
      <WakeNotice />
      {routes}
      <ViewportDiag />
    </>
  );
}

function renderRoutes({
  session,
  isPending,
  path,
}: {
  session: ReturnType<typeof authClient.useSession>["data"];
  isPending: boolean;
  path: string;
}) {

  // First paint after a cold launch: show the shell, not a spinner, so the app
  // never appears to flash or stall while the session is confirmed.
  if (isPending) {
    return (
      <AppShell>
        <main className="screen">
          <div className="skeleton-stack" aria-hidden="true">
            <div className="skeleton skeleton-title" />
            <div className="skeleton skeleton-row" />
            <div className="skeleton skeleton-row" />
          </div>
        </main>
      </AppShell>
    );
  }

  // Sign-in is the one screen with no nav: there is no session to leave, and a
  // menu that navigates to a gate is a dead end. It keeps its own bare header.
  if (!session) return <SignInScreen />;

  // The invite link must be readable before and after sign-in: while signed
  // out, the sign-in screen renders and this path is preserved.
  const joinMatch = matchPath("/join/:token", path);
  if (joinMatch?.token) {
    return (
      <AppShell>
        <JoinShareScreen token={joinMatch.token} />
      </AppShell>
    );
  }

  // `/share/new` is checked before `/share/:id`, which would otherwise match it.
  if (path === "/share") {
    return (
      <AppShell>
        <ShareHubScreen user={session.user} />
      </AppShell>
    );
  }
  if (path === "/share/new") {
    return (
      <AppShell>
        <NewShareScreen />
      </AppShell>
    );
  }
  const shareMatch = matchPath("/share/:id", path);
  if (shareMatch?.id) {
    return (
      <AppShell>
        <ActiveShareScreen shareId={shareMatch.id} />
      </AppShell>
    );
  }

  // Management. The screen renders whatever the API allows; a non-admin gets the
  // API's 404 and an honest "not available" rather than a client-side guard that
  // could drift from the server's rule.
  if (path === "/admin" || path === "/admin/users") {
    return (
      <AppShell>
        <AdminUsersScreen />
      </AppShell>
    );
  }

  if (path === "/utilities/portal") {
    return (
      <AppShell>
        <PortalLinkScreen />
      </AppShell>
    );
  }

  if (path === "/utilities/collage") {
    return (
      <AppShell>
        <CollageScreen />
      </AppShell>
    );
  }

  if (path === "/utilities/chess") {
    return (
      <AppShell>
        <ChessScreen />
      </AppShell>
    );
  }

  // Checked before /play/:slug: both match `/play/x/scores`, but only this one
  // is the correct reading of it.
  const boardMatch = matchPath("/play/:slug/scores", path);
  if (boardMatch?.slug) {
    const game = findGame(boardMatch.slug);
    return (
      <AppShell>
        {game ? <GameScoresScreen game={game} /> : <NotFoundScreen slug={boardMatch.slug} />}
      </AppShell>
    );
  }

  const playMatch = matchPath("/play/:slug", path);
  if (playMatch?.slug) {
    const game = findGame(playMatch.slug);
    return (
      <AppShell>
        {game ? <GameRoute game={game} user={session.user} /> : <NotFoundScreen slug={playMatch.slug} />}
      </AppShell>
    );
  }

  if (path === "/play") {
    return (
      <AppShell>
        <GamesLauncher />
      </AppShell>
    );
  }
  if (path === "/scores") {
    return (
      <AppShell>
        <RedirectTo to={`/play/${DEFAULT_GAME}/scores`} />
      </AppShell>
    );
  }

  return (
    <AppShell>
      <NotesScreen user={session.user} />
    </AppShell>
  );
}

/** Each game is a lazy chunk; keep the wait dark rather than showing a form. */
function GameRoute({ game, user }: { game: GameMeta; user: { id: string; email: string; name: string } }) {
  const Game = game.Component;
  return (
    <Suspense
      fallback={
        <div className="play play--pending">
          <div className="play-loading" role="status">
            Loading {game.title}…
          </div>
        </div>
      }
    >
      <Game user={user} game={game} />
    </Suspense>
  );
}
