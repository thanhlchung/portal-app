import { useState } from "react";
import { THEMES, getTheme } from "@chess/core";
import { RatingSparkline } from "../components/RatingSparkline";
import { Tabs, type TabItem } from "../components/Tabs";
import {
  IconBook,
  IconChart,
  IconCheck,
  IconChevronRight,
  IconFlame,
  IconTarget,
  IconX,
} from "../components/Icons";
import {
  formatDateTime,
  formatPercent,
  formatRating,
  formatRatingDelta,
} from "../lib/format";
import type { Attempt } from "../lib/profile";
import { overallStats, ratingTrendWithStart, recentAttempts, themeStats } from "../lib/stats";
import { useProfile } from "../lib/profileStore";
import { dueReviewCount } from "../lib/profile";
import { buildWeaknessProfile } from "../lib/weakness";
import {
  MASTERY_RATING,
  MASTERY_RECENT_ACCURACY,
  MASTERY_RECENT_ATTEMPTS,
  masteredThemeCount,
  themeMastery,
  type ThemeMastery,
} from "../lib/mastery";

type ProgressTab = "overview" | "themes" | "weakness" | "history";

const PROGRESS_TABS: readonly TabItem<ProgressTab>[] = [
  { id: "overview", label: "Overview" },
  { id: "themes", label: "Themes" },
  { id: "weakness", label: "Weakness" },
  { id: "history", label: "History" },
];

function reasonLabel(attempt: Attempt): string {
  switch (attempt.reason) {
    case "alternate":
      return "Solved — alternative win";
    case "hint3":
      return "Revealed with hint 3";
    case "timeout":
      return "Time ran out";
    case "wrong":
      return "Missed";
    default:
      return "Solved";
  }
}

function themeLabels(attempt: Attempt): string {
  if (attempt.themes.length === 0) return "Tactics";
  return attempt.themes.map((theme) => getTheme(theme).name).join(", ");
}

export function ProgressScreen({ onGoToTrain }: { onGoToTrain: () => void }) {
  const profile = useProfile();
  const [tab, setTab] = useState<ProgressTab>("overview");
  const stats = overallStats(profile);
  const themes = themeStats(profile);
  const trend = ratingTrendWithStart(profile, 60);
  const recent = recentAttempts(profile, 8);
  const provisional = profile.rating.deviation > 200;
  const queuedReviews = profile.reviews.length;
  const dueReviews = dueReviewCount(profile.reviews);
  const masteredThemes = masteredThemeCount(profile);
  const weakness = buildWeaknessProfile(profile);
  const hasImports = profile.imports.puzzles.length > 0;

  const orderedThemes = [...THEMES].sort((a, b) => {
    const aStat = themes[a.id];
    const bStat = themes[b.id];
    const aDone = aStat.attempts > 0;
    const bDone = bStat.attempts > 0;
    if (aDone !== bDone) return aDone ? -1 : 1;
    if (aDone && bDone && aStat.accuracy !== bStat.accuracy) {
      return aStat.accuracy - bStat.accuracy;
    }
    return THEMES.indexOf(a) - THEMES.indexOf(b);
  });

  return (
    <section className="progress-screen">
      <header className="screen-head">
        <h1>Your training</h1>
        <p className="screen-sub">The shape of your progress.</p>
      </header>

      {stats.attempts === 0 && !hasImports ? (
        <div className="empty-card">
          <div className="empty-card-icon" aria-hidden="true">
            <IconChart />
          </div>
          <h2>No attempts recorded yet</h2>
          <p>
            Solve a few puzzles and this page fills with your rating trend, accuracy by theme and
            recent attempts. Every theme in the curriculum is tracked separately.
          </p>
          <button type="button" className="button primary" onClick={onGoToTrain}>
            Go to training
            <IconChevronRight />
          </button>
        </div>
      ) : (
        <>
          <Tabs
            idPrefix="progress"
            label="Progress sections"
            items={PROGRESS_TABS}
            value={tab}
            onChange={setTab}
          />

          <div
            id={`progress-panel-${tab}`}
            className="tab-panel progress-pane"
            role="tabpanel"
            aria-labelledby={`progress-tab-${tab}`}
          >
            {tab === "overview" && (
              <div className="progress-overview">
                <div className="stat-grid">
                  <article className="stat-card stat-card-rating">
                    <span className="eyebrow">Overall rating</span>
                    <div className="stat-rating-row">
                      <strong>{formatRating(profile.rating.rating)}</strong>
                      {provisional && <span className="badge">Provisional</span>}
                    </div>
                    <p className="stat-caption">
                      Glicko-2 · RD ±{Math.round(profile.rating.deviation)}
                    </p>
                  </article>
                  <article className="stat-card">
                    <span className="eyebrow">
                      <IconCheck /> Solved
                    </span>
                    <strong>{stats.solved}</strong>
                    <p className="stat-caption">of {stats.attempts} attempts</p>
                  </article>
                  <article className="stat-card">
                    <span className="eyebrow">
                      <IconChart /> Accuracy
                    </span>
                    <strong>{formatPercent(stats.accuracy)}</strong>
                    <p className="stat-caption">solved when you commit</p>
                  </article>
                  <article className="stat-card">
                    <span className="eyebrow">
                      <IconFlame /> Streak
                    </span>
                    <strong>
                      {stats.streak}
                      <small> {stats.streak === 1 ? "day" : "days"}</small>
                    </strong>
                    <p className="stat-caption">consecutive training days</p>
                  </article>
                  <article className="stat-card">
                    <span className="eyebrow">
                      <IconBook /> Reviews due
                    </span>
                    <strong>{dueReviews}</strong>
                    <p className="stat-caption">
                      {queuedReviews === 0
                        ? "nothing scheduled"
                        : dueReviews === 0
                          ? `${queuedReviews} queued for later`
                      : `${queuedReviews} in the queue`}
                    </p>
                  </article>
                  <article className="stat-card">
                    <span className="eyebrow">
                      <IconTarget /> Mastered
                    </span>
                    <strong>
                      {masteredThemes}
                      <small> / {THEMES.length}</small>
                    </strong>
                    <p className="stat-caption">themes at mastery</p>
                  </article>
                </div>

                {trend.length > 1 && (
                  <article className="card trend-card">
                    <div className="card-head">
                      <div>
                        <p className="eyebrow">Rating trend</p>
                        <h2>
                          Last {trend.length - 1} {trend.length - 1 === 1 ? "puzzle" : "puzzles"}
                        </h2>
                      </div>
                      <span className="trend-now">{formatRating(profile.rating.rating)}</span>
                    </div>
                    <RatingSparkline values={trend} />
                    <div className="trend-range">
                      <span>From {formatRating(trend[0] ?? profile.rating.rating)}</span>
                      <span>{rewardLabel(trend)}</span>
                    </div>
                  </article>
                )}
              </div>
            )}

            {tab === "themes" && (
              <div className="theme-pane">
                <p className="pane-note">
                  {`Weakest first. Mastered = ${MASTERY_RATING}+ and ${Math.round(
                    MASTERY_RECENT_ACCURACY * 100,
                  )}% of last ${MASTERY_RECENT_ATTEMPTS}.`}
                </p>
                <div className="theme-grid">
                  {orderedThemes.map((theme) => {
                    const stat = themes[theme.id];
                    const tried = stat.attempts > 0;
                    const mastery = themeMastery(profile, theme.id);
                    return (
                      <div
                        key={theme.id}
                        className={`theme-tile ${tried ? "" : "is-unpractised"} ${
                          mastery.mastered ? "is-mastered" : ""
                        }`}
                        title={masteryTitle(mastery, tried)}
                      >
                        <strong>{theme.name}</strong>
                        <span className="theme-tile-accuracy">
                          {tried ? formatPercent(stat.accuracy) : "—"}
                        </span>
                        <span className="theme-tile-rating">
                          {mastery.mastered ? (
                            <>
                              <span className="theme-tile-mastered">
                                <IconCheck /> Mastered
                              </span>
                              {stat.rating !== undefined && ` · ${formatRating(stat.rating)}`}
                            </>
                          ) : tried ? (
                            <>
                              {stat.solved}/{stat.attempts}
                              {stat.rating !== undefined && ` · ${formatRating(stat.rating)}`}
                            </>
                          ) : (
                            "Not started"
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {tab === "weakness" && (
              <div className="progress-overview">
                <div className="weakness-grid">
                  <article className="weakness-card">
                    <strong>{weakness.importedBlunders}</strong>
                    <span>imported blunders</span>
                  </article>
                  <article className="weakness-card">
                    <strong>{weakness.importedMissedWins}</strong>
                    <span>missed wins</span>
                  </article>
                  <article className="weakness-card">
                    <strong>{weakness.timePressure}</strong>
                    <span>under time pressure</span>
                  </article>
                </div>

                <article className="card">
                  <p className="eyebrow">Where they happened</p>
                  <div className="weakness-grid">
                    <div className="weakness-card">
                      <strong>{weakness.phases.opening}</strong>
                      <span>opening</span>
                    </div>
                    <div className="weakness-card">
                      <strong>{weakness.phases.middlegame}</strong>
                      <span>middlegame</span>
                    </div>
                    <div className="weakness-card">
                      <strong>{weakness.phases.endgame}</strong>
                      <span>endgame</span>
                    </div>
                  </div>
                  <p className="pane-note">
                    {weakness.personalPuzzles === 0
                      ? "Import games in Settings to build this profile."
                      : `${weakness.personalPuzzles} flagged ${
                          weakness.personalPuzzles === 1 ? "moment" : "moments"
                        } from imported games. Phases and time pressure come from those positions; theme tags are estimates.`}
                  </p>
                </article>

                <article className="card">
                  <p className="eyebrow">Themes to work on</p>
                  {weakness.themes.length === 0 ? (
                    <p className="pane-note">
                      Train or import games and the weakest themes will appear here.
                    </p>
                  ) : (
                    <div className="weakness-list">
                      {weakness.themes.slice(0, 8).map((row) => (
                        <div className="weakness-row" key={row.theme}>
                          <strong>{row.name}</strong>
                          <span className="weakness-row-meta">
                            {row.attempted > 0
                              ? `${row.attempted} tried · ${formatPercent(row.accuracy)} · ${row.missed} missed`
                              : "no training attempts"}
                            {row.importedBlunders > 0
                              ? ` · ${row.importedBlunders} imported`
                              : ""}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              </div>
            )}

            {tab === "history" && (
              <div className="history-pane">
                <ul className="recent-list" aria-label="Recent attempts">
                  {recent.map((attempt) => (
                    <li key={attempt.id} className="recent-item">
                      <span
                        className={`result-pip ${attempt.solved ? "is-solved" : "is-missed"}`}
                        aria-hidden="true"
                      >
                        {attempt.solved ? <IconCheck /> : <IconX />}
                      </span>
                      <span className="recent-main">
                        <strong>{reasonLabel(attempt)}</strong>
                        <span>
                          {themeLabels(attempt)} · {formatDateTime(attempt.createdAt)}
                        </span>
                      </span>
                      <span className="recent-side">
                        <span className={`delta ${attempt.ratingDelta >= 0 ? "is-up" : "is-down"}`}>
                          {formatRatingDelta(attempt.ratingDelta)}
                        </span>
                        <span className="recent-puzzle-rating">Rated {attempt.puzzleRating}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function masteryTitle(mastery: ThemeMastery, tried: boolean): string {
  const thresholds = `Mastery needs ${MASTERY_RATING}+ and ${Math.round(
    MASTERY_RECENT_ACCURACY * 100,
  )}% over the last ${MASTERY_RECENT_ATTEMPTS} attempts.`;
  if (mastery.mastered) {
    return `Mastered: theme rating ${formatRating(mastery.rating ?? 0)} and ${formatPercent(
      mastery.recentAccuracy,
    )} over the last ${mastery.recentAttempts} attempts.`;
  }
  if (!tried) return `Not started. ${thresholds}`;
  const rating = mastery.rating !== undefined ? formatRating(mastery.rating) : "not rated";
  return `Theme rating ${rating}; recent accuracy ${formatPercent(
    mastery.recentAccuracy,
  )} (${mastery.recentSolved}/${mastery.recentAttempts}). ${thresholds}`;
}

function rewardLabel(trend: readonly number[]): string {
  if (trend.length < 2) return "First attempt plotted";
  const delta = (trend.at(-1) ?? 0) - (trend[0] ?? 0);
  const rounded = Math.round(delta);
  if (rounded === 0) return "No net change";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded)} over this window`;
}
