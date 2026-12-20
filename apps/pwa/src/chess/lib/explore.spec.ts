import { describe, expect, it } from "vitest";
import { legalTargets } from "@chess/core";
import { exploreFenForSide } from "./explore.ts";

const FINAL = "r6k/pp2R2p/5p2/3p4/8/3P2b1/P1P3PP/2Q4K b - - 0 27";

describe("exploreFenForSide", () => {
  it("keeps the position and side when the selected piece is already to move", () => {
    expect(exploreFenForSide(FINAL, "b")).toBe(FINAL);
  });

  it("lets the other colour move, as Explore promises", () => {
    expect(legalTargets(FINAL, "c1")).toEqual([]);
    const whiteToMove = exploreFenForSide(FINAL, "w");
    expect(whiteToMove.split(" ")[1]).toBe("w");
    expect(legalTargets(whiteToMove, "c1").length).toBeGreaterThan(0);
    expect(whiteToMove.split(" ")[3]).toBe("-");
  });

  it("handles en passant by clearing it when the side changes", () => {
    const ep = "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2";
    expect(exploreFenForSide(ep, "b").split(" ")[3]).toBe("-");
  });
});
