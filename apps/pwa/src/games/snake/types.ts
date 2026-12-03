import type { ArcadeEvents, GamePhase, GameResult } from "../shared/types";

/**
 * Snake's side of the engine contract: a score, a level, the length of the
 * snake, and four directions of input.
 *
 * The input is a *request*, not a held state — pressing a direction says where
 * the snake should turn at the next step and it keeps going until then. That is
 * why `setInput` acts on the press and ignores the release.
 */

export type { GamePhase, GameResult };

export type Direction = "up" | "left" | "down" | "right";

export type ControlName = Direction;

export interface HudState {
  score: number;
  level: number;
  /** Cells in the snake, so the player can see it growing. */
  length: number;
}

export type GameEvents = ArcadeEvents<HudState, GameResult>;
