import { useCallback, useEffect, useState } from "react";

export type Route = "train" | "play" | "progress" | "settings";

export const ROUTES: readonly Route[] = ["train", "play", "progress", "settings"];

/**
 * The chess app is a second document embedded in the portal (like the collage
 * maker). Path routes would change the iframe URL to `/progress`, which the
 * portal's SPA rewrite serves as the portal's own index.html on reload. Hash
 * routes keep the document stable at `/chess.html#/progress` and still give the
 * back button and deep links real meaning inside the frame.
 */
export function routeFromLocation(hash: string = window.location.hash): Route {
  if (hash === "#/play" || hash.startsWith("#/play/")) return "play";
  if (hash === "#/progress" || hash.startsWith("#/progress/")) return "progress";
  if (hash === "#/settings" || hash.startsWith("#/settings/")) return "settings";
  return "train";
}

export function pathForRoute(route: Route): string {
  return `#/${route}`;
}

export interface RouterApi {
  route: Route;
  navigate: (route: Route) => void;
}

export function useRouter(): RouterApi {
  const [route, setRoute] = useState<Route>(() => routeFromLocation());

  useEffect(() => {
    const onPop = (): void => setRoute(routeFromLocation());
    window.addEventListener("popstate", onPop);
    window.addEventListener("hashchange", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("hashchange", onPop);
    };
  }, []);

  const navigate = useCallback((next: Route) => {
    const path = pathForRoute(next);
    if (window.location.hash !== path) {
      window.history.pushState({}, "", path);
    }
    setRoute(next);
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  return { route, navigate };
}
