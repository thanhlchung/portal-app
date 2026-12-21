import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Chess, type Square } from "chess.js";
import {
  INITIAL_RATING,
  SolverSession,
  THEMES,
  buildReviewSteps,
  exclusionSet,
  getTheme,
  isLegalMove,
  primaryThemeForPuzzle,
  selectPuzzle,
  themeName,
  type AttemptReason,
  type Color,
  type Puzzle,
  type SolverPhase,
  type ThemeId,
  type TrainingMode,
  legalTargets as computeLegalTargets,
} from "@chess/core";
import { ChessBoard, type MovePair } from "../components/ChessBoard";
import { EvalBar } from "../components/EvalBar";
import { DailySummaryDialog } from "../components/DailySummaryDialog";
import {
  IconBook,
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconRefresh,
} from "../components/Icons";
import { LessonDialog } from "../components/LessonDialog";
import { Modal } from "../components/Modal";
import { PromotionPicker } from "../components/PromotionPicker";
import { SolveDock, ReviewDock } from "../components/TrainDock";
import { usePuzzleDataset } from "../lib/puzzles";
import {
  PLACEMENT_TARGETS,
  PLACEMENT_TOTAL,
  addPuzzleToReview,
  dueReviewCount,
  dueReviewEntries,
  isPersonalPuzzle,
  recordAttempt,
  type Attempt,
  type AttemptMode,
} from "../lib/profile";
import { setProfile as setProfileStore, useProfile } from "../lib/profileStore";
import { getBoardTheme } from "../lib/boardThemes";
import { checkAlternative } from "../lib/alternatives";
import { getEngine } from "../lib/engine";
import { useEngineEval } from "../lib/useEngineEval";
import { exploreFenForSide } from "../lib/explore";
import {
  formatClock,
  formatRating,
} from "../lib/format";
import { playIncorrect, playMiss, playMove, playSuccess, unlockAudio } from "../lib/sound";
import { themeStats } from "../lib/stats";
import { themeMastery } from "../lib/mastery";
import {
  DAILY_LENGTHS,
  buildDailyPlan,
  buildDailySummary,
  weakThemes,
  type DailySummary,
} from "../lib/daily";

type UiPhase = "welcome" | "loading" | "empty" | "error" | "solving" | "checking" | "review";

interface RunContext {
  runId: number;
  attemptMode: AttemptMode;
  theme?: ThemeId;
  placementTarget?: number;
  timeLimitSec: number;
  attemptsAllowed: number;
  attemptsUsed: number;
  startedAt: number | null;
  finished: boolean;
}

interface StartOptions {
  mode?: TrainingMode;
  /** Serve only due reviews until the queue is clear, then resume the saved mode. */
  reviewOnly?: boolean;
  /** Continue the active daily session with its review/weak/mixed plan. */
  daily?: boolean;
}

interface DailySession {
  target: number;
  completed: number;
  ratingBefore: number;
  attemptIds: string[];
  reviewQueue: string[];
  weakTarget: number;
  weakThemes: ThemeId[];
  weakServed: number;
  weakIndex: number;
}

interface PromotionState {
  kind: "solve" | "explore";
  from: string;
  to: string;
  color: Color;
}

interface MoveTarget {
  from: string;
  to: string;
}

const EMPTY_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const DAILY_LENGTH_LABELS: Record<(typeof DAILY_LENGTHS)[number], string> = {
  5: "Quick",
  10: "Standard",
  15: "Long",
  20: "Deep",
};

function needsPromotion(fen: string, from: string, to: string): boolean {
  try {
    const chess = new Chess(fen);
    const piece = chess.get(from as Square);
    if (!piece || piece.type !== "p") return false;
    return (piece.color === "w" && to[1] === "8") || (piece.color === "b" && to[1] === "1");
  } catch {
    return false;
  }
}

function isPlayerColor(session: SolverSession, square: string): boolean {
  try {
    return new Chess(session.fen).get(square as Square)?.color === session.solverColor;
  } catch {
    return false;
  }
}

function initialTurnLabel(color: Color): string {
  return color === "w" ? "White" : "Black";
}

/**
 * The training screen is a small state machine around SolverSession.
 *
 * - SolverSession (in core, unit-tested) owns legal moves and the stored line.
 * - This component owns timing, hints, engine checks, persistence and timing of
 *   the opponent's automatic replies.
 * - `runId` invalidates timers and async engine work when a puzzle is replaced.
 */
export function TrainScreen({ active }: { active: boolean }) {
  const profile = useProfile();
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const dataset = usePuzzleDataset(active);

  const [uiPhase, setUiPhase] = useState<UiPhase>(() =>
    profileRef.current.placement.status === "pending" ? "welcome" : "loading",
  );
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [runMode, setRunMode] = useState<AttemptMode>("mixed");
  const [placementIndex, setPlacementIndex] = useState<number | null>(null);
  const [sessionPhase, setSessionPhase] = useState<SolverPhase>("setup");
  const [fen, setFen] = useState(EMPTY_FEN);
  const [solverColor, setSolverColor] = useState<Color>("w");
  const [lastMove, setLastMove] = useState<MoveTarget | null>(null);
  const [incorrectMove, setIncorrectMove] = useState<MovePair | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [moveTargets, setMoveTargets] = useState<string[]>([]);
  const [hintLevel, setHintLevel] = useState(0);
  const [hintSquare, setHintSquare] = useState<string | null>(null);
  const [hintText, setHintText] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [attemptsAllowed, setAttemptsAllowed] = useState(0);
  const [attemptsUsed, setAttemptsUsed] = useState(0);
  const [promotion, setPromotion] = useState<PromotionState | null>(null);
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const [result, setResult] = useState<Attempt | null>(null);
  const [reviewIndex, setReviewIndex] = useState(0);
  const [exploring, setExploring] = useState(false);
  const [exploreFen, setExploreFen] = useState<string | null>(null);
  const [exploreSelected, setExploreSelected] = useState<string | null>(null);
  const [exploreTargets, setExploreTargets] = useState<string[]>([]);
  const [exploreLastMove, setExploreLastMove] = useState<MoveTarget | null>(null);
  const [engineNote, setEngineNote] = useState<string | null>(null);
  const [modeSheetOpen, setModeSheetOpen] = useState(false);
  const [modeSheetView, setModeSheetView] = useState<"drill" | "lessons" | "daily">("drill");
  const [lessonTheme, setLessonTheme] = useState<ThemeId | null>(null);
  const [dailyProgress, setDailyProgress] = useState<{ target: number; completed: number } | null>(
    null,
  );
  const [dailySummary, setDailySummary] = useState<DailySummary | null>(null);
  const [emptyMessage, setEmptyMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [moveEntry, setMoveEntry] = useState("");
  const [moveEntryError, setMoveEntryError] = useState<string | null>(null);
  const [boardSize, setBoardSize] = useState<number | null>(null);

  const runIdRef = useRef(0);
  const runRef = useRef<RunContext | null>(null);
  const puzzleRef = useRef<Puzzle | null>(null);
  const sessionRef = useRef<SolverSession | null>(null);
  const hintLevelRef = useRef(0);
  const autoTimerRef = useRef<number | null>(null);
  const incorrectTimerRef = useRef<number | null>(null);
  const timeRemainingRef = useRef(0);
  const pendingStartRef = useRef(false);
  const pendingOptionsRef = useRef<StartOptions | undefined>(undefined);
  const startOptionsRef = useRef<StartOptions>({});
  const dailySessionRef = useRef<DailySession | null>(null);
  const initialisedRef = useRef(false);
  const layoutRef = useRef<HTMLDivElement>(null);
  const boardRowRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  const reviewSteps = useMemo(() => {
    if (!puzzle) return [];
    try {
      return buildReviewSteps(puzzle);
    } catch {
      return [];
    }
  }, [puzzle]);
  const reviewPosition = reviewSteps[reviewIndex];
  const boardFen =
    uiPhase === "review"
      ? exploring
        ? (exploreFen ?? reviewPosition?.fen ?? fen)
        : (reviewPosition?.fen ?? fen)
      : fen;
  const boardLastMove =
    uiPhase === "review"
      ? exploring
        ? exploreLastMove
        : reviewPosition?.move
          ? { from: reviewPosition.move.from, to: reviewPosition.move.to }
          : null
      : lastMove;
  const boardMovable: "none" | Color | "both" = promotion
    ? "none"
    : uiPhase === "review" && exploring
      ? "both"
      : uiPhase === "solving" && sessionPhase === "player"
        ? solverColor
        : "none";
  const boardSelected = exploring ? exploreSelected : selectedSquare;
  const boardTargets = exploring ? exploreTargets : moveTargets;
  const orientation = solverColor === "w" ? "white" : "black";
  const boardTheme = getBoardTheme(profile.settings.boardTheme);
  const evalRailReserved = profile.settings.showEvalBar;
  const evalBarVisible = active && uiPhase === "review" && evalRailReserved;
  const evaluation = useEngineEval({ fen: boardFen, enabled: evalBarVisible });
  const canInteract = uiPhase === "solving" && sessionPhase === "player" && !promotion;
  const activePlacement = profile.placement.status === "active";

  function primeAudio(): void {
    if (profileRef.current.settings.sound) unlockAudio();
  }

  function clearAutoTimer(): void {
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
  }

  function clearIncorrectMove(): void {
    if (incorrectTimerRef.current !== null) {
      window.clearTimeout(incorrectTimerRef.current);
      incorrectTimerRef.current = null;
    }
    setIncorrectMove(null);
  }

  function showIncorrectMove(move: MovePair): void {
    clearIncorrectMove();
    setIncorrectMove({ from: move.from, to: move.to });
    incorrectTimerRef.current = window.setTimeout(() => {
      incorrectTimerRef.current = null;
      setIncorrectMove(null);
    }, 700);
  }

  function clearSelection(): void {
    setSelectedSquare(null);
    setMoveTargets([]);
  }

  function syncSession(session: SolverSession): void {
    setFen(session.fen);
    setSessionPhase(session.phase);
    const last = session.lastMove;
    setLastMove(last ? { from: last.from, to: last.to } : null);
  }

  function hintThemeLabel(): string {
    const run = runRef.current;
    if (run?.theme) return getTheme(run.theme).name;
    const current = puzzleRef.current;
    return themeName(current ? primaryThemeForPuzzle(current.themes) : undefined);
  }

  function resetBoardState(): void {
    clearIncorrectMove();
    setResult(null);
    setEngineNote(null);
    setReviewIndex(0);
    setExploring(false);
    setExploreFen(null);
    setExploreSelected(null);
    setExploreTargets([]);
    setExploreLastMove(null);
    setSelectedSquare(null);
    setMoveTargets([]);
    setHintLevel(0);
    setHintSquare(null);
    setHintText(null);
    setFeedback(null);
    setAttemptsAllowed(0);
    setAttemptsUsed(0);
    setPromotion(null);
    setMoveEntry("");
    setMoveEntryError(null);
    setLastMove(null);
    setSessionPhase("setup");
    setFen(EMPTY_FEN);
  }

  function finishPuzzle(
    reason: AttemptReason,
    extras: {
      wrongMove?: string;
      wrongEvalCp?: number;
      bestEvalCp?: number;
      wrongFen?: string;
      bestLine?: string[];
      refutation?: string[];
      engineError?: string;
    } = {},
  ): void {
    const run = runRef.current;
    const session = sessionRef.current;
    const currentPuzzle = puzzleRef.current;
    if (!run || !session || !currentPuzzle) return;
    if (runIdRef.current !== run.runId || run.finished || !session.isFinished) return;

    run.finished = true;
    clearAutoTimer();
    timeRemainingRef.current = 0;
    const solved = reason === "solved" || reason === "alternate";
    const outcome = recordAttempt(profileRef.current, {
      puzzle: currentPuzzle,
      solved,
      reason,
      timeMs: Date.now() - (run.startedAt ?? Date.now()),
      hintsUsed: hintLevelRef.current,
      movesPlayed: session.movesPlayed.map((move) => move.uci),
      mode: run.attemptMode,
      ...(run.attemptMode === "placement" && run.placementTarget !== undefined
        ? { placementTarget: run.placementTarget }
        : {}),
      ...(extras.wrongMove ? { wrongMove: extras.wrongMove } : {}),
      ...(extras.wrongEvalCp !== undefined ? { wrongEvalCp: extras.wrongEvalCp } : {}),
      ...(extras.bestEvalCp !== undefined ? { bestEvalCp: extras.bestEvalCp } : {}),
      ...(extras.wrongFen ? { wrongFen: extras.wrongFen } : {}),
      ...(extras.bestLine ? { bestLine: extras.bestLine } : {}),
      ...(extras.refutation ? { refutation: extras.refutation } : {}),
    });
    profileRef.current = outcome.profile;
    setProfileStore(outcome.profile);

    const daily = dailySessionRef.current;
    if (daily && run.attemptMode === "daily") {
      daily.attemptIds.push(outcome.attempt.id);
      daily.completed += 1;
      setDailyProgress({ target: daily.target, completed: daily.completed });
    }

    setResult(outcome.attempt);
    setEngineNote(extras.engineError ?? null);
    setReviewIndex(Math.max(0, session.reviewSteps.length - 1));
    setExploring(false);
    setExploreFen(null);
    setExploreSelected(null);
    setExploreTargets([]);
    setExploreLastMove(null);
    setSelectedSquare(null);
    setMoveTargets([]);
    setHintSquare(null);
    setPromotion(null);
    setMoveEntry("");
    setMoveEntryError(null);
    setSessionPhase(session.phase);
    setUiPhase("review");
    setTimeLeft(null);
    setAnnouncement(
      reason === "alternate"
        ? "Solved. Your move was accepted as an equally winning alternative."
        : reason === "solved"
          ? "Solved."
          : reason === "hint3"
            ? "Missed. The move was revealed with hint 3."
            : reason === "timeout"
              ? "Missed. The clock ran out."
              : "Missed.",
    );
    const sound = profileRef.current.settings.sound;
    if (reason === "wrong") playIncorrect(sound);
    else if (solved) playSuccess(sound);
    else playMiss(sound);
    clearIncorrectMove();
  }

  function scheduleOpponentReply(run: RunContext, session: SolverSession): void {
    clearAutoTimer();
    autoTimerRef.current = window.setTimeout(() => {
      autoTimerRef.current = null;
      if (runIdRef.current !== run.runId || sessionRef.current !== session) return;
      try {
        const reply = session.applyOpponentReply();
        syncSession(session);
        playMove(profileRef.current.settings.sound);
        setAnnouncement(`Opponent plays ${reply.move.san}.`);
        if (reply.lineComplete) finishPuzzle("solved");
      } catch {
        run.finished = true;
        setSessionPhase("lost");
        setErrorMessage("The stored solution could not be replayed.");
        setUiPhase("error");
      }
    }, 380);
  }

  function beginPuzzle(options: StartOptions = {}): void {
    startOptionsRef.current = options;
    const previousProfile = profileRef.current;
    const oldRun = runRef.current;
    const oldPuzzle = puzzleRef.current;
    const discardId = oldRun && !oldRun.finished && oldPuzzle ? oldPuzzle.id : undefined;

    runIdRef.current += 1;
    const runId = runIdRef.current;
    if (oldRun) oldRun.finished = true;
    clearAutoTimer();
    runRef.current = null;
    puzzleRef.current = null;
    sessionRef.current = null;
    resetBoardState();
    setPuzzle(null);
    setRunMode("mixed");
    setPlacementIndex(null);

    // The Lichess working set and the player's imported puzzles are one
    // selection pool. Personal puzzles keep working even when the public set
    // is still loading or failed.
    const personalPuzzles = previousProfile.imports.puzzles;
    const pool = [...(dataset.data?.puzzles ?? []), ...personalPuzzles];
    if (pool.length === 0) {
      pendingStartRef.current = true;
      pendingOptionsRef.current = options;
      setUiPhase(dataset.status === "error" ? "error" : "loading");
      if (dataset.status === "error") {
        setErrorMessage(dataset.error ?? "Could not load puzzle data.");
      }
      return;
    }
    pendingStartRef.current = false;
    pendingOptionsRef.current = undefined;

    const now = new Date();
    const placementActive = previousProfile.placement.status === "active";
    const requestedDaily = options.daily === true;
    const daily = requestedDaily && !placementActive ? dailySessionRef.current : null;
    if (requestedDaily && !daily) startOptionsRef.current = {};
    const excluded = exclusionSet(previousProfile.attempts, {
      now,
      repeatSolvedDays: previousProfile.settings.repeatDays,
      reviewIds: new Set(previousProfile.reviews.map((entry) => entry.puzzleId)),
    });
    if (discardId) excluded.add(discardId);
    let attemptMode: AttemptMode;
    let theme: ThemeId | undefined;
    let targetRating = INITIAL_RATING;
    let placementStep: number | undefined;
    let placementTarget: number | undefined;
    let chosen: Puzzle | null = null;
    let normalSelection = true;
    let personalOnly = false;
    let biasEligible = false;

    if (placementActive) {
      placementStep = previousProfile.placement.step;
      placementTarget =
        PLACEMENT_TARGETS[placementStep] ??
        PLACEMENT_TARGETS[PLACEMENT_TARGETS.length - 1] ??
        INITIAL_RATING;
      targetRating = placementTarget;
      attemptMode = "placement";
    } else if (daily) {
      normalSelection = false;
      attemptMode = "daily";

      // 1. Due reviews from the session-start snapshot.
      while (!chosen && daily.reviewQueue.length > 0) {
        const reviewId = daily.reviewQueue.shift();
        if (!reviewId) continue;
        chosen = pool.find((puzzle) => puzzle.id === reviewId) ?? null;
      }

      // 2. Weak themes, rotating through the ranked pool.
      if (!chosen && daily.weakServed < daily.weakTarget && daily.weakThemes.length > 0) {
        const triedThemes = new Set<ThemeId>();
        while (!chosen && triedThemes.size < daily.weakThemes.length) {
          const weakTheme = daily.weakThemes[daily.weakIndex % daily.weakThemes.length];
          if (!weakTheme) break;
          daily.weakIndex += 1;
          triedThemes.add(weakTheme);
          const weakRating =
            previousProfile.themeRatings[weakTheme]?.rating ?? previousProfile.rating.rating - 100;
          chosen = selectPuzzle(pool, {
            targetRating: weakRating,
            theme: weakTheme,
            excludeIds: excluded,
          });
          if (chosen) {
            theme = weakTheme;
            targetRating = weakRating;
            daily.weakServed += 1;
          }
        }
        if (!chosen) daily.weakServed = daily.weakTarget;
      }

      // 3. Mixed fills the rest of the chosen length.
      if (!chosen) {
        targetRating = previousProfile.rating.rating;
        chosen = selectPuzzle(pool, {
          targetRating,
          excludeIds: excluded,
        });
      }
    } else {
      const storedMode = previousProfile.settings.trainingMode;
      const desired = options.mode ?? storedMode;
      const dueEntries = dueReviewEntries(previousProfile.reviews, now);
      let duePuzzle: Puzzle | null = null;
      for (const entry of dueEntries) {
        const candidate = pool.find((puzzle) => puzzle.id === entry.puzzleId);
        if (candidate) {
          duePuzzle = candidate;
          break;
        }
      }
      const wantsReview =
        duePuzzle !== null && (options.reviewOnly === true || desired === "mixed");

      if (wantsReview) {
        chosen = duePuzzle;
        attemptMode = "review";
      } else if (options.reviewOnly === true) {
        // The review queue is clear: end the review-only session and resume the
        // player's saved mode instead of leaving them on an empty screen.
        startOptionsRef.current = {};
        if (storedMode === "personal" && personalPuzzles.length > 0) {
          attemptMode = "personal";
          personalOnly = true;
        } else if (storedMode === "mixed" || storedMode === "personal") {
          attemptMode = "mixed";
          biasEligible = true;
        } else {
          theme = storedMode;
          attemptMode = storedMode;
        }
        const themeState = theme ? previousProfile.themeRatings[theme] : undefined;
        targetRating = theme
          ? (themeState?.rating ?? previousProfile.rating.rating - 100)
          : previousProfile.rating.rating;
      } else if (desired === "personal" && personalPuzzles.length > 0) {
        attemptMode = "personal";
        personalOnly = true;
        targetRating = previousProfile.rating.rating;
      } else if (desired === "personal") {
        // The saved mode may outlive the personal puzzles. Fall back to mixed
        // instead of leaving the trainer on an empty screen.
        attemptMode = "mixed";
        biasEligible = true;
        targetRating = previousProfile.rating.rating;
      } else if (desired !== "mixed") {
        theme = desired;
        attemptMode = desired;
        targetRating =
          previousProfile.themeRatings[theme]?.rating ?? previousProfile.rating.rating - 100;
      } else {
        attemptMode = "mixed";
        biasEligible = true;
        targetRating = previousProfile.rating.rating;
      }
    }

    if (!chosen && normalSelection) {
      if (biasEligible) {
        const share = previousProfile.settings.weakThemeShare;
        const weak = weakThemes(previousProfile);
        if (weak.length > 0 && share > 0 && Math.random() < share) {
          const weakTheme = weak[Math.floor(Math.random() * weak.length)];
          if (weakTheme) {
            chosen = selectPuzzle(pool, {
              targetRating:
                previousProfile.themeRatings[weakTheme]?.rating ??
                previousProfile.rating.rating - 100,
              theme: weakTheme,
              excludeIds: excluded,
            });
          }
        }
      }
      if (!chosen) {
        chosen = selectPuzzle(personalOnly ? personalPuzzles : pool, {
          targetRating,
          ...(theme ? { theme } : {}),
          excludeIds: excluded,
        });
      }
    }
    if (!chosen) {
      setRunMode(attemptMode);
      setPlacementIndex(placementStep ?? null);
      setEmptyMessage(
        daily
          ? "No puzzles are left for this daily session. Try another mode, or reset your data in Settings."
          : placementActive
          ? "No placement puzzles are available at this difficulty. You can skip the placement test and start training."
          : attemptMode === "personal"
            ? "No personal puzzles are left. Import recent games in Settings, or try another mode."
            : theme
              ? `No puzzles are left for ${getTheme(theme).name} right now. Try another mode, or come back once the repeat window has passed.`
              : "No unseen puzzles are left in the current window. Try again after your repeat window, or reset your data in Settings.",
      );
      setUiPhase("empty");
      return;
    }

    let session: SolverSession;
    try {
      session = new SolverSession(chosen);
    } catch {
      setErrorMessage("This puzzle could not be prepared.");
      setUiPhase("error");
      return;
    }

    const newRun: RunContext = {
      runId,
      attemptMode,
      ...(theme ? { theme } : {}),
      ...(placementStep !== undefined ? { placementTarget } : {}),
      timeLimitSec: previousProfile.settings.timeLimitSec,
      attemptsAllowed: previousProfile.settings.attemptsPerPuzzle,
      attemptsUsed: 0,
      startedAt: null,
      finished: false,
    };
    runRef.current = newRun;
    puzzleRef.current = chosen;
    sessionRef.current = session;
    hintLevelRef.current = 0;
    timeRemainingRef.current = newRun.timeLimitSec * 1000;
    setPuzzle(chosen);
    setRunMode(attemptMode);
    setPlacementIndex(placementStep ?? null);
    setAttemptsAllowed(newRun.attemptsAllowed);
    setAttemptsUsed(0);
    setFen(chosen.fen);
    setSolverColor(session.solverColor);
    setUiPhase("solving");
    setSessionPhase("setup");
    setTimeLeft(newRun.timeLimitSec > 0 ? newRun.timeLimitSec : null);
    setEmptyMessage("");
    setErrorMessage("");
    setAnnouncement("New puzzle loaded.");

    autoTimerRef.current = window.setTimeout(() => {
      autoTimerRef.current = null;
      if (runIdRef.current !== newRun.runId || sessionRef.current !== session) return;
      if (session.phase !== "setup") return;
      try {
        const setup = session.start();
        newRun.startedAt = Date.now();
        syncSession(session);
        playMove(previousProfile.settings.sound);
        setAnnouncement(`Opponent plays ${setup.san}. Your move.`);
        // Loading the 2 MB worker in the background keeps a wrong-move check
        // responsive without slowing down the next puzzle.
        void getEngine().prewarm().catch(() => undefined);
      } catch {
        newRun.finished = true;
        setSessionPhase("lost");
        setErrorMessage("This puzzle could not be started.");
        setUiPhase("error");
      }
    }, 460);
  }

  function startPlacement(): void {
    primeAudio();
    const next = setProfileStore((previous) => ({
      ...previous,
      placement: { status: "active", step: 0, startedAt: new Date().toISOString() },
    }));
    profileRef.current = next;
    beginPuzzle();
  }

  function skipPlacement(): void {
    primeAudio();
    const next = setProfileStore((previous) => ({
      ...previous,
      placement: { ...previous.placement, status: "skipped" },
    }));
    profileRef.current = next;
    beginPuzzle();
  }

  function stopPlacement(): void {
    if (profileRef.current.placement.status !== "active") return;
    primeAudio();
    const next = setProfileStore((previous) => ({
      ...previous,
      placement: { ...previous.placement, status: "skipped" },
    }));
    profileRef.current = next;
    beginPuzzle();
  }

  function openModeSheet(): void {
    setModeSheetView("drill");
    setModeSheetOpen(true);
  }

  function clearDailySession(): void {
    dailySessionRef.current = null;
    setDailyProgress(null);
  }

  function startDailySession(target: number): void {
    if (profileRef.current.placement.status === "active") return;
    primeAudio();
    setModeSheetOpen(false);
    setLessonTheme(null);
    setDailySummary(null);
    const plan = buildDailyPlan(profileRef.current, target);
    dailySessionRef.current = {
      target: plan.target,
      completed: 0,
      ratingBefore: profileRef.current.rating.rating,
      attemptIds: [],
      reviewQueue: plan.reviewQueue,
      weakTarget: plan.weakTarget,
      weakThemes: plan.weakThemes,
      weakServed: 0,
      weakIndex: 0,
    };
    setDailyProgress({ target: plan.target, completed: 0 });
    beginPuzzle({ daily: true });
  }

  function chooseMode(mode: TrainingMode): void {
    if (profileRef.current.placement.status === "active") return;
    primeAudio();
    const next = setProfileStore((previous) => ({
      ...previous,
      settings: { ...previous.settings, trainingMode: mode },
    }));
    profileRef.current = next;
    clearDailySession();
    setDailySummary(null);
    setModeSheetOpen(false);
    beginPuzzle({ mode });
  }

  function chooseReviewSession(): void {
    if (profileRef.current.placement.status === "active") return;
    if (dueReviewCount(profileRef.current.reviews) === 0) return;
    primeAudio();
    clearDailySession();
    setDailySummary(null);
    setModeSheetOpen(false);
    beginPuzzle({ reviewOnly: true });
  }

  function openLesson(theme: ThemeId): void {
    setModeSheetOpen(false);
    setLessonTheme(theme);
  }

  function drillFromLesson(theme: ThemeId): void {
    setLessonTheme(null);
    chooseMode(theme);
  }

  function handleAddToReview(): void {
    const currentPuzzle = puzzleRef.current;
    if (!currentPuzzle) return;
    const next = addPuzzleToReview(profileRef.current, currentPuzzle.id);
    if (next === profileRef.current) return;
    profileRef.current = next;
    setProfileStore(next);
    setAnnouncement("Added to reviews. It is due tomorrow.");
  }

  function openDailySummary(): void {
    const session = dailySessionRef.current;
    if (!session || session.completed < session.target) return;
    setDailySummary(
      buildDailySummary(
        profileRef.current,
        session.attemptIds,
        session.ratingBefore,
        session.target,
      ),
    );
  }

  function continueAfterDailySummary(): void {
    setDailySummary(null);
    clearDailySession();
    beginPuzzle();
  }

  function trainAgainAfterDailySummary(): void {
    const target = dailySummary?.target;
    setDailySummary(null);
    if (target) startDailySession(target);
  }

  function handleReviewNext(): void {
    if (
      runMode === "daily" &&
      dailyProgress !== null &&
      dailyProgress.completed >= dailyProgress.target
    ) {
      openDailySummary();
      return;
    }
    beginPuzzle(startOptionsRef.current);
  }

  function retryLoad(): void {
    if (dataset.status === "error" && pendingStartRef.current) {
      setUiPhase("loading");
      dataset.reload();
    } else {
      beginPuzzle(startOptionsRef.current);
    }
  }

  function handleHint(): void {
    primeAudio();
    const session = sessionRef.current;
    const run = runRef.current;
    if (!session || !run || uiPhase !== "solving" || session.phase !== "player" || promotion) return;
    setFeedback(null);
    const current = hintLevelRef.current;
    if (current === 0) {
      const expected = session.expectedPlayerMove;
      if (!expected) return;
      hintLevelRef.current = 1;
      setHintLevel(1);
      setHintSquare(expected.slice(0, 2));
      const message = `Hint 1: look at the piece on ${expected.slice(0, 2)}.`;
      setHintText(message);
      setAnnouncement(message);
      return;
    }
    if (current === 1) {
      hintLevelRef.current = 2;
      setHintLevel(2);
      setHintSquare(null);
      const message = `Hint 2: this puzzle is about ${hintThemeLabel()}.`;
      setHintText(message);
      setAnnouncement(message);
      return;
    }
    hintLevelRef.current = 3;
    setHintLevel(3);
    setHintSquare(null);
    const reveal = session.expectedPlayerMoveSan;
    setHintText(`Hint 3: the move is ${reveal ?? "shown in the solution"}.`);
    setAnnouncement("Hint 3 used. This attempt counts as a miss.");
    session.fail();
    finishPuzzle("hint3");
  }

  function trySolveMove(from: string, to: string, promotionPiece?: string): boolean {
    primeAudio();
    const session = sessionRef.current;
    const run = runRef.current;
    if (
      !session ||
      !run ||
      uiPhase !== "solving" ||
      session.phase !== "player" ||
      run.finished
    ) {
      return false;
    }
    clearIncorrectMove();
    // Personal puzzles ask for the imported-game engine line. Even a move the
    // engine would rate as equally winning is outside that exercise, so only
    // the stored line (or a checkmate) solves it.
    const personalPuzzle = puzzleRef.current ? isPersonalPuzzle(puzzleRef.current) : false;

    if (needsPromotion(session.fen, from, to) && !promotionPiece) {
      if (!isLegalMove(session.fen, { from, to, promotion: "q" })) {
        clearSelection();
        return false;
      }
      const piece = new Chess(session.fen).get(from as Square);
      setPromotion({ kind: "solve", from, to, color: piece?.color ?? solverColor });
      clearSelection();
      return true;
    }

    if (
      !isLegalMove(session.fen, {
        from,
        to,
        ...(promotionPiece ? { promotion: promotionPiece } : {}),
      })
    ) {
      setMoveEntryError("That move is not legal.");
      clearSelection();
      return false;
    }

    const beforeFen = session.fen;
    const played = session.playPlayerMove({
      from,
      to,
      ...(promotionPiece ? { promotion: promotionPiece } : {}),
    });
    if (played.kind !== "expected" && played.kind !== "alternate") {
      clearSelection();
      setMoveEntryError("That move is not legal.");
      return false;
    }

    clearSelection();
    setMoveEntryError(null);
    setFeedback(null);
    setHintSquare(null);
    if (hintLevelRef.current === 1) setHintText(null);
    syncSession(session);
    playMove(profileRef.current.settings.sound);
    const move = played.move;
    if (move) setAnnouncement(`You played ${move.san}.`);

    if (played.kind === "expected") {
      if (played.lineComplete) {
        finishPuzzle("solved");
      } else {
        scheduleOpponentReply(run, session);
      }
      return true;
    }

    if (played.checkmate) {
      session.acceptAlternate();
      finishPuzzle("alternate");
      return true;
    }

    const rejectAlternative = (extra: {
      bestEvalCp?: number;
      wrongEvalCp?: number;
      bestLine?: string[];
      refutation?: string[];
      engineError?: string;
    }): void => {
      run.attemptsUsed += 1;
      setAttemptsUsed(run.attemptsUsed);
      const remaining = Math.max(0, run.attemptsAllowed - run.attemptsUsed);
      if (remaining > 0) {
        session.retryRejectedAlternate();
        setUiPhase("solving");
        syncSession(session);
        if (move) showIncorrectMove(move);
        playIncorrect(profileRef.current.settings.sound);
        setFeedback("Not quite — try another move.");
        setAnnouncement(
          `Not quite. ${remaining} ${remaining === 1 ? "attempt" : "attempts"} left.`,
        );
        return;
      }
      session.rejectAlternate();
      finishPuzzle("wrong", {
        ...(move ? { wrongMove: move.san } : {}),
        ...(extra.bestEvalCp !== undefined ? { bestEvalCp: extra.bestEvalCp } : {}),
        ...(extra.wrongEvalCp !== undefined ? { wrongEvalCp: extra.wrongEvalCp } : {}),
        wrongFen: beforeFen,
        ...(extra.bestLine ? { bestLine: extra.bestLine } : {}),
        ...(extra.refutation ? { refutation: extra.refutation } : {}),
        ...(extra.engineError ? { engineError: extra.engineError } : {}),
      });
    };

    // Personal puzzles come from the engine's best line at an imported-game
    // mistake. Require that line exactly; no "equally winning" alternate check.
    if (personalPuzzle) {
      const currentPuzzle = puzzleRef.current;
      const personal =
        currentPuzzle && isPersonalPuzzle(currentPuzzle) ? currentPuzzle.personal : null;
      const bestLine = session.solution.slice(1);
      rejectAlternative({
        ...(personal ? { bestEvalCp: personal.evalBeforeCp } : {}),
        ...(bestLine.length > 0 ? { bestLine } : {}),
      });
      return true;
    }

    setUiPhase("checking");
    setEngineNote(null);
    setAnnouncement("Checking your move with Stockfish.");
    void (async () => {
      const check = await checkAlternative({
        beforeFen,
        afterFen: session.fen,
        solverColor: session.solverColor,
        checkmate: false,
        evaluator: getEngine(),
      });
      if (runIdRef.current !== run.runId || sessionRef.current !== session || run.finished) return;
      if (check.accepted) {
        session.acceptAlternate();
        finishPuzzle("alternate");
      } else {
        rejectAlternative({
          ...(check.beforeCp !== undefined ? { bestEvalCp: check.beforeCp } : {}),
          ...(check.afterCp !== undefined ? { wrongEvalCp: check.afterCp } : {}),
          ...(check.bestLine ? { bestLine: check.bestLine } : {}),
          ...(check.refutation ? { refutation: check.refutation } : {}),
          ...(check.error ? { engineError: check.error } : {}),
        });
      }
    })();
    return true;
  }

  function handleBoardSquareClick(square: string): void {
    if (promotion) return;
    if (uiPhase === "review") {
      if (exploring) handleExploreSquareClick(square);
      return;
    }
    if (uiPhase !== "solving") return;
    const session = sessionRef.current;
    if (!session || session.phase !== "player") return;

    if (selectedSquare) {
      if (square === selectedSquare) {
        clearSelection();
        return;
      }
      if (moveTargets.includes(square)) {
        trySolveMove(selectedSquare, square);
        return;
      }
    }

    if (isPlayerColor(session, square)) {
      setSelectedSquare(square);
      setMoveTargets(computeLegalTargets(session.fen, square));
    } else {
      clearSelection();
    }
  }

  function handleBoardDrop(from: string, to: string): boolean {
    if (promotion) return false;
    if (uiPhase === "review" && exploring) return tryExploreMove(from, to);
    if (uiPhase !== "solving") return false;
    return trySolveMove(from, to);
  }

  function requestPromotion(from: string, to: string): void {
    if (uiPhase === "solving") {
      const session = sessionRef.current;
      if (!session || session.phase !== "player") return;
      const piece = new Chess(session.fen).get(from as Square);
      if (!piece) return;
      if (!isLegalMove(session.fen, { from, to, promotion: "q" })) return;
      clearSelection();
      setPromotion({ kind: "solve", from, to, color: piece.color });
      return;
    }
    if (uiPhase === "review" && exploring) {
      const base = exploreFen ?? reviewPosition?.fen;
      if (!base) return;
      const piece = new Chess(base).get(from as Square);
      if (!piece) return;
      if (!isLegalMove(exploreFenForSide(base, piece.color), { from, to, promotion: "q" })) return;
      setExploreSelected(null);
      setExploreTargets([]);
      setPromotion({ kind: "explore", from, to, color: piece.color });
    }
  }

  function choosePromotion(piece: "q" | "r" | "b" | "n"): void {
    const pending = promotion;
    setPromotion(null);
    if (!pending) return;
    if (pending.kind === "solve") {
      trySolveMove(pending.from, pending.to, piece);
    } else {
      tryExploreMove(pending.from, pending.to, piece);
    }
  }

  function cancelPromotion(): void {
    setPromotion(null);
    clearSelection();
    setExploreSelected(null);
    setExploreTargets([]);
  }

  function handleMoveEntrySubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    primeAudio();
    if (!canInteract) return;
    const session = sessionRef.current;
    if (!session || session.phase !== "player") return;
    const text = moveEntry.trim();
    if (!text) return;

    const chess = new Chess(session.fen);
    try {
      const move = chess.move(text);
      setMoveEntry("");
      setMoveEntryError(null);
      trySolveMove(move.from, move.to, move.promotion);
    } catch {
      setMoveEntryError(`"${text}" is not a legal move in this position.`);
      setAnnouncement(`Illegal move: ${text}.`);
    }
  }

  function currentExploreFen(): string | null {
    return exploreFen ?? reviewPosition?.fen ?? null;
  }

  function handleExploreSquareClick(square: string): void {
    const base = currentExploreFen();
    if (!base) return;
    let chess: Chess;
    try {
      chess = new Chess(base);
    } catch {
      return;
    }
    const piece = chess.get(square as Square);

    if (exploreSelected) {
      if (square === exploreSelected) {
        setExploreSelected(null);
        setExploreTargets([]);
        return;
      }
      if (exploreTargets.includes(square)) {
        tryExploreMove(exploreSelected, square);
        return;
      }
    }
    if (piece) {
      setExploreSelected(square);
      setExploreTargets(computeLegalTargets(exploreFenForSide(base, piece.color), square));
    } else {
      setExploreSelected(null);
      setExploreTargets([]);
    }
  }

  function tryExploreMove(from: string, to: string, promotionPiece?: string): boolean {
    if (uiPhase !== "review" || !exploring) return false;
    const base = currentExploreFen();
    if (!base) return false;
    const moving = new Chess(base).get(from as Square);
    if (!moving) return false;
    const sideBase = exploreFenForSide(base, moving.color);

    if (needsPromotion(sideBase, from, to) && !promotionPiece) {
      if (!isLegalMove(sideBase, { from, to, promotion: "q" })) return false;
      setExploreSelected(null);
      setExploreTargets([]);
      setPromotion({ kind: "explore", from, to, color: moving.color });
      return true;
    }

    const chess = new Chess(sideBase);
    try {
      const move = chess.move({
        from,
        to,
        ...(promotionPiece ? { promotion: promotionPiece } : {}),
      });
      setExploreFen(chess.fen());
      setExploreLastMove({ from: move.from, to: move.to });
      setExploreSelected(null);
      setExploreTargets([]);
      playMove(profileRef.current.settings.sound);
      setAnnouncement(`Analysis move: ${move.san}.`);
      return true;
    } catch {
      setExploreSelected(null);
      setExploreTargets([]);
      return false;
    }
  }

  function toggleExplore(): void {
    primeAudio();
    if (exploring) {
      setExploring(false);
      setExploreFen(null);
      setExploreSelected(null);
      setExploreTargets([]);
      setExploreLastMove(null);
      setPromotion(null);
      return;
    }
    const step = reviewPosition;
    if (!step) return;
    setExploreFen(step.fen);
    setExploreSelected(null);
    setExploreTargets([]);
    setExploreLastMove(step.move ? { from: step.move.from, to: step.move.to } : null);
    setExploring(true);
  }

  function goToReviewStep(index: number): void {
    if (exploring) return;
    const max = Math.max(0, reviewSteps.length - 1);
    setReviewIndex(Math.min(Math.max(index, 0), max));
  }

  // First activation of the Train tab. The ref (not a cleanup) is intentional:
  // switching tabs must keep the current board, clock and review alive.
  useEffect(() => {
    if (!active || initialisedRef.current) return;
    initialisedRef.current = true;
    if (profileRef.current.placement.status === "pending") {
      setUiPhase("welcome");
      return;
    }
    const startWithReviews =
      profileRef.current.placement.status !== "active" &&
      dueReviewCount(profileRef.current.reviews) > 0;
    beginPuzzle(startWithReviews ? { reviewOnly: true } : {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // A start can be requested before the JSON has finished loading. This picks
  // it up once the data arrives, or surfaces the load error.
  useEffect(() => {
    if (!active || !pendingStartRef.current) return;
    if (dataset.status === "ready" && dataset.data) {
      const options = pendingOptionsRef.current;
      pendingStartRef.current = false;
      pendingOptionsRef.current = undefined;
      beginPuzzle(options);
    } else if (dataset.status === "error") {
      setErrorMessage(dataset.error ?? "Could not load puzzle data.");
      setUiPhase("error");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, dataset.status, dataset.data, dataset.error]);

  // The per-puzzle clock. It only runs while the player is actually on the
  // Train tab and it is their turn, so checking a theme or the settings does
  // not burn the time limit.
  useEffect(() => {
    const run = runRef.current;
    if (!run || run.timeLimitSec <= 0) {
      setTimeLeft(null);
      return;
    }
    if (
      !active ||
      modeSheetOpen ||
      lessonTheme !== null ||
      uiPhase !== "solving" ||
      sessionPhase !== "player" ||
      run.finished
    ) {
      return;
    }

    let cancelled = false;
    const startingRemaining = timeRemainingRef.current;
    const started = Date.now();
    const tick = (): void => {
      if (cancelled || runIdRef.current !== run.runId) return;
      const remaining = Math.max(0, startingRemaining - (Date.now() - started));
      timeRemainingRef.current = remaining;
      setTimeLeft(Math.ceil(remaining / 1000));
      if (remaining <= 0) {
        cancelled = true;
        const session = sessionRef.current;
        if (session && !session.isFinished && session.phase === "player") {
          session.fail();
          finishPuzzle("timeout");
        }
      }
    };
    tick();
    const interval = window.setInterval(tick, 200);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      if (runIdRef.current === run.runId) {
        timeRemainingRef.current = Math.max(0, startingRemaining - (Date.now() - started));
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, modeSheetOpen, lessonTheme, uiPhase, sessionPhase, puzzle?.id]);

  useEffect(() => {
    if (!active) {
      setModeSheetOpen(false);
      setLessonTheme(null);
    }
  }, [active]);

  const gameVisible =
    (uiPhase === "solving" || uiPhase === "checking" || uiPhase === "review") &&
    puzzle !== null;
  const statusTitle =
    uiPhase === "checking"
      ? "Checking your move"
      : uiPhase === "review"
        ? "Solution review"
        : sessionPhase === "player"
          ? "Your move"
          : sessionPhase === "opponent"
            ? "Opponent replies"
            : "Opponent to move";

  // The board is the one flexible square in the layout. Measure everything
  // metadata around it (toolbar, status line, dock) and size it to the space
  // that is left, so the screen never needs a vertical scrollbar.
  useLayoutEffect(() => {
    if (!active || !gameVisible) return;
    const layout = layoutRef.current;
    const row = boardRowRef.current;
    const toolbar = toolbarRef.current;
    const footer = footerRef.current;
    const panel = panelRef.current;
    if (!layout || !row || !toolbar || !footer || !panel) return;

    const measure = (): void => {
      const width = row.clientWidth;
      const height = layout.clientHeight;
      if (width <= 0 || height <= 0) return;
      const stacked = window.matchMedia("(max-width: 979px)").matches;
      const rowGap = Number.parseFloat(getComputedStyle(layout).rowGap) || 0;
      const reserved =
        toolbar.offsetHeight +
        footer.offsetHeight +
        rowGap * (stacked ? 3 : 2) +
        (stacked ? panel.offsetHeight : 0);
      // The eval rail sits beside the square in review. Reserve its width so
      // the board plus rail still fits the measured row.
      const rail = evalRailReserved ? 18 : 0;
      const next = Math.max(
        160,
        Math.min(620, Math.floor(Math.min(width - rail, height - reserved))),
      );
      setBoardSize((previous) => (previous === next ? previous : next));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(layout);
    observer.observe(toolbar);
    observer.observe(footer);
    observer.observe(panel);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [active, gameVisible, evalRailReserved]);

  const modeStats = useMemo(() => themeStats(profile), [profile]);
  const dailyWeakThemes = useMemo(() => weakThemes(profile), [profile]);
  const dueReviews = dueReviewCount(profile.reviews);
  const pickerMode: AttemptMode =
    runMode === "review" || runMode === "daily" ? runMode : profile.settings.trainingMode;
  const dailyPosition = dailyProgress
    ? uiPhase === "solving" || uiPhase === "checking"
      ? Math.min(dailyProgress.completed + 1, dailyProgress.target)
      : dailyProgress.completed
    : 0;
  const dailyComplete =
    runMode === "daily" &&
    dailyProgress !== null &&
    dailyProgress.completed >= dailyProgress.target;
  const modeLabel =
    runMode === "placement"
      ? uiPhase === "solving" && placementIndex !== null
        ? `Placement · ${placementIndex + 1} of ${PLACEMENT_TOTAL}`
        : "Placement test"
      : runMode === "daily"
        ? dailyProgress
          ? `Daily · ${dailyPosition} of ${dailyProgress.target}`
          : "Daily session"
      : runMode === "review"
        ? "Reviews"
        : runMode === "personal"
          ? "Personal puzzles"
          : runMode === "mixed"
            ? "Mixed tactics"
            : getTheme(runMode).name;
  const playerLabel = initialTurnLabel(solverColor);
  const hintButtonLabel =
    hintLevel <= 0 ? "Hint" : hintLevel === 1 ? "More hint" : "Show move (miss)";
  const inProgress = uiPhase === "solving" || uiPhase === "checking";

  return (
    <section className="train-screen">
      {uiPhase === "welcome" && (
        <div className="welcome">
          <div className="welcome-copy">
            <p className="eyebrow">Tactics trainer</p>
            <h1>
              See the pattern.
              <br />
              <em>Find the move.</em>
            </h1>
            <p className="welcome-lede">
              A focused routine for club players. Every puzzle belongs to a named idea, and the
              difficulty follows your rating instead of a fixed ladder.
            </p>
            <div className="welcome-actions">
              <button type="button" className="button primary" onClick={startPlacement}>
                Start placement test
                <IconChevronRight />
              </button>
              <button type="button" className="button ghost" onClick={skipPlacement}>
                Skip — start at {formatRating(INITIAL_RATING)}
              </button>
            </div>
            <dl className="welcome-mini-facts" aria-label="At a glance">
              <div>
                <dt>15</dt>
                <dd>named themes</dd>
              </div>
              <div>
                <dt>21k</dt>
                <dd>Lichess puzzles</dd>
              </div>
              <div>
                <dt>±150</dt>
                <dd>rating window</dd>
              </div>
            </dl>
            <p className="fine-print">
              Ten puzzles, about five minutes. Results sync to your Portal account.
            </p>
          </div>

          <aside className="welcome-board" aria-label="What you get">
            <div className="welcome-rook" aria-hidden="true">
              <span className="welcome-rook-grid" />
              <span className="welcome-rook-piece">♜</span>
            </div>
            <div className="welcome-facts">
              <div>
                <span className="fact-number">15</span>
                <span className="fact-label">named themes</span>
              </div>
              <div>
                <span className="fact-number">21k</span>
                <span className="fact-label">Lichess puzzles</span>
              </div>
              <div>
                <span className="fact-number">±150</span>
                <span className="fact-label">rating window</span>
              </div>
            </div>
            <p className="welcome-note">
              Portal account: training history syncs across your devices.
            </p>
          </aside>
        </div>
      )}

      {uiPhase === "loading" && (
        <div className="state-card">
          <span className="spinner" aria-hidden="true" />
          <h2>Loading the puzzle set…</h2>
          <p>21,000 positions, checked and ready for offline solving after this first load.</p>
        </div>
      )}

      {uiPhase === "error" && (
        <div className="state-card">
          <p className="eyebrow">Something interrupted training</p>
          <h2>The puzzle set didn&rsquo;t load.</h2>
          <p>{errorMessage || "The puzzle data could not be fetched."}</p>
          <button type="button" className="button primary" onClick={retryLoad}>
            <IconRefresh />
            Try again
          </button>
        </div>
      )}

      {uiPhase === "empty" && (
        <div className="state-card">
          <p className="eyebrow">Nothing in the pool</p>
          <h2>No puzzles available for this mode</h2>
          <p>{emptyMessage}</p>
          <div className="state-actions">
            {activePlacement ? (
              <button type="button" className="button primary" onClick={stopPlacement}>
                Leave placement and train
              </button>
            ) : (
              <button type="button" className="button primary" onClick={openModeSheet}>
                Choose another mode
              </button>
            )}
            <button type="button" className="button ghost" onClick={() => beginPuzzle(startOptionsRef.current)}>
              Try again
            </button>
          </div>
        </div>
      )}

      {gameVisible && puzzle && (
        <div className="train-layout" ref={layoutRef}>
          <h1 className="sr-only">Tactics training</h1>

          <div className="train-toolbar" ref={toolbarRef}>
            <button
              type="button"
              className="mode-select"
              onClick={openModeSheet}
              disabled={runMode === "placement" || uiPhase === "checking"}
              aria-haspopup="dialog"
              aria-label={`Training mode: ${modeLabel}. ${
                runMode === "placement" ? "Placement in progress" : "Change mode"
              }`}
              title={
                runMode === "placement"
                  ? "Finish or leave the placement test to change mode"
                  : "Choose a training mode"
              }
            >
              <span className="mode-select-copy">
                <span className="eyebrow">Training</span>
                <strong>{modeLabel}</strong>
              </span>
              {runMode !== "placement" && <IconChevronDown />}
            </button>
            <div
              className="rating-badge"
              role="group"
              aria-label={`Overall rating ${formatRating(profile.rating.rating)}`}
            >
              <span className="eyebrow">Rating</span>
              <strong>{formatRating(profile.rating.rating)}</strong>
            </div>
          </div>

          <div className="board-row" ref={boardRowRef}>
            <div className={`board-eval-layout ${evalRailReserved ? "has-eval" : ""}`}>
              {evalRailReserved &&
                (evalBarVisible ? (
                  <EvalBar
                    key={puzzle?.id ?? "none"}
                    evaluation={evaluation}
                    solverColor={solverColor}
                  />
                ) : (
                  <div className="eval-rail-placeholder" aria-hidden="true" />
                ))}
              <div
                className="board-shell"
                style={boardSize ? { width: `${boardSize}px` } : undefined}
              >
              <ChessBoard
                fen={boardFen}
                orientation={orientation}
                theme={boardTheme}
                movable={boardMovable}
                selected={boardSelected}
                legalTargets={boardTargets}
                showLegalMoves={profile.settings.showLegalMoves}
                lastMove={boardLastMove}
                incorrectMove={incorrectMove}
                hintSquare={uiPhase === "solving" ? hintSquare : null}
                onSquareClick={handleBoardSquareClick}
                onDrop={handleBoardDrop}
                onPromotionRequest={requestPromotion}
              />
                {promotion && (
                  <PromotionPicker
                    color={promotion.color}
                    onSelect={choosePromotion}
                    onCancel={cancelPromotion}
                  />
                )}
              </div>
            </div>
          </div>

          <div className="board-footer" ref={footerRef}>
            <h2 className="board-status">
              <span
                className={`turn-dot ${solverColor === "w" ? "is-white" : "is-black"}`}
                aria-hidden="true"
              />
              <span>{statusTitle}</span>
            </h2>
            <span className="board-meta">
              Rated {puzzle.rating}
              <span className="board-meta-sep">·</span>
              You play {playerLabel}
            </span>
            {uiPhase === "solving" && timeLeft !== null && (
              <span className={`clock ${timeLeft <= 15 ? "is-low" : ""}`}>
                <IconClock />
                {formatClock(timeLeft)}
              </span>
            )}
          </div>

          <aside className="panel" ref={panelRef} aria-label="Puzzle controls">
            {uiPhase === "review" && result ? (
              <ReviewDock
                result={result}
                profile={profile}
                reviewSteps={reviewSteps}
                reviewIndex={reviewIndex}
                exploring={exploring}
                engineNote={engineNote}
                evaluation={evaluation}
                onStep={goToReviewStep}
                onToggleExplore={toggleExplore}
                onNext={handleReviewNext}
                onAddToReview={handleAddToReview}
                onStopPlacement={activePlacement ? stopPlacement : undefined}
                sessionComplete={dailyComplete}
              />
            ) : (
              <SolveDock
                checking={uiPhase === "checking"}
                canInteract={canInteract}
                attemptsAllowed={attemptsAllowed}
                attemptsUsed={attemptsUsed}
                feedback={feedback}
                hintButtonLabel={hintButtonLabel}
                hintLevel={hintLevel}
                hintText={hintText}
                moveEntry={moveEntry}
                moveEntryError={moveEntryError}
                placementIndex={placementIndex}
                runMode={runMode}
                onHint={handleHint}
                onMoveEntryChange={setMoveEntry}
                onMoveEntrySubmit={handleMoveEntrySubmit}
                onStopPlacement={stopPlacement}
              />
            )}
            <p className="panel-footnote">
              <span className="sr-only">Screen reader announcement: </span>
              <span aria-live="polite" aria-atomic="true">
                {announcement}
              </span>
            </p>
          </aside>
        </div>
      )}

      <Modal
        open={modeSheetOpen}
        title={
          modeSheetView === "lessons"
            ? "Theme lessons"
            : modeSheetView === "daily"
              ? "Daily session"
              : "Choose a training mode"
        }
        onClose={() => setModeSheetOpen(false)}
        wide
      >
        <div className="mode-sheet-head">
          <p className="modal-lede">
            {modeSheetView === "lessons"
              ? "Pick a theme to read its lesson, then drill it."
              : modeSheetView === "daily"
                ? "Reviews due first, then weak themes, then mixed."
                : "Mixed follows your overall rating; themes use their own."}
          </p>
          {modeSheetView === "drill" ? (
            <button
              type="button"
              className="button ghost compact mode-sheet-action"
              onClick={() => setModeSheetView("lessons")}
            >
              <IconBook />
              Lessons
            </button>
          ) : (
            <button
              type="button"
              className="button ghost compact mode-sheet-action"
              onClick={() => setModeSheetView("drill")}
            >
              Back to modes
            </button>
          )}
        </div>

        <div className="mode-grid">
          {modeSheetView === "drill" ? (
            <>
              <button
                type="button"
                className={`mode-tile ${pickerMode === "mixed" ? "is-selected" : ""}`}
                onClick={() => chooseMode("mixed")}
                aria-pressed={pickerMode === "mixed"}
              >
                <strong>Mixed</strong>
                <span className="mode-tile-meta">Rated {formatRating(profile.rating.rating)}</span>
              </button>
              <button
                type="button"
                className={`mode-tile ${pickerMode === "review" ? "is-selected" : ""}`}
                onClick={chooseReviewSession}
                aria-pressed={pickerMode === "review"}
                aria-label={`Reviews: ${dueReviews} due now`}
                disabled={dueReviews === 0}
              >
                <strong>Reviews</strong>
                <span className="mode-tile-meta">
                  {dueReviews > 0 ? `${dueReviews} due` : "None due"}
                </span>
              </button>
              <button
                type="button"
                className={`mode-tile ${pickerMode === "daily" ? "is-selected" : ""}`}
                onClick={() => setModeSheetView("daily")}
                aria-pressed={pickerMode === "daily"}
                aria-label="Daily session: choose a length"
              >
                <strong>Daily</strong>
                <span className="mode-tile-meta">Choose length</span>
              </button>
              <button
                type="button"
                className={`mode-tile ${pickerMode === "personal" ? "is-selected" : ""}`}
                onClick={() => chooseMode("personal")}
                aria-pressed={pickerMode === "personal"}
                aria-label={`Personal puzzles: ${profile.imports.puzzles.length} generated`}
                disabled={profile.imports.puzzles.length === 0}
              >
                <strong>Personal</strong>
                <span className="mode-tile-meta">
                  {profile.imports.puzzles.length > 0
                    ? `${profile.imports.puzzles.length} from your games`
                    : "Import games in Settings"}
                </span>
              </button>
              {THEMES.map((theme) => {
                const stat = modeStats[theme.id];
                const mastery = themeMastery(profile, theme.id);
                return (
                  <button
                    key={theme.id}
                    type="button"
                    className={`mode-tile ${pickerMode === theme.id ? "is-selected" : ""} ${
                      mastery.mastered ? "is-mastered" : ""
                    }`}
                    onClick={() => chooseMode(theme.id)}
                    aria-pressed={pickerMode === theme.id}
                  >
                    <strong>{theme.name}</strong>
                    <span className="mode-tile-meta">
                      {mastery.mastered
                        ? `Mastered${stat.rating !== undefined ? ` · ${formatRating(stat.rating)}` : ""}`
                        : stat.rating !== undefined
                          ? `Rated ${formatRating(stat.rating)}`
                          : "Not started"}
                    </span>
                  </button>
                );
              })}
            </>
          ) : modeSheetView === "daily" ? (
            DAILY_LENGTHS.map((length) => (
              <button
                key={length}
                type="button"
                className="mode-tile"
                onClick={() => startDailySession(length)}
                aria-label={`Start a ${length}-puzzle daily session`}
              >
                <strong>{length} puzzles</strong>
                <span className="mode-tile-meta">{DAILY_LENGTH_LABELS[length]}</span>
              </button>
            ))
          ) : (
            THEMES.map((theme) => (
              <button
                key={theme.id}
                type="button"
                className="mode-tile"
                onClick={() => openLesson(theme.id)}
                aria-label={`Read the ${theme.name} lesson`}
              >
                <strong>{theme.name}</strong>
                <span className="mode-tile-meta">Read lesson</span>
              </button>
            ))
          )}
        </div>

        {modeSheetView === "daily" && (
          <div className="daily-setup">
            <p className="daily-plan">
              {dueReviews > 0
                ? `${dueReviews} due ${dueReviews === 1 ? "review" : "reviews"} first.`
                : "No reviews due."}
              {" "}Weak themes:{" "}
              <strong>
                {dailyWeakThemes.length > 0
                  ? dailyWeakThemes.map((themeId) => getTheme(themeId).name).join(", ")
                  : "none yet"}
              </strong>
              . Then mixed.
            </p>
            <p className="daily-note">
              Weak-theme slots take {Math.round(profile.settings.weakThemeShare * 100)}% of the
              puzzles left after due reviews; the rest are mixed. The pool is your lowest-accuracy
              tried themes that are not mastered.
            </p>
          </div>
        )}

        {inProgress && (
          <p className="callout warning">
            {modeSheetView === "drill"
              ? "Choosing a mode starts a new puzzle and discards the current one."
              : modeSheetView === "daily"
                ? "Starting a daily session discards the current puzzle."
                : "Starting a drill from a lesson discards the current puzzle."}
          </p>
        )}
      </Modal>

      <LessonDialog
        themeId={lessonTheme}
        boardTheme={boardTheme}
        onClose={() => setLessonTheme(null)}
        onDrill={drillFromLesson}
      />

      <DailySummaryDialog
        summary={dailySummary}
        onClose={() => setDailySummary(null)}
        onContinue={continueAfterDailySummary}
        onAgain={trainAgainAfterDailySummary}
      />
    </section>
  );
}
