import { useRef } from "react";
import type { Color } from "@chess/core";
import { evalView } from "../lib/evalBar";
import type { EngineEvalState } from "../lib/useEngineEval";

interface EvalBarProps {
  evaluation: EngineEvalState;
  solverColor: Color;
}

/**
 * Vertical review-only evaluation rail. The player's side is always at the
 * bottom, matching the board orientation. The visible readout is the accessible
 * representation; the rail itself is decorative and hidden from assistive tech.
 */
export function EvalBar({ evaluation, solverColor }: EvalBarProps) {
  const view = evaluation.status === "ready" && evaluation.score ? evalView(evaluation.score, solverColor) : null;
  // Keep the last rendered height while a new position is being searched so
  // the rail eases from the previous evaluation instead of jumping to 50%.
  // The readout still shows "…" until the new value is ready; reset only when
  // the player's colour (and so the bottom of the rail) flips.
  const lastProbability = useRef(0.5);
  const lastSolverColor = useRef(solverColor);
  if (lastSolverColor.current !== solverColor) {
    lastSolverColor.current = solverColor;
    lastProbability.current = 0.5;
  }
  if (view) lastProbability.current = view.winProbability;
  const probability = view ? view.winProbability : lastProbability.current;
  const playerClass = solverColor === "w" ? "is-white" : "is-black";
  const opponentClass = solverColor === "w" ? "is-black" : "is-white";
  return (
    <div className={`eval-rail is-${evaluation.status}`} aria-hidden="true">
      <div className="eval-bar">
        <span className={`eval-segment ${opponentClass}`} style={{ height: `${(1 - probability) * 100}%` }} />
        <span className={`eval-segment ${playerClass}`} style={{ height: `${probability * 100}%` }} />
      </div>
    </div>
  );
}

/** Visible score/depth readout; announces settled engine values politely. */
export function EvalReadout({ evaluation, solverColor }: EvalBarProps) {
  const view = evaluation.status === "ready" && evaluation.score ? evalView(evaluation.score, solverColor) : null;
  return (
    <span className="eval-readout" role="status" aria-live="polite" aria-atomic="true">
      <span className="eyebrow">Stockfish · you</span>
      {view ? (
        <>
          <strong>{view.label}</strong>
          <span className="eval-depth">d{evaluation.depth ?? 0}</span>
        </>
      ) : evaluation.status === "error" ? (
        <span>unavailable</span>
      ) : (
        <span>…</span>
      )}
    </span>
  );
}
