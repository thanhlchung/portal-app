import { describe, expect, it } from "vitest";
import { freshRating, updateRating, type RatingState } from "./index.ts";

describe("Glicko-2", () => {
  it("matches the worked example in Glickman's paper", () => {
    const player: RatingState = { rating: 1500, deviation: 200, volatility: 0.06 };
    const after = updateRating(player, [
      { opponentRating: 1400, opponentDeviation: 30, score: 1 },
      { opponentRating: 1550, opponentDeviation: 100, score: 0 },
      { opponentRating: 1700, opponentDeviation: 300, score: 0 },
    ]);
    expect(after.rating).toBeCloseTo(1464.06, 1);
    expect(after.deviation).toBeCloseTo(151.52, 1);
    expect(after.volatility).toBeCloseTo(0.05999, 4);
  });

  it("raises the rating after a win and lowers it after a loss", () => {
    const player = freshRating();
    const win = updateRating(player, [
      { opponentRating: player.rating, opponentDeviation: 80, score: 1 },
    ]);
    const loss = updateRating(player, [
      { opponentRating: player.rating, opponentDeviation: 80, score: 0 },
    ]);
    expect(win.rating).toBeGreaterThan(player.rating);
    expect(loss.rating).toBeLessThan(player.rating);
    expect(win.deviation).toBeLessThan(player.deviation);
    expect(loss.deviation).toBeLessThan(player.deviation);
  });

  it("shrinks the deviation faster against a more certain opponent", () => {
    const player = freshRating();
    const certain = updateRating(player, [
      { opponentRating: 1300, opponentDeviation: 30, score: 1 },
    ]);
    const uncertain = updateRating(player, [
      { opponentRating: 1300, opponentDeviation: 300, score: 1 },
    ]);
    expect(certain.deviation).toBeLessThan(uncertain.deviation);
  });

  it("returns the same state when there are no results", () => {
    const player = freshRating();
    expect(updateRating(player, [])).toEqual(player);
  });
});
