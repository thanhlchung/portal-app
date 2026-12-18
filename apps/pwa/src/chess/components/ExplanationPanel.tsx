import { useState } from "react";
import {
  IconChevronLeft,
  IconChevronRight,
  IconSkipBack,
  IconSkipForward,
} from "./Icons";
import {
  explainPosition,
  voteExplanation,
  type ExplanationRequest,
  type ExplanationResponse,
  type ExplanationVotes,
} from "../lib/portalApi";

interface ExplanationPanelProps extends ExplanationRequest {
  onStep?: (index: number) => void;
  reviewIndex?: number;
  lastIndex?: number;
  currentMove?: string;
}

function fallbackNote(
  reason: ExplanationResponse["fallbackReason"],
  detail: string | undefined,
): string {
  if (reason === "invalid_answer") {
    const why =
      detail === "too_few_sentences"
        ? "it was fewer than two sentences"
        : detail === "too_long"
          ? "it was too long"
          : detail === "too_short"
            ? "it was too short"
            : detail === "ungrounded_moves"
              ? "it named a move outside the validated line"
              : "it failed validation";
    return `The AI answer was rejected because ${why}; this is the deterministic template.`;
  }
  if (reason === "provider_error") {
    return "The AI provider failed; this is the deterministic template.";
  }
  if (reason === "budget") {
    return "The monthly AI budget is exhausted; this is the deterministic template.";
  }
  if (reason === "no_key") {
    return "No AI key is configured; this is the deterministic template.";
  }
  return "This answer came from the deterministic template, not an AI model.";
}

function ExplanationStepNavigation({
  onStep,
  at,
  lastIndex,
  currentMove,
}: {
  onStep: (index: number) => void;
  at: number;
  lastIndex: number;
  currentMove?: string;
}) {
  const counts = at < 0 || at > lastIndex;
  if (counts) return null;
  return (
    <div className="explanation-step">
      <div className="explanation-step-head">
        <span className="eyebrow">Step through the line</span>
        <span className="explanation-step-count">
          {at} / {lastIndex}
        </span>
      </div>
      <div className="explanation-controls" role="group" aria-label="Step through the stored solution">
        <button
          type="button"
          className="step-button"
          onClick={() => onStep(0)}
          disabled={at === 0}
          aria-label="First position"
        >
          <IconSkipBack />
          <span>First</span>
        </button>
        <button
          type="button"
          className="step-button"
          onClick={() => onStep(at - 1)}
          disabled={at === 0}
          aria-label="Previous move"
        >
          <IconChevronLeft />
          <span>Previous</span>
        </button>
        <button
          type="button"
          className="step-button"
          onClick={() => onStep(at + 1)}
          disabled={at === lastIndex}
          aria-label="Next move"
        >
          <IconChevronRight />
          <span>Next</span>
        </button>
        <button
          type="button"
          className="step-button"
          onClick={() => onStep(lastIndex)}
          disabled={at === lastIndex}
          aria-label="Last position"
        >
          <IconSkipForward />
          <span>Last</span>
        </button>
      </div>
      <p className="explanation-current">
        <span className="eyebrow">Board</span>
        <strong>{currentMove ?? "Starting position"}</strong>
      </p>
    </div>
  );
}

/**
 * Requested-on-demand coach explanation. The server decides whether the answer
 * came from a grounded LLM or the deterministic template; the badge always
 * tells the user which one they received.
 */
export function ExplanationPanel(props: ExplanationPanelProps) {
  const { onStep, reviewIndex, lastIndex, currentMove, ...explanationRequest } = props;
  const [result, setResult] = useState<ExplanationResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [voting, setVoting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function request(): Promise<void> {
    setLoading(true);
    setError(null);
    try {
      setResult(await explainPosition(explanationRequest));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The coach could not answer right now.");
    } finally {
      setLoading(false);
    }
  }

  async function vote(value: "helpful" | "wrong"): Promise<void> {
    if (!result) return;
    setVoting(true);
    setError(null);
    try {
      const votes: ExplanationVotes = await voteExplanation(result.key, value);
      setResult({ ...result, votes });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The vote could not be saved.");
    } finally {
      setVoting(false);
    }
  }

  return (
    <section className="explanation-panel" aria-label="Coach explanation">
      {onStep && reviewIndex !== undefined && lastIndex !== undefined && (
        <ExplanationStepNavigation
          onStep={onStep}
          at={reviewIndex}
          lastIndex={lastIndex}
          currentMove={currentMove}
        />
      )}

      {!result && (
        <button
          type="button"
          className="button secondary explanation-request"
          onClick={() => void request()}
          disabled={loading}
        >
          {loading ? "Asking the coach…" : "Explain this position"}
        </button>
      )}

      {error && (
        <p className="account-error" role="alert">
          {error}
        </p>
      )}

      {result && (
        <>
          <div className="explanation-head">
            <span className="eyebrow">
              {result.source === "llm" ? "AI coach" : "Template coach"}
              {result.cached ? " · cached" : ""}
            </span>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setResult(null);
                setError(null);
              }}
            >
              Ask again
            </button>
          </div>
          <p className="explanation-text" aria-live="polite">
            {result.explanation}
          </p>
          {result.source === "template" && (
            <p className="explanation-note">
              {fallbackNote(result.fallbackReason, result.fallbackDetail)}
            </p>
          )}
          <div className="explanation-votes">
            <span className="eyebrow">Was this helpful?</span>
            <button
              type="button"
              className={`vote-button ${result.votes.vote === "helpful" ? "is-selected" : ""}`}
              onClick={() => void vote("helpful")}
              disabled={voting}
              aria-pressed={result.votes.vote === "helpful"}
            >
              Helpful ({result.votes.helpful})
            </button>
            <button
              type="button"
              className={`vote-button ${result.votes.vote === "wrong" ? "is-selected" : ""}`}
              onClick={() => void vote("wrong")}
              disabled={voting}
              aria-pressed={result.votes.vote === "wrong"}
            >
              Not quite ({result.votes.unhelpful})
            </button>
          </div>
        </>
      )}
    </section>
  );
}
