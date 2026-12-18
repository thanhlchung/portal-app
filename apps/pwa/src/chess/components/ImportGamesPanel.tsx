import { useState } from "react";
import { formatDateTime } from "../lib/format";
import {
  importProgress,
  mergeImportedGames,
  MAX_IMPORTED_GAMES,
} from "../lib/importGames";
import { kickAnalysis } from "../lib/analysisRunner";
import { importPublicGames } from "../lib/portalApi";
import { setProfile, useProfile } from "../lib/profileStore";

type Platform = "lichess" | "chess.com";

function message(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const record = error as { message?: unknown };
    if (typeof record.message === "string" && record.message) return record.message;
  }
  return "Could not import games. Try again.";
}

/**
 * Link a public username and queue its recent rated games. Fetching is done by
 * the portal API (one external request at a time, 429 backoff); analysis runs
 * in this browser with the shared Stockfish worker while the trainer is idle.
 */
export function ImportGamesPanel() {
  const profile = useProfile();
  const [lichess, setLichess] = useState("");
  const [chesscom, setChesscom] = useState("");
  const [busy, setBusy] = useState<Platform | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const progress = importProgress(profile.imports);

  async function importFrom(platform: Platform, username: string): Promise<void> {
    const normalized = username.trim();
    if (!normalized) {
      setError(`Enter your ${platform === "lichess" ? "Lichess" : "Chess.com"} username first.`);
      return;
    }
    setBusy(platform);
    setError(null);
    setNotice(null);
    try {
      const result = await importPublicGames(platform, normalized, 100);
      setProfile((previous) => mergeImportedGames(previous, result));
      kickAnalysis();
      setNotice(
        result.games.length === 0
          ? `No new rated ${platform === "lichess" ? "Lichess" : "Chess.com"} standard games were found.`
          : `Queued ${result.games.length} recent ${result.games.length === 1 ? "game" : "games"}. Analysis runs in the background.`,
      );
    } catch (caught) {
      setError(message(caught));
    } finally {
      setBusy(null);
    }
  }

  function retryFailed(): void {
    setProfile((previous) => ({
      ...previous,
      imports: {
        ...previous.imports,
        games: previous.imports.games.map((game) =>
          game.status === "error" ? { ...game, status: "queued", error: undefined } : game,
        ),
      },
    }));
    kickAnalysis();
  }

  return (
    <div className="settings-data import-panel">
      <div className="callout info-card">
        <span className="info-card-icon" aria-hidden="true">
          <strong aria-hidden="true">↥</strong>
        </span>
        <p>
          <strong>Personal puzzles from your games.</strong> Link a public Lichess or Chess.com
          username; no password is needed. The portal fetches up to the last 100 rated standard
          games, then this browser finds blunders of at least two pawns and missed wins with
          Stockfish. Personal puzzles are stored in your portal account.
        </p>
      </div>

      <section className="card settings-card">
        <span className="eyebrow">Lichess</span>
        <label className="account-field" htmlFor="import-lichess">
          <span>Public username</span>
          <input
            id="import-lichess"
            className="account-input"
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="e.g. penguingim1"
            value={lichess}
            onChange={(event) => setLichess(event.target.value)}
            disabled={busy !== null}
          />
        </label>
        <div className="settings-actions">
          <button
            type="button"
            className="button primary"
            disabled={busy !== null}
            onClick={() => void importFrom("lichess", lichess)}
          >
            {busy === "lichess" ? "Fetching games…" : "Import Lichess games"}
          </button>
        </div>
      </section>

      <section className="card settings-card">
        <span className="eyebrow">Chess.com</span>
        <label className="account-field" htmlFor="import-chesscom">
          <span>Public username</span>
          <input
            id="import-chesscom"
            className="account-input"
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="e.g. Hikaru"
            value={chesscom}
            onChange={(event) => setChesscom(event.target.value)}
            disabled={busy !== null}
          />
        </label>
        <div className="settings-actions">
          <button
            type="button"
            className="button primary"
            disabled={busy !== null}
            onClick={() => void importFrom("chess.com", chesscom)}
          >
            {busy === "chess.com" ? "Fetching games…" : "Import Chess.com games"}
          </button>
        </div>
      </section>

      {error && (
        <p className="callout warning" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="account-notice" role="status">
          {notice}
        </p>
      )}

      {profile.imports.accounts.length > 0 && (
        <section className="card settings-card">
          <span className="eyebrow">Linked accounts</span>
          <ul className="import-list">
            {profile.imports.accounts.map((account) => (
              <li key={`${account.platform}:${account.username}`}>
                <strong>{account.username}</strong>{" "}
                <span className="account-status">
                  {account.platform === "lichess" ? "Lichess" : "Chess.com"}
                  {account.lastImportedAt
                    ? ` · last import ${formatDateTime(account.lastImportedAt)}`
                    : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card settings-card">
        <span className="eyebrow">Import analysis</span>
        <p className="account-status" role="status" aria-live="polite">
          {progress.total === 0
            ? "No imported games yet."
            : `${progress.complete} of ${progress.total} games analyzed · ${progress.queued} queued${
                progress.failed > 0 ? ` · ${progress.failed} failed` : ""
              }.`}
        </p>
        <p className="account-status">
          <strong>{profile.imports.puzzles.length}</strong> personal{" "}
          {profile.imports.puzzles.length === 1 ? "puzzle" : "puzzles"} available in the Personal
          training mode. Theme tags on personal puzzles are estimates.
        </p>
        {progress.failed > 0 && (
          <div className="settings-actions">
            <button type="button" className="button secondary" onClick={retryFailed}>
              Retry failed games
            </button>
          </div>
        )}
        <p className="settings-note">
          Up to {MAX_IMPORTED_GAMES} imported games are kept per account. Analysis pauses while
          you are training so a move check never waits behind an import.
        </p>
      </section>
    </div>
  );
}
