import { useEffect, type MouseEvent } from "react";
import { authClient } from "../lib/auth-client";
import { AnalysisRunner } from "./components/AnalysisRunner";
import { BrandTile, IconChart, IconPlay, IconSliders, IconTarget } from "./components/Icons";
import { PortalBridge } from "./components/PortalBridge";
import { pathForRoute, useRouter, type Route } from "./lib/router";
import { PlayScreen } from "./screens/PlayScreen";
import { ProgressScreen } from "./screens/ProgressScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { TrainScreen } from "./screens/TrainScreen";

const NAV_ITEMS: Array<{ route: Route; label: string; icon: typeof IconTarget }> = [
  { route: "train", label: "Train", icon: IconTarget },
  { route: "play", label: "Play", icon: IconPlay },
  { route: "progress", label: "Progress", icon: IconChart },
  { route: "settings", label: "Settings", icon: IconSliders },
];

function handleNavClick(event: MouseEvent<HTMLAnchorElement>, go: () => void): void {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  event.preventDefault();
  go();
}

/**
 * The chess document is only shown to a signed-in portal account. The portal
 * route itself is already behind its auth gate; this guard covers direct opens
 * of `/chess.html` and preserves the one-account rule at the document boundary.
 */
function PortalTitle() {
  return (
    <div className="chess-gate">
      <p className="chess-gate-title">Portal sign-in required</p>
      <p className="chess-gate-copy">Opening the portal so you can sign in…</p>
    </div>
  );
}

export default function App() {
  const session = authClient.useSession();

  useEffect(() => {
    if (session.isPending || session.data?.user) return;
    // Embedded: the portal shell owns the sign-in screen; do not navigate the
    // frame to a route that only the top-level portal can render.
    if (window.top === window) window.location.replace("/utilities/chess");
  }, [session.data?.user, session.isPending]);

  if (session.isPending) return <PortalTitle />;
  if (!session.data?.user) return <PortalTitle />;
  return <ChessApp />;
}

function ChessApp() {
  const { route, navigate } = useRouter();

  useEffect(() => {
    const canonical = pathForRoute(route);
    if (window.location.hash !== canonical) {
      window.history.replaceState({}, "", canonical);
    }
    document.title =
      route === "train"
        ? "Chess Tactics · Portal"
        : `${
            route === "play" ? "Play" : route === "progress" ? "Progress" : "Settings"
          } · Chess Tactics · Portal`;
  }, [route]);

  const onTrain = route === "train";
  const onPlay = route === "play";

  return (
    <div className="app">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="app-header">
        <div className="header-inner">
          <a
            className="brand"
            href={pathForRoute("train")}
            onClick={(event) => handleNavClick(event, () => navigate("train"))}
          >
            <BrandTile />
            <span className="brand-name">Chess Tactics</span>
          </a>
          <nav className="top-nav" aria-label="Primary">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = route === item.route;
              return (
                <a
                  key={item.route}
                  href={pathForRoute(item.route)}
                  aria-current={active ? "page" : undefined}
                  aria-label={item.label}
                  title={item.label}
                  className={`nav-link ${active ? "is-active" : ""}`}
                  onClick={(event) => handleNavClick(event, () => navigate(item.route))}
                >
                  <Icon />
                  <span className="nav-label">{item.label}</span>
                </a>
              );
            })}
          </nav>
        </div>
      </header>

      <main id="main" className="app-main" tabIndex={-1}>
        <div className="screen-wrap" hidden={!onTrain}>
          <TrainScreen active={onTrain} />
        </div>
        <div className="screen-wrap" hidden={!onPlay}>
          <PlayScreen active={onPlay} />
        </div>
        <div className="screen-wrap" hidden={route !== "progress"}>
          <ProgressScreen onGoToTrain={() => navigate("train")} />
        </div>
        <div className="screen-wrap" hidden={route !== "settings"}>
          <SettingsScreen />
        </div>
      </main>

      <PortalBridge />
      <AnalysisRunner paused={route === "train" || route === "play"} />
    </div>
  );
}
