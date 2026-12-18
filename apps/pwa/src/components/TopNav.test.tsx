/**
 * The navigation rules, as tests.
 *
 * The menu split is a product decision the user stated plainly — "Notes,
 * location share and collage maker under Utilities, the rest under Games" — and
 * it is the kind of decision that rots quietly: a sixth game ships, nobody adds
 * it to the menu, and the only way to find out is to open the app on a phone.
 * These checks fail instead.
 *
 * `renderToStaticMarkup` rather than a DOM: the menus and the log-out control
 * are static markup, and the interactions (open, close, dismiss) are exercised
 * by hand on a real screen where a browser also exists.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { ADMIN_ITEMS, TopNav, UTILITY_ITEMS, gameMenuItems, menuForPath } from "./TopNav";
import { games } from "../games/registry";

function renderNav({ isAdmin = false }: { isAdmin?: boolean } = {}): string {
  const client = new QueryClient();
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <TopNav isAdmin={isAdmin} />
    </QueryClientProvider>,
  );
}

describe("top menus", () => {
  it("puts the utilities under Utilities, in the order they are offered", () => {
    assert.deepEqual(
      UTILITY_ITEMS.map((item) => item.label),
      ["Notes", "Live share", "Chess tactics", "Collage maker", "Share portal"],
    );
    assert.deepEqual(
      UTILITY_ITEMS.map((item) => item.to),
      ["/", "/share", "/utilities/chess", "/utilities/collage", "/utilities/portal"],
    );
  });

  it("puts every game, and only games, under Games", () => {
    const items = gameMenuItems();
    assert.equal(items[0]?.label, "All games");
    assert.equal(items[0]?.to, "/play");

    // One row per registered game, in registry order, pointing at its URL.
    assert.deepEqual(
      items.slice(1).map((item) => item.to),
      games.map((game) => `/play/${game.slug}`),
    );
    assert.deepEqual(
      items.slice(1).map((item) => item.label),
      games.map((game) => game.title),
    );

    // Nothing that is a utility may appear in the games menu.
    for (const utility of UTILITY_ITEMS) {
      assert.ok(
        !items.some((item) => item.to === utility.to),
        `${utility.to} is a utility but shows under Games`,
      );
    }
  });

  it("knows which menu owns a path", () => {
    assert.equal(menuForPath("/play"), "games");
    assert.equal(menuForPath("/play/pacman"), "games");
    assert.equal(menuForPath("/play/pacman/scores"), "games");
    assert.equal(menuForPath("/"), "utilities");
    assert.equal(menuForPath("/share"), "utilities");
    assert.equal(menuForPath("/share/new"), "utilities");
    assert.equal(menuForPath("/utilities/chess"), "utilities");
    assert.equal(menuForPath("/utilities/collage"), "utilities");
    assert.equal(menuForPath("/join/abc"), null);
  });

  it("renders both menus and a log-out control", () => {
    const markup = renderNav();
    assert.match(markup, /Games menu/);
    assert.match(markup, /Utilities menu/);
    assert.match(markup, />Log out</);
    assert.match(markup, /aria-haspopup="menu"/);
    // Closed by default: nothing is expanded until the user opens it.
    assert.match(markup, /aria-expanded="false"/);
    assert.ok(!markup.includes('role="menuitem"'), "a menu panel rendered while closed");
  });

  it("hides the management menu from everyone who is not an admin", () => {
    const markup = renderNav();
    assert.ok(!markup.includes("Admin menu"), "a non-admin saw the Admin menu");
    assert.ok(!markup.includes("/admin/users"), "a non-admin saw a link to the admin screen");
  });

  it("shows the management menu to an admin, with the users screen in it", () => {
    const markup = renderNav({ isAdmin: true });
    assert.match(markup, /Admin menu/);
    // The item itself is in the panel, which only renders when opened; the menu
    // button and its label are what a closed nav must still advertise.
    assert.deepEqual(
      ADMIN_ITEMS.map((item) => [item.label, item.to]),
      [["Users", "/admin/users"]],
    );
  });

  it("owns the admin route", () => {
    assert.equal(menuForPath("/admin"), "admin");
    assert.equal(menuForPath("/admin/users"), "admin");
  });

  it("renders the portal brand as the way home", () => {
    const markup = renderNav();
    assert.match(markup, /aria-label="Portal home"/);
    assert.match(markup, /href="\/"/);
  });
});
