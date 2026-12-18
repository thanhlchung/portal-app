import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { games } from "../games/registry";
import { authClient } from "../lib/auth-client";
import { linkProps, usePath } from "../lib/router";

/**
 * The portal's one header: two top-level menus and a way out.
 *
 * It is rendered by `AppShell` for **every** signed-in screen, so the menus and
 * the log-out control are always on screen — including on the full-bleed game
 * screen, which is why the arcade shell is offset below it in CSS rather than
 * drawing over it.
 *
 * The split is a product rule, not an implementation detail, so it lives here as
 * data and is asserted in `TopNav.test.tsx`:
 *
 *   Games      every game, plus the hub
 *   Utilities  notes, live location share, chess tactics and the collage maker
 */

export type TopMenuId = "games" | "utilities" | "admin";

export interface TopMenuItem {
  /** What the row says. */
  label: string;
  /** Where it goes. */
  to: string;
  /** One line of context, shown under the label. */
  hint?: string;
}

/**
 * Everything that is not a game.
 *
 * Notes is `/` — the portal's original screen — so it is listed first and reads
 * as the home of the Utilities menu rather than a separate top-level entry.
 */
export const UTILITY_ITEMS: readonly TopMenuItem[] = [
  { label: "Notes", to: "/", hint: "Short notes, kept per account" },
  { label: "Live share", to: "/share", hint: "Share your location for a set time" },
  {
    label: "Chess tactics",
    to: "/utilities/chess",
    hint: "Themed puzzles, rating and spaced review",
  },
  {
    label: "Collage maker",
    to: "/utilities/collage",
    hint: "Photos into a grid, then export",
  },
  {
    label: "Share portal",
    to: "/utilities/portal",
    hint: "Link and QR code for this address",
  },
];

/** Every game, plus the hub, in registry order. */
export function gameMenuItems(): TopMenuItem[] {
  return [
    { label: "All games", to: "/play", hint: "Scores, records and the full list" },
    ...games.map((game) => ({ label: game.title, to: `/play/${game.slug}`, hint: game.blurb })),
  ];
}

/** Which top-level menu owns a path. Unknown paths belong to no menu. */
export function menuForPath(path: string): TopMenuId | null {
  if (path === "/play" || path.startsWith("/play/")) return "games";
  if (path === "/admin" || path.startsWith("/admin/")) return "admin";
  if (path === "/" || path === "/scores" || path === "/share" || path.startsWith("/share/")) {
    return "utilities";
  }
  if (path.startsWith("/utilities")) return "utilities";
  return null;
}

/**
 * The management menu, shown only to an admin.
 *
 * `isAdmin` comes from `/api/me`, so the item and the 404 that guards
 * `/admin/users` cannot disagree. It is a third top-level menu rather than an
 * entry under Utilities: it is not a utility, and hiding it from everyone else is
 * exactly the point.
 */
export const ADMIN_ITEMS: readonly TopMenuItem[] = [
  { label: "Users", to: "/admin/users", hint: "Who has used the portal, and when" },
];

export function TopNav({ isAdmin = false }: { isAdmin?: boolean }) {
  const path = usePath();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<TopMenuId | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const active = menuForPath(path);

  // Publish this bar's real height, so the fixed, full-bleed game shell can
  // start below it. A `ResizeObserver` rather than a one-off measurement: the
  // height changes with the notch inset (landscape), a longer label, and the
  // font scaling a phone applies at large text sizes.
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const publish = () => {
      const height = Math.round(header.getBoundingClientRect().height);
      if (height > 0) document.documentElement.style.setProperty("--topnav-h", `${height}px`);
    };
    publish();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(publish) : null;
    observer?.observe(header);
    return () => observer?.disconnect();
  }, []);

  // A route change means the menu did its job. Without this, following a game
  // link leaves the panel open over the new screen.
  useEffect(() => {
    setOpen(null);
  }, [path]);

  // Escape closes; a touch anywhere else closes. `pointerdown` rather than
  // `click` so the panel is gone before the tapped element handles the event.
  useEffect(() => {
    if (open === null) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!navRef.current?.contains(event.target as Node)) setOpen(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <header className="app-header app-header--nav" ref={headerRef}>
      <a className="brand brand--link" {...linkProps("/")} aria-label="Portal home">
        <span className="brand-mark" aria-hidden="true" />
        <span className="brand-name">Portal</span>
      </a>

      <nav className="top-nav" aria-label="Sections" ref={navRef}>
        <TopMenu
          id="games"
          label="Games"
          items={gameMenuItems()}
          isActive={active === "games"}
          open={open === "games"}
          onToggle={() => setOpen((current) => (current === "games" ? null : "games"))}
          onDismiss={() => setOpen(null)}
        />
        <TopMenu
          id="utilities"
          label="Utilities"
          items={UTILITY_ITEMS}
          isActive={active === "utilities"}
          open={open === "utilities"}
          onToggle={() => setOpen((current) => (current === "utilities" ? null : "utilities"))}
          onDismiss={() => setOpen(null)}
        />
        {isAdmin ? (
          <TopMenu
            id="admin"
            label="Admin"
            items={ADMIN_ITEMS}
            isActive={active === "admin"}
            open={open === "admin"}
            onToggle={() => setOpen((current) => (current === "admin" ? null : "admin"))}
            onDismiss={() => setOpen(null)}
          />
        ) : null}
      </nav>

      <button
        className="top-nav-signout"
        type="button"
        onClick={async () => {
          await authClient.signOut();
          // The cache holds this account's notes, boards and chess document;
          // clearing it is what stops the next person to sign in on this phone
          // from seeing them. The chess document lives in localStorage outside
          // the query cache, so clear its prefix explicitly.
          queryClient.clear();
          try {
            for (const key of Object.keys(localStorage)) {
              if (key.startsWith("chess-tactics:")) localStorage.removeItem(key);
            }
          } catch {
            // Storage can be unavailable; the in-memory view is already gone.
          }
        }}
      >
        Log out
      </button>
    </header>
  );
}

function TopMenu({
  id,
  label,
  items,
  isActive,
  open,
  onToggle,
  onDismiss,
}: {
  id: TopMenuId;
  label: string;
  items: readonly TopMenuItem[];
  isActive: boolean;
  open: boolean;
  onToggle: () => void;
  onDismiss: () => void;
}) {
  const panelId = useId();
  return (
    <div className={`top-menu${open ? " is-open" : ""}`}>
      <button
        className={`top-menu-button${isActive ? " is-active" : ""}`}
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={open ? panelId : undefined}
        // The label alone is not enough for a screen reader: "Games" could be a
        // link to a games page as easily as a menu that opens.
        aria-label={`${label} menu`}
        onClick={onToggle}
        data-menu={id}
      >
        {label}
        <svg
          className="top-menu-chevron"
          viewBox="0 0 24 24"
          width="14"
          height="14"
          aria-hidden="true"
        >
          <path
            d="M6 9l6 6 6-6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open ? (
        <div className="top-menu-panel" id={panelId} role="menu" aria-label={label}>
          {items.map((item) => (
            <a
              key={item.to}
              className="top-menu-item"
              role="menuitem"
              {...linkProps(item.to)}
              onClick={onDismiss}
            >
              <span className="top-menu-item-label">{item.label}</span>
              {item.hint ? <span className="top-menu-item-hint">{item.hint}</span> : null}
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}
