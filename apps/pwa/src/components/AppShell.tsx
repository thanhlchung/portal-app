import type { ReactNode } from "react";
import { useMe } from "../lib/me";
import { TopNav } from "./TopNav";

/**
 * The frame every signed-in screen sits in.
 *
 * The header is rendered here and nowhere else, which is what makes "the top
 * menus and log out are always visible" a structural fact rather than eight
 * screens each remembering to draw a nav bar. Screens render their own
 * `<main className="screen">` and nothing above it.
 *
 * The game screen is the exception that proves the rule: its shell is
 * `position: fixed` and full-bleed, so `--topnav-h` (set on `.app-header--nav`)
 * is what keeps the playfield below the header instead of behind it.
 */
export function AppShell({ children }: { children: ReactNode }) {
  // The admin flag is the server's answer, asked once per session and cached.
  const me = useMe();
  return (
    <div className="app">
      <TopNav isAdmin={me.data?.isAdmin ?? false} />
      {children}
    </div>
  );
}
