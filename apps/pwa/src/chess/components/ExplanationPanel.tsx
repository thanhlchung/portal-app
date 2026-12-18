import { useState } from "react";
import {
  explainPosition,
  voteExplanation,
  type ExplanationRequest,
  type ExplanationResponse,
  type ExplanationVotes,
} from "../lib/portalApi";

interface ExplanationPanelProps extends ExplanationRequest {}

/**
 * Requested-on-demand coach explanation. The server decides whether the answer
 * came from a grounded LLM or the deterministic template; the badge always
 * tells the user which one they received.
 */
export function ExplanationPanel(props: ExplanationPanelProps) {
  const [result, setResult] = useState<ExplanationResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [voting, setVoting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function request(): Promise<void> {
    setLoading(true);
    setError(null);
    try {
      setResult(await explainPosition(props));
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
              This answer came from the deterministic template, not an AI model.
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
