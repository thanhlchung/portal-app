import type { RatingState } from "./types.ts";

/**
 * Glicko-2, as published by Mark Glickman.
 *
 * Each puzzle is a rated opponent carrying the rating and rating deviation
 * stored in the Lichess database. We only update the player's rating; the
 * puzzle's database rating stays fixed, which is what lets a puzzle be reused
 * by another player (or by the same player after the repeat window).
 */

export const GLICKO2_SCALE = 173.7178;
export const DEFAULT_TAU = 0.5;

export const INITIAL_RATING = 1300;
export const INITIAL_RATING_DEVIATION = 350;
export const INITIAL_VOLATILITY = 0.06;

export interface GlickoResult {
  opponentRating: number;
  opponentDeviation: number;
  /** 1 = player won, 0.5 = draw, 0 = player lost. */
  score: 0 | 0.5 | 1;
}

export function freshRating(): RatingState {
  return {
    rating: INITIAL_RATING,
    deviation: INITIAL_RATING_DEVIATION,
    volatility: INITIAL_VOLATILITY,
  };
}

function g(phi: number): number {
  return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
}

/**
 * One rating period containing one or more results. Glicko-2 normally updates
 * a batch of games together; the trainer uses a batch of one so the rating
 * reacts on every attempt.
 */
export function updateRating(
  state: RatingState,
  results: readonly GlickoResult[],
  tau: number = DEFAULT_TAU,
): RatingState {
  if (results.length === 0) return state;

  const mu = (state.rating - 1500) / GLICKO2_SCALE;
  const phi = state.deviation / GLICKO2_SCALE;
  const sigma = state.volatility;

  let vInverse = 0;
  let deltaSum = 0;
  for (const result of results) {
    const opponentMu = (result.opponentRating - 1500) / GLICKO2_SCALE;
    const opponentPhi = Math.max(result.opponentDeviation, 1) / GLICKO2_SCALE;
    const gPhi = g(opponentPhi);
    const e = 1 / (1 + Math.exp(-gPhi * (mu - opponentMu)));
    vInverse += gPhi * gPhi * e * (1 - e);
    deltaSum += gPhi * (result.score - e);
  }

  const v = 1 / vInverse;
  const delta = v * deltaSum;

  // Solve for the new volatility with the Illinois variant of regula falsi.
  const alpha = Math.log(sigma * sigma);
  const tauSquared = tau * tau;
  const f = (x: number): number => {
    const ex = Math.exp(x);
    const denominator = 2 * (phi * phi + v + ex) * (phi * phi + v + ex);
    return (ex * (delta * delta - phi * phi - v - ex)) / denominator - (x - alpha) / tauSquared;
  };

  const epsilon = 0.000001;
  let a = alpha;
  let b: number;
  if (delta * delta > phi * phi + v) {
    b = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(alpha - k * tau) < 0) k += 1;
    b = alpha - k * tau;
  }

  let fA = f(a);
  let fB = f(b);
  while (Math.abs(b - a) > epsilon) {
    const c = a + ((a - b) * fA) / (fB - fA);
    const fC = f(c);
    if (fC * fB <= 0) {
      a = b;
      fA = fB;
    } else {
      fA /= 2;
    }
    b = c;
    fB = fC;
  }

  const sigmaPrime = Math.exp(a / 2);
  const phiStar = Math.sqrt(phi * phi + sigmaPrime * sigmaPrime);
  const phiPrime = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muPrime = mu + phiPrime * phiPrime * deltaSum;

  return {
    rating: muPrime * GLICKO2_SCALE + 1500,
    deviation: phiPrime * GLICKO2_SCALE,
    volatility: sigmaPrime,
  };
}

/** Clamp a puzzle's Lichess rating deviation to a sane Glicko-2 opponent. */
export function puzzleResult(
  puzzle: { rating: number; ratingDeviation: number },
  score: 0 | 0.5 | 1,
): GlickoResult {
  return {
    opponentRating: puzzle.rating,
    opponentDeviation: Math.min(350, Math.max(30, puzzle.ratingDeviation)),
    score,
  };
}
