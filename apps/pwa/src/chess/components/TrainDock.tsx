import { useState, type FormEvent } from "react";
import { getTheme, type ReviewStep, type ThemeId } from "@chess/core";
import { deriveWrongFen } from "../lib/wrongPosition";
import type { EngineEvalState } from "../lib/useEngineEval";
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconLightbulb,
  IconSkipBack,
  IconSkipForward,
  IconX,
} from "./Icons";
import { Tabs, type TabItem } from "./Tabs";
import { ExplanationPanel } from "./ExplanationPanel";
import { EvalReadout } from "./EvalBar";
import {
  PLACEMENT_TOTAL,
  type Attempt,
  type AttemptMode,
  type Profile,
} from "../lib/profile";
import {
  formatDuration,
  formatEvalCp,
  formatRating,
  formatRatingDelta,
  formatShortDate,
} from "../lib/format";

interface SolveDockProps {
  canInteract: boolean;
  checking: boolean;
  attemptsAllowed: number;
  attemptsUsed: number;
  feedback: string | null;
  hintButtonLabel: string;
  hintLevel: number;
  hintText: string | null;
  moveEntry: string;
  moveEntryError: string | null;
  placementIndex: number | null;
  runMode: AttemptMode;
  onHint: () => void;
  onMoveEntryChange: (value: string) => void;
  onMoveEntrySubmit: (event: FormEvent<HTMLFormElement>) => void;
  onStopPlacement: () => void;
}

/**
 * The solve controls sit in one compact row under the board: hint on the left,
 * move input and Play on the right. This is the part that used to force the
 * whole page to scroll on a phone.
 */
export function SolveDock({
  canInteract,
  checking,
  attemptsAllowed,
  attemptsUsed,
  feedback,
  hintButtonLabel,
  hintLevel,
  hintText,
  moveEntry,
  moveEntryError,
  placementIndex,
  runMode,
  onHint,
  onMoveEntryChange,
  onMoveEntrySubmit,
  onStopPlacement,
}: SolveDockProps) {
  const message =
    moveEntryError ?? feedback ?? hintText ?? "Tap a piece or type a move.";
  const attemptsLeft = Math.max(0, attemptsAllowed - attemptsUsed);
  const hintAria =
    hintLevel <= 0
      ? "Get a hint: highlight the piece to move"
      : hintLevel === 1
        ? "Show the next hint: name the theme"
        : "Show the move. This counts as a miss";

  if (checking) {
    return (
      <div className="solve-dock">
        <div className="checking-line" role="status">
          <span className="spinner" aria-hidden="true" />
          <span>Checking with Stockfish…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="solve-dock">
      <div className="dock-controls">
        <button
          type="button"
          className={`dock-hint ${hintLevel >= 2 ? "is-danger" : ""}`}
          onClick={onHint}
          disabled={!canInteract}
          aria-label={hintAria}
          title={hintLevel >= 2 ? "Showing the move counts as a miss" : hintAria}
        >
          <IconLightbulb />
          <span>{hintButtonLabel}</span>
        </button>
        <form className="dock-move" onSubmit={onMoveEntrySubmit}>
          <input
            id="move-entry"
            name="move"
            type="text"
            value={moveEntry}
            onChange={(event) => onMoveEntryChange(event.target.value)}
            placeholder="Type a move"
            aria-label="Or type a move"
            aria-invalid={moveEntryError ? true : undefined}
            aria-describedby="dock-message"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            disabled={!canInteract}
          />
          <button type="submit" className="button primary" disabled={!canInteract}>
            Play
          </button>
        </form>
      </div>
      <p
        id="dock-message"
        className={`dock-message ${
          moveEntryError ? "is-error" : feedback ? "is-feedback" : ""
        }`}
      >
        {message}
      </p>
      {attemptsAllowed > 0 && (
        <div
          className="dock-attempts"
          aria-label={`${attemptsLeft} of ${attemptsAllowed} attempts left`}
        >
          <span>Attempts left</span>
          <strong>
            {attemptsLeft} / {attemptsAllowed}
          </strong>
        </div>
      )}
      {runMode === "placement" && placementIndex !== null && (
        <div className="dock-placement">
          <span>
            Placement {placementIndex + 1} of {PLACEMENT_TOTAL}
          </span>
          <button type="button" className="text-button" onClick={onStopPlacement}>
            Stop placement
          </button>
        </div>
      )}
    </div>
  );
}

type ReviewTab = "solution" | "details";

const REVIEW_TABS: readonly TabItem<ReviewTab>[] = [
  { id: "solution", label: "Solution" },
  { id: "details", label: "Details" },
];

interface ReviewDockProps {
  result: Attempt;
  profile: Profile;
  reviewSteps: readonly ReviewStep[];
  reviewIndex: number;
  exploring: boolean;
  engineNote: string | null;
  evaluation: EngineEvalState;
  onStep: (index: number) => void;
  onToggleExplore: () => void;
  onNext: () => void;
  onAddToReview: () => void;
  onStopPlacement?: (() => void) | undefined;
  /** The final review of a daily session; the primary action opens the summary. */
  sessionComplete?: boolean;
}

/**
 * Review is split into two short tabs so the board stays large and the rest of
 * the screen never needs scrolling: Solution (default, includes step-through)
 * and Details (why the move worked/failed, stats, themes and placement state).
 */
export function ReviewDock({
  result,
  profile,
  reviewSteps,
  reviewIndex,
  exploring,
  engineNote,
  evaluation,
  onStep,
  onToggleExplore,
  onNext,
  onAddToReview,
  onStopPlacement,
  sessionComplete = false,
}: ReviewDockProps) {
  const [tab, setTab] = useState<ReviewTab>("solution");
  const solved = result.solved;
  const lastIndex = reviewSteps.length - 1;
  const current = reviewSteps[reviewIndex];
  const setupMove = reviewSteps[1]?.move;
  const solutionMoves = reviewSteps.slice(2);
  const placementDone = result.mode === "placement" && profile.placement.status === "done";
  const reviewEntry = profile.reviews.find((entry) => entry.puzzleId === result.puzzleId);
  const themes = result.themes;
  const solverColor = reviewSteps[2]?.move?.color ?? reviewSteps[1]?.move?.color;
  const initialFen = reviewSteps[0]?.fen;
  const solution = reviewSteps
    .slice(1)
    .map((step) => step.move?.uci)
    .filter((uci): uci is string => Boolean(uci));
  const primaryTheme = themes[0] ? getTheme(themes[0]).name : undefined;
  const wrongFen =
    result.wrongFen ??
    (result.wrongMove && initialFen
      ? deriveWrongFen(initialFen, result.movesPlayed, result.wrongMove)
      : null);

  const headline = placementDone ? "Placement done" : solved ? "Solved" : "Missed";
  const nextVisible = placementDone ? "Start" : sessionComplete ? "Finish session" : "Next";
  const nextAria = placementDone
    ? "Start training"
    : sessionComplete
      ? "Finish session and view summary"
      : result.mode === "placement"
        ? "Next placement puzzle"
        : "Next puzzle";

  let explanation: string;
  if (result.reason === "solved") {
    const firstMove = solutionMoves[0]?.move?.san;
    explanation = firstMove
      ? `The solution begins with ${firstMove}.`
      : "Step through the full line to see the winning continuation.";
  } else if (result.reason === "alternate") {
    explanation =
      "Your move differed from the stored line, but Stockfish judged it to reach an equally winning position.";
  } else if (result.reason === "hint3") {
    explanation = "Hint 3 revealed the move, which counts as a miss for this attempt.";
  } else if (result.reason === "timeout") {
    explanation = "The clock ran out before the move was played.";
  } else {
    explanation = `You played ${result.wrongMove ?? "a different move"}. `;
    if (result.bestEvalCp !== undefined && result.wrongEvalCp !== undefined) {
      explanation += `Stockfish rated the position ${formatEvalCp(result.bestEvalCp)} before your move and ${formatEvalCp(result.wrongEvalCp)} after it.`;
    } else {
      explanation += "That move did not keep the winning advantage.";
    }
  }

  return (
    <div className="review-dock">
      <div className={`result-card review-result ${solved ? "is-solved" : "is-missed"}`}>
        <span className="result-icon" aria-hidden="true">
          {solved ? <IconCheck /> : <IconX />}
        </span>
        <div className="review-result-title">
          <h2>{headline}</h2>
          <span className={`delta ${result.ratingDelta >= 0 ? "is-up" : "is-down"}`}>
            {formatRatingDelta(result.ratingDelta)}
          </span>
        </div>
        <div className="review-actions">
          <button
            type="button"
            className="button secondary"
            onClick={onToggleExplore}
            aria-label={exploring ? "Back to solution" : "Explore position"}
          >
            {exploring ? "Back" : "Explore"}
          </button>
          <button
            type="button"
            className="button primary"
            onClick={onNext}
            aria-label={nextAria}
          >
            {nextVisible}
            <IconChevronRight />
          </button>
        </div>
      </div>

      {profile.settings.showEvalBar && solverColor && (
        <div className="review-readout-row">
          <EvalReadout evaluation={evaluation} solverColor={solverColor} />
        </div>
      )}

      {exploring ? (
        <p className="explore-note">
          Free analysis is on. Move either side; nothing here changes your rating or history. Use
          Back to return to the stored solution.
        </p>
      ) : (
        <>
          <div className="review-tabs-row">
            <Tabs
              idPrefix="review"
              label="Review sections"
              items={REVIEW_TABS}
              value={tab}
              onChange={setTab}
            />
            <button
              type="button"
              className="text-button"
              onClick={onAddToReview}
              disabled={reviewEntry !== undefined}
              aria-label={
                reviewEntry
                  ? "This puzzle is already in reviews"
                  : "Add this puzzle to reviews"
              }
              title={reviewEntry ? "Already in your review queue" : "Review this puzzle again later"}
            >
              {reviewEntry ? "In reviews" : "Add to review"}
            </button>
            {onStopPlacement && !placementDone && (
              <button
                type="button"
                className="text-button"
                onClick={onStopPlacement}
                aria-label="Stop placement and train normally"
              >
                Stop placement
              </button>
            )}
          </div>

          {tab === "solution" ? (
            <div
              id="review-panel-solution"
              className="tab-panel solution-pane"
              role="tabpanel"
              aria-labelledby="review-tab-solution"
            >
              {setupMove && (
                <p className="solution-setup">
                  Opponent&rsquo;s setup move: <strong>{setupMove.san}</strong>
                </p>
              )}
              <div className="solution-row">
                <div className="review-controls" role="group" aria-label="Step through the solution">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Starting position"
                    onClick={() => onStep(0)}
                    disabled={reviewIndex === 0}
                  >
                    <IconSkipBack />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Previous move"
                    onClick={() => onStep(reviewIndex - 1)}
                    disabled={reviewIndex === 0}
                  >
                    <IconChevronLeft />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Next move"
                    onClick={() => onStep(reviewIndex + 1)}
                    disabled={reviewIndex === lastIndex}
                  >
                    <IconChevronRight />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Final position"
                    onClick={() => onStep(lastIndex)}
                    disabled={reviewIndex === lastIndex}
                  >
                    <IconSkipForward />
                  </button>
                </div>
                <span className="solution-current">
                  {current?.move?.san ?? "Starting position"}
                  <span>
                    {reviewIndex} / {lastIndex}
                  </span>
                </span>
              </div>
              <div className="solution-moves" aria-label="Stored solution">
                {solutionMoves.map((step, index) => {
                  const move = step.move;
                  const ply = index + 2;
                  return (
                    <button
                      key={`${ply}-${move?.uci ?? ""}`}
                      type="button"
                      className={`move-chip ${reviewIndex === ply ? "is-current" : ""}`}
                      onClick={() => onStep(ply)}
                    >
                      {move?.san}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div
              id="review-panel-details"
              className="tab-panel details-pane"
              role="tabpanel"
              aria-labelledby="review-tab-details"
            >
              <p className="result-explanation">{explanation}</p>
              {engineNote && (
                <p className="result-engine-note">
                  Stockfish unavailable; only the stored line counted.
                </p>
              )}
              <p className="detail-stats">
                Rating <strong>{formatRating(result.ratingAfter)}</strong>
                <span className={`delta ${result.ratingDelta >= 0 ? "is-up" : "is-down"}`}>
                  {formatRatingDelta(result.ratingDelta)}
                </span>
                <span>Time {formatDuration(result.timeMs)}</span>
                <span>Hints {result.hintsUsed}</span>
              </p>
              {reviewEntry && (
                <p className="detail-review">
                  <span>Review scheduled</span>
                  <strong>{formatShortDate(reviewEntry.dueAt)}</strong>
                </p>
              )}
              {themes.length > 0 && (
                <div className="result-themes">
                  {themes.map((theme: ThemeId) => (
                    <span key={theme} className="chip">
                      {getTheme(theme).name}
                    </span>
                  ))}
                </div>
              )}
              {initialFen && solverColor && solution.length >= 2 && (
                <ExplanationPanel
                  key={result.id}
                  puzzleId={result.puzzleId}
                  kind={result.solved ? "idea" : result.wrongMove ? "wrong" : "idea"}
                  fen={initialFen}
                  solverColor={solverColor}
                  solution={solution}
                  {...(result.wrongMove ? { wrongMove: result.wrongMove } : {})}
                  {...(wrongFen ? { wrongFen } : {})}
                  {...(result.bestLine ? { bestLine: result.bestLine } : {})}
                  {...(result.refutation ? { refutation: result.refutation } : {})}
                  {...(result.bestEvalCp !== undefined ? { bestEvalCp: result.bestEvalCp } : {})}
                  {...(result.wrongEvalCp !== undefined ? { wrongEvalCp: result.wrongEvalCp } : {})}
                  {...(primaryTheme ? { theme: primaryTheme } : {})}
                  onStep={onStep}
                  reviewIndex={reviewIndex}
                  lastIndex={lastIndex}
                  currentMove={current?.move?.san ?? "Starting position"}
                />
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
