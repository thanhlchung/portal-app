import { getTheme } from "@chess/core";
import type { DailySummary } from "../lib/daily";
import { formatRating, formatRatingDelta } from "../lib/format";
import { Modal } from "./Modal";

interface DailySummaryDialogProps {
  summary: DailySummary | null;
  onClose: () => void;
  onContinue: () => void;
  onAgain: () => void;
}

export function DailySummaryDialog({
  summary,
  onClose,
  onContinue,
  onAgain,
}: DailySummaryDialogProps) {
  return (
    <Modal open={summary !== null} title="Daily session complete" onClose={onClose}>
      {summary && (
        <div className="daily-summary">
          <p className="modal-lede">
            You completed {summary.completed} of {summary.target} puzzles.
          </p>

          <section className="daily-summary-section" aria-labelledby="daily-summary-rating">
            <h3 id="daily-summary-rating">Rating change</h3>
            <div className="daily-rating">
              <strong>{formatRating(summary.ratingAfter)}</strong>
              <span
                className={`delta ${summary.ratingDelta >= 0 ? "is-up" : "is-down"}`}
              >
                {formatRatingDelta(summary.ratingDelta)}
              </span>
              <span>from {formatRating(summary.ratingBefore)}</span>
            </div>
          </section>

          <section className="daily-summary-section" aria-labelledby="daily-summary-themes">
            <h3 id="daily-summary-themes">Themes practised</h3>
            {summary.themes.length === 0 ? (
              <p className="daily-summary-empty">No tagged themes were recorded.</p>
            ) : (
              <ul className="daily-summary-themes" aria-label="Themes practised">
                {summary.themes.map((item) => (
                  <li key={item.themeId}>
                    <span>{getTheme(item.themeId).name}</span>
                    <span className="daily-theme-count">{item.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="daily-summary-section" aria-labelledby="daily-summary-review">
            <h3 id="daily-summary-review">Puzzles to review</h3>
            {summary.toReview.length === 0 ? (
              <p className="daily-summary-empty">No misses — nothing new to review.</p>
            ) : (
              <>
                <p className="daily-summary-copy">
                  {summary.toReview.length}{" "}
                  {summary.toReview.length === 1 ? "miss is" : "misses are"} now in your review
                  queue.
                </p>
                <ul className="daily-review-list" aria-label="Puzzles to review">
                  {summary.toReview.map((attempt) => (
                    <li key={attempt.id}>
                      <strong>
                        {attempt.themes.length === 0
                          ? "Tactics"
                          : attempt.themes.map((theme) => getTheme(theme).name).join(", ")}
                      </strong>
                      <span>Rated {attempt.puzzleRating}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <div className="modal-actions">
            <button type="button" className="button secondary" onClick={onAgain}>
              Train again
            </button>
            <button type="button" className="button primary" onClick={onContinue}>
              Continue training
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
