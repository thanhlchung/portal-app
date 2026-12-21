import { useEffect, useState } from "react";
import { ImportGamesPanel } from "../components/ImportGamesPanel";
import { authClient } from "../../lib/auth-client";
import { BOARD_THEMES } from "../lib/boardThemes";
import { PLAY_DIFFICULTIES, isPlayDifficulty } from "../lib/play";
import {
  ALLOWED_REPEAT_DAYS,
  ALLOWED_TIME_LIMITS,
  ALLOWED_WEAK_THEME_SHARES,
  MAX_ATTEMPTS_PER_PUZZLE,
  MIN_ATTEMPTS_PER_PUZZLE,
  type Settings,
} from "../lib/profile";
import {
  exportProfileJson,
  resetProfileStorage,
  setProfile,
  useProfile,
} from "../lib/profileStore";
import { Modal } from "../components/Modal";
import { Tabs, type TabItem } from "../components/Tabs";
import {
  IconDownload,
  IconInfo,
  IconSoundOff,
  IconSoundOn,
  IconTrash,
} from "../components/Icons";
import { formatClock, formatDateTime } from "../lib/format";
import { deleteRemoteProfile } from "../lib/portalApi";
import { clearSyncMeta } from "../lib/portalReconcile";
import { requestSyncNow, useSyncState } from "../lib/portalSync";
import { unlockAudio } from "../lib/sound";

type SettingsTab = "practice" | "play" | "board" | "games" | "data";

const SETTINGS_TABS: readonly TabItem<SettingsTab>[] = [
  { id: "practice", label: "Practice" },
  { id: "play", label: "Play" },
  { id: "board", label: "Board" },
  { id: "games", label: "Games" },
  { id: "data", label: "Data" },
];

function isBoardTheme(value: string): value is Settings["boardTheme"] {
  return value in BOARD_THEMES;
}

function syncLabel(phase: string, message?: string): string {
  switch (phase) {
    case "checking":
      return "Checking your portal progress…";
    case "syncing":
      return "Syncing this device with the portal…";
    case "synced":
      return "In sync with your portal account.";
    case "offline":
      return "Offline — changes stay on this device and sync when you reconnect.";
    case "error":
      return message ?? "Sync needs your attention.";
    case "conflict":
      return "Choose which progress to keep.";
    case "unavailable":
      return "Sync is unavailable right now. Training still works offline.";
    default:
      return "";
  }
}

export function SettingsScreen() {
  const profile = useProfile();
  const { data: sessionData } = authClient.useSession();
  const sessionUser = sessionData?.user ?? null;
  const sync = useSyncState();
  const [tab, setTab] = useState<SettingsTab>("practice");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dataBusy, setDataBusy] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [attemptsDraft, setAttemptsDraft] = useState(
    String(profile.settings.attemptsPerPuzzle),
  );

  useEffect(() => {
    setAttemptsDraft(String(profile.settings.attemptsPerPuzzle));
  }, [profile.settings.attemptsPerPuzzle]);

  function update<K extends keyof Settings>(key: K, value: Settings[K]): void {
    setProfile((previous) => ({
      ...previous,
      settings: { ...previous.settings, [key]: value },
    }));
  }

  function downloadJson(payload: unknown): void {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    const date = new Date().toISOString().slice(0, 10);
    anchor.download = `chess-tactics-data-${date}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  async function downloadData(): Promise<void> {
    setDataError(null);
    setDataBusy(true);
    try {
      downloadJson(JSON.parse(exportProfileJson()));
    } catch {
      setDataError("Could not create the export.");
    } finally {
      setDataBusy(false);
    }
  }

  async function deleteEverything(): Promise<void> {
    setDataError(null);
    setDataBusy(true);
    try {
      // Delete the portal copy first. If that fails, leave the local copy alone
      // rather than letting the sync immediately recreate what was deleted.
      await deleteRemoteProfile();
      resetProfileStorage();
      clearSyncMeta();
      setConfirmDelete(false);
    } catch {
      setDataError(
        "Could not delete the chess data in your portal account. Nothing was removed. Try again.",
      );
      setConfirmDelete(false);
    } finally {
      setDataBusy(false);
    }
  }

  function commitAttempts(): void {
    const parsed = Number.parseInt(attemptsDraft, 10);
    if (!Number.isFinite(parsed)) {
      setAttemptsDraft(String(profile.settings.attemptsPerPuzzle));
      return;
    }
    const next = Math.min(
      MAX_ATTEMPTS_PER_PUZZLE,
      Math.max(MIN_ATTEMPTS_PER_PUZZLE, parsed),
    );
    setAttemptsDraft(String(next));
    if (next !== profile.settings.attemptsPerPuzzle) {
      update("attemptsPerPuzzle", next);
    }
  }

  return (
    <section className="settings-screen">
      <header className="screen-head">
        <h1>Settings</h1>
        <p className="screen-sub">Pace, play, board, games and data.</p>
      </header>

      <Tabs
        idPrefix="settings"
        label="Settings sections"
        items={SETTINGS_TABS}
        value={tab}
        onChange={setTab}
      />

      <div
        id={`settings-panel-${tab}`}
        className="tab-panel settings-pane"
        role="tabpanel"
        aria-labelledby={`settings-tab-${tab}`}
      >
        {tab === "practice" && (
          <section className="card settings-card">
            <label className="setting-row" htmlFor="time-limit">
              <span>
                <strong>Time limit per puzzle</strong>
                <span>Off by default. Running out of time counts as a miss.</span>
              </span>
              <select
                id="time-limit"
                value={profile.settings.timeLimitSec}
                onChange={(event) => update("timeLimitSec", Number(event.target.value))}
              >
                {ALLOWED_TIME_LIMITS.map((seconds) => (
                  <option key={seconds} value={seconds}>
                    {seconds === 0 ? "Off" : formatClock(seconds)}
                  </option>
                ))}
              </select>
            </label>

            <label className="setting-row" htmlFor="attempts-per-puzzle">
              <span>
                <strong>Attempts per puzzle</strong>
                <span id="attempts-help">
                  {MIN_ATTEMPTS_PER_PUZZLE}–{MAX_ATTEMPTS_PER_PUZZLE}. Wrong moves are undone
                  until you run out; hint 3 and timeout still fail.
                </span>
              </span>
              <input
                id="attempts-per-puzzle"
                type="number"
                inputMode="numeric"
                min={MIN_ATTEMPTS_PER_PUZZLE}
                max={MAX_ATTEMPTS_PER_PUZZLE}
                step={1}
                value={attemptsDraft}
                aria-label="Attempts per puzzle"
                aria-describedby="attempts-help"
                onChange={(event) => setAttemptsDraft(event.target.value)}
                onBlur={commitAttempts}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            </label>

            <label className="setting-row" htmlFor="weak-theme-share">
              <span>
                <strong>Weak-theme share in mixed practice</strong>
                <span>
                  Reserve part of normal mixed sessions for your weakest themes. The daily session
                  uses the same share.
                </span>
              </span>
              <select
                id="weak-theme-share"
                value={profile.settings.weakThemeShare}
                onChange={(event) => update("weakThemeShare", Number(event.target.value))}
              >
                {ALLOWED_WEAK_THEME_SHARES.map((share) => (
                  <option key={share} value={share}>
                    {Math.round(share * 100)}%
                  </option>
                ))}
              </select>
            </label>

            <label className="setting-row" htmlFor="repeat-days">
              <span>
                <strong>Repeat solved puzzles after</strong>
                <span>Solved puzzles stay out of normal selection for this window.</span>
              </span>
              <select
                id="repeat-days"
                value={profile.settings.repeatDays}
                onChange={(event) => update("repeatDays", Number(event.target.value))}
              >
                {ALLOWED_REPEAT_DAYS.map((days) => (
                  <option key={days} value={days}>
                    {days} {days === 1 ? "day" : "days"}
                  </option>
                ))}
              </select>
            </label>

            <div className="setting-row">
              <span>
                <strong>Sound</strong>
                <span>A soft move tone and success or miss cues.</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={profile.settings.sound}
                aria-label="Sound"
                className={`switch ${profile.settings.sound ? "is-on" : ""}`}
                onClick={() => {
                  const enabled = !profile.settings.sound;
                  if (enabled) unlockAudio();
                  update("sound", enabled);
                }}
              >
                <span className="switch-track">
                  <span className="switch-thumb" />
                </span>
                {profile.settings.sound ? <IconSoundOn /> : <IconSoundOff />}
              </button>
            </div>
            <p className="settings-note">Changes apply from your next puzzle.</p>
          </section>
        )}

        {tab === "play" && (
          <section className="card settings-card">
            <p className="settings-copy">
              Play a full game against Stockfish. These options also live beside the Play board.
            </p>
            <label className="setting-row" htmlFor="settings-play-difficulty">
              <span>
                <strong>Stockfish difficulty</strong>
                <span>Lower levels search shallower and make more mistakes.</span>
              </span>
              <select
                id="settings-play-difficulty"
                value={profile.settings.playDifficulty}
                onChange={(event) => {
                  if (isPlayDifficulty(event.target.value)) {
                    update("playDifficulty", event.target.value);
                  }
                }}
              >
                {PLAY_DIFFICULTIES.map((level) => (
                  <option key={level.id} value={level.id}>
                    {level.label} · {level.rating}
                  </option>
                ))}
              </select>
            </label>
            <div className="setting-row">
              <span>
                <strong>Show live evaluation</strong>
                <span id="settings-play-eval-help">
                  Display Stockfish's evaluation rail while playing. Off by default so the game
                  stays unhinted.
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={profile.settings.playShowEval}
                aria-label="Show live evaluation while playing"
                aria-describedby="settings-play-eval-help"
                className={`switch ${profile.settings.playShowEval ? "is-on" : ""}`}
                onClick={() => update("playShowEval", !profile.settings.playShowEval)}
              >
                <span className="switch-track">
                  <span className="switch-thumb" />
                </span>
              </button>
            </div>
            <div className="setting-row">
              <span>
                <strong>Show best move hint</strong>
                <span id="settings-play-best-help">
                  Display Stockfish's best move and board arrow for your position while playing.
                  Off by default.
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={profile.settings.playShowBestMove}
                aria-label="Show best move hint while playing"
                aria-describedby="settings-play-best-help"
                className={`switch ${profile.settings.playShowBestMove ? "is-on" : ""}`}
                onClick={() => update("playShowBestMove", !profile.settings.playShowBestMove)}
              >
                <span className="switch-track">
                  <span className="switch-thumb" />
                </span>
              </button>
            </div>
            <div className="setting-row">
              <span>
                <strong>Confirm my move</strong>
                <span id="settings-play-confirm-help">
                  After you move, Stockfish waits for Confirm; Undo takes the move back.
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={profile.settings.playConfirmMove}
                aria-label="Confirm my move before Stockfish replies"
                aria-describedby="settings-play-confirm-help"
                className={`switch ${profile.settings.playConfirmMove ? "is-on" : ""}`}
                onClick={() => update("playConfirmMove", !profile.settings.playConfirmMove)}
              >
                <span className="switch-track">
                  <span className="switch-thumb" />
                </span>
              </button>
            </div>
          </section>
        )}

        {tab === "board" && (
          <section className="card settings-card">
            <p className="settings-copy">Pick the colour pair that keeps the pieces clearest.</p>
            <div className="theme-swatches" role="radiogroup" aria-label="Board colours">
              {Object.values(BOARD_THEMES).map((theme) => {
                const checked = profile.settings.boardTheme === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    className={`theme-swatch ${checked ? "is-selected" : ""}`}
                    onClick={() => {
                      if (isBoardTheme(theme.id)) update("boardTheme", theme.id);
                    }}
                  >
                    <span className="theme-swatch-board" aria-hidden="true">
                      <span style={{ backgroundColor: theme.light }} />
                      <span style={{ backgroundColor: theme.dark }} />
                      <span style={{ backgroundColor: theme.dark }} />
                      <span style={{ backgroundColor: theme.light }} />
                    </span>
                    <span>{theme.name}</span>
                  </button>
                );
              })}
            </div>
            <div className="setting-row">
              <span>
                <strong>Highlight legal moves</strong>
                <span id="legal-moves-help">
                  Show dots on squares the selected piece can move to.
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={profile.settings.showLegalMoves}
                aria-label="Highlight legal moves"
                aria-describedby="legal-moves-help"
                className={`switch ${profile.settings.showLegalMoves ? "is-on" : ""}`}
                onClick={() => update("showLegalMoves", !profile.settings.showLegalMoves)}
              >
                <span className="switch-track">
                  <span className="switch-thumb" />
                </span>
              </button>
            </div>
            <div className="setting-row">
              <span>
                <strong>Show evaluation in review</strong>
                <span id="eval-bar-help">
                  Show Stockfish's evaluation rail when reviewing a puzzle, never while solving.
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={profile.settings.showEvalBar}
                aria-label="Show evaluation in review"
                aria-describedby="eval-bar-help"
                className={`switch ${profile.settings.showEvalBar ? "is-on" : ""}`}
                onClick={() => update("showEvalBar", !profile.settings.showEvalBar)}
              >
                <span className="switch-track">
                  <span className="switch-thumb" />
                </span>
              </button>
            </div>
          </section>
        )}

        {tab === "games" && <ImportGamesPanel />}

        {tab === "data" && (
          <div className="settings-data">
            <div className="callout info-card">
              <span className="info-card-icon" aria-hidden="true">
                <IconInfo />
              </span>
              <p>
                <strong>Connected to Portal.</strong> Your chess progress is stored in{" "}
                {sessionUser?.email ?? "your portal account"} and cached in this browser. Training
                still works offline; changes sync when the portal is reachable.
              </p>
            </div>

            <section className="card settings-card account-card">
              <span className="eyebrow">Portal sync</span>
              <strong className="account-email">{sessionUser?.email ?? "Signed in"}</strong>
              <p className="account-status" role="status" aria-live="polite">
                {syncLabel(sync.phase, sync.message)}
                {sync.lastSyncedAt && sync.phase === "synced"
                  ? ` Last synced ${formatDateTime(sync.lastSyncedAt)}.`
                  : ""}
              </p>
              <div className="settings-actions">
                <button
                  type="button"
                  className="button secondary"
                  disabled={sync.phase === "checking" || sync.phase === "conflict"}
                  onClick={() => void requestSyncNow()}
                >
                  Sync now
                </button>
              </div>
            </section>

            <section className="card settings-card">
              <p className="settings-copy">
                Everything the trainer knows is in one JSON document. Download it, or remove it
                completely from the portal and this browser. The puzzle data itself is public
                Lichess data.
              </p>
              {dataError && (
                <p className="account-error" role="alert">
                  {dataError}
                </p>
              )}
              <div className="settings-actions">
                <button
                  type="button"
                  className="button secondary"
                  disabled={dataBusy}
                  onClick={() => void downloadData()}
                >
                  <IconDownload />
                  {dataBusy ? "Working…" : "Export my data"}
                </button>
                <button
                  type="button"
                  className="button danger"
                  disabled={dataBusy}
                  onClick={() => setConfirmDelete(true)}
                >
                  <IconTrash />
                  Delete chess data
                </button>
              </div>
            </section>

            <section className="card settings-card about-card">
              <dl className="about-list">
                <div>
                  <dt>Build</dt>
                  <dd>Portal chess trainer</dd>
                </div>
                <div>
                  <dt>Puzzle data</dt>
                  <dd>
                    <a href="https://database.lichess.org/#puzzles" target="_blank" rel="noreferrer">
                      Lichess puzzle database
                    </a>{" "}
                    · CC0
                  </dd>
                </div>
                <div>
                  <dt>Engine</dt>
                  <dd>Stockfish 10 WASM in a Web Worker · GPL-3.0</dd>
                </div>
                <div>
                  <dt>Move rules</dt>
                  <dd>chess.js</dd>
                </div>
              </dl>
            </section>
          </div>
        )}
      </div>

      <Modal
        open={confirmDelete}
        title="Delete your chess data?"
        onClose={() => setConfirmDelete(false)}
      >
        <p className="modal-lede">
          This removes your rating, theme ratings, attempts, placement result and settings from your
          portal account and this browser&apos;s copy. Your portal sign-in and other portal data stay.
          It cannot be undone.
        </p>
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={() => setConfirmDelete(false)}>
            Keep my data
          </button>
          <button
            type="button"
            className="button danger"
            disabled={dataBusy}
            onClick={() => void deleteEverything()}
          >
            <IconTrash />
            Delete chess data
          </button>
        </div>
      </Modal>
    </section>
  );
}
