import { useEffect } from "react";
import { kickAnalysis, setAnalysisPaused } from "../lib/analysisRunner";
import { useProfile } from "../lib/profileStore";

/**
 * Runs queued game analysis in the background while the user is not solving.
 * The Stockfish work happens in the worker; this component only schedules work
 * and stops starting new games on the training screen so a move check never
 * waits behind a long import.
 */
export function AnalysisRunner({ paused }: { paused: boolean }) {
  const profile = useProfile();

  useEffect(() => {
    setAnalysisPaused(paused);
    if (!paused) kickAnalysis();
  }, [paused, profile.imports.games]);

  return null;
}
