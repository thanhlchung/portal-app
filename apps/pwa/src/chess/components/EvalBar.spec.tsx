import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RawEngineScore } from "@chess/core";
import { EvalBar, EvalReadout } from "./EvalBar.tsx";

const whiteWinning: RawEngineScore = { sideToMove: "w", type: "cp", value: 200, depth: 10 };

describe("EvalBar", () => {
  it("keeps the player's colour at the bottom, from the player's perspective", () => {
    const whiteHtml = renderToStaticMarkup(
      <EvalBar evaluation={{ status: "ready", score: whiteWinning, depth: 10 }} solverColor="w" />,
    );
    expect(whiteHtml).toContain("is-white");
    expect(whiteHtml).toContain("is-black");
    const blackHtml = renderToStaticMarkup(
      <EvalBar evaluation={{ status: "ready", score: whiteWinning, depth: 10 }} solverColor="b" />,
    );
    expect(blackHtml).toContain("is-black");
  });

  it("shows a readable label and depth, and a loading/error state", () => {
    const readout = renderToStaticMarkup(
      <EvalReadout evaluation={{ status: "ready", score: whiteWinning, depth: 10 }} solverColor="b" />,
    );
    expect(readout).toContain("-2.0");
    expect(readout).toContain("d10");
    expect(readout).toContain('role="status"');
    expect(
      renderToStaticMarkup(<EvalReadout evaluation={{ status: "loading", score: null }} solverColor="w" />),
    ).toContain("…");
    expect(
      renderToStaticMarkup(<EvalReadout evaluation={{ status: "error", score: null }} solverColor="w" />),
    ).toContain("unavailable");
  });
});
