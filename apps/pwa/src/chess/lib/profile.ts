import {
  createReviewSchedule,
  freshRating,
  isReviewDue,
  isThemeId,
  puzzleResult,
  reviewAfterAttempt,
  themesForPuzzle,
  updateRating,
  type AttemptReason,
  type BoardThemeId,
  type Color,
  type Puzzle,
  type RatingState,
  type ReviewSchedule,
  type ThemeId,
  type TrainingMode,
} from "@chess/core";
import {
  DEFAULT_PLAY_DIFFICULTY,
  isPlayDifficulty,
  type PlayDifficultyId,
} from "./play";

export type PlacementStatus = "pending" | "active" | "done" | "skipped";
export type AttemptMode = TrainingMode | "placement" | "review" | "daily";
export type ImportPlatform = "lichess" | "chess.com";
export type ImportResult = "win" | "loss" | "draw";
export type ImportGameStatus = "queued" | "analyzing" | "done" | "error";

export interface LinkedAccount {
  platform: ImportPlatform;
  username: string;
  linkedAt: string;
  lastImportedAt?: string;
}

export interface ImportedGame {
  id: string;
  platform: ImportPlatform;
  username: string;
  url?: string;
  pgn: string;
  playedAt?: string;
  timeControl?: string;
  playerColor: Color;
  playerRating?: number;
  opponent?: string;
  result: ImportResult;
  status: ImportGameStatus;
  error?: string;
  blunders?: number;
  missedWins?: number;
  puzzlesCreated?: number;
  analyzedAt?: string;
}

export interface PersonalPuzzleSource {
  gameId: string;
  platform: ImportPlatform;
  username: string;
  url?: string;
  playedAt?: string;
  moveNumber: number;
  moveSan: string;
  playedMove: string;
  bestMove: string;
  evalBeforeCp: number;
  evalAfterCp: number;
  phase: "opening" | "middlegame" | "endgame";
  timePressure: boolean;
  kind: "blunder" | "missed-win";
  /** Theme tags are heuristic from the move, not engine-classified. */
  themeEstimate: true;
}

export interface PersonalPuzzle extends Puzzle {
  personal: PersonalPuzzleSource;
}

/**
 * Personal puzzles come from the engine's best line at a flagged moment.
 * Finding that exact line is the exercise; a different equally-winning move is
 * not accepted as a solve (unlike the normal puzzle pool).
 */
export function isPersonalPuzzle(puzzle: Puzzle): puzzle is PersonalPuzzle {
  return "personal" in puzzle && puzzle.personal !== undefined;
}

export interface ImportState {
  accounts: LinkedAccount[];
  games: ImportedGame[];
  puzzles: PersonalPuzzle[];
}

export interface Settings {
  sound: boolean;
  boardTheme: BoardThemeId;
  /** Solved puzzles stay out of normal selection for this many days. */
  repeatDays: number;
  /** 0 disables the clock. */
  timeLimitSec: number;
  /** Wrong moves allowed before a puzzle is recorded as a miss. */
  attemptsPerPuzzle: number;
  /** Show dots/rings on squares the selected piece can legally move to. */
  showLegalMoves: boolean;
  /** Show the Stockfish evaluation rail in review; never while solving. */
  showEvalBar: boolean;
  trainingMode: TrainingMode;
  /** Share of normal mixed practice reserved for the weakest themes. */
  weakThemeShare: number;
  /** Stockfish strength preset for Play mode. */
  playDifficulty: PlayDifficultyId;
  /** Show the live evaluation rail while playing (off by default to avoid spoilers). */
  playShowEval: boolean;
  /** Show Stockfish's best move and board arrow while playing. */
  playShowBestMove: boolean;
  /** Ask for confirmation after the player's move before Stockfish replies. */
  playConfirmMove: boolean;
}

export interface Placement {
  status: PlacementStatus;
  /** Number of completed placement puzzles, 0..10. */
  step: number;
  startedAt?: string;
  completedAt?: string;
}

export interface Attempt {
  id: string;
  puzzleId: string;
  solved: boolean;
  reason: AttemptReason;
  timeMs: number;
  hintsUsed: number;
  /** UCI moves actually made, including the setup and auto-played replies. */
  movesPlayed: string[];
  createdAt: string;
  mode: AttemptMode;
  themes: ThemeId[];
  puzzleRating: number;
  ratingBefore: number;
  ratingAfter: number;
  ratingDelta: number;
  placementStep?: number;
  placementTarget?: number;
  wrongMove?: string;
  wrongEvalCp?: number;
  bestEvalCp?: number;
  /** FEN immediately before the rejected move. */
  wrongFen?: string;
  /** Engine best line from that position, in UCI. */
  bestLine?: string[];
  /** Engine refutation line after a rejected move, in UCI. */
  refutation?: string[];
}

export interface ReviewEntry extends ReviewSchedule {
  puzzleId: string;
  addedAt: string;
}

export interface Profile {
  version: 1;
  createdAt: string;
  rating: RatingState;
  themeRatings: Partial<Record<ThemeId, RatingState>>;
  attempts: Attempt[];
  reviews: ReviewEntry[];
  settings: Settings;
  placement: Placement;
  imports: ImportState;
}

export const PLACEMENT_TOTAL = 10;

/**
 * Ten target ratings spanning the audience, mixed so a placement does not feel
 * like a monotonous ladder. The attempt's actual puzzle can be up to ±150 away
 * (widening if necessary), and that actual rating is what Glicko-2 uses.
 */
export const PLACEMENT_TARGETS: readonly number[] = [
  1000, 1300, 1600, 1900, 1100, 1400, 1700, 900, 1200, 1500,
];

export const DEFAULT_SETTINGS: Settings = {
  sound: true,
  boardTheme: "green",
  repeatDays: 30,
  timeLimitSec: 0,
  attemptsPerPuzzle: 3,
  showLegalMoves: true,
  showEvalBar: true,
  trainingMode: "mixed",
  weakThemeShare: 0.4,
  playDifficulty: DEFAULT_PLAY_DIFFICULTY,
  playShowEval: false,
  playShowBestMove: false,
  playConfirmMove: true,
};

export const ALLOWED_WEAK_THEME_SHARES = [0, 0.2, 0.4, 0.6, 0.8] as const;

export const ALLOWED_TIME_LIMITS = [0, 60, 120, 180, 300] as const;
export const ALLOWED_REPEAT_DAYS = [1, 7, 14, 30, 60, 90] as const;
export const MIN_ATTEMPTS_PER_PUZZLE = 1;
export const MAX_ATTEMPTS_PER_PUZZLE = 99;
export const ALLOWED_BOARD_THEMES: readonly BoardThemeId[] = [
  "green",
  "blue",
  "walnut",
  "slate",
];

export function createDefaultProfile(now: Date = new Date()): Profile {
  return {
    version: 1,
    createdAt: now.toISOString(),
    rating: freshRating(),
    themeRatings: {},
    attempts: [],
    reviews: [],
    settings: { ...DEFAULT_SETTINGS },
    placement: { status: "pending", step: 0 },
    imports: { accounts: [], games: [], puzzles: [] },
  };
}

export interface RecordAttemptInput {
  puzzle: Puzzle;
  solved: boolean;
  reason: AttemptReason;
  timeMs: number;
  hintsUsed: number;
  movesPlayed: string[];
  mode: AttemptMode;
  placementTarget?: number;
  wrongMove?: string;
  wrongEvalCp?: number;
  bestEvalCp?: number;
  wrongFen?: string;
  bestLine?: string[];
  refutation?: string[];
  now?: Date;
}

export interface RecordedAttempt {
  profile: Profile;
  attempt: Attempt;
}

export function newAttemptId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Apply one finished attempt: update overall and theme Glicko-2 ratings, append
 * the attempt, advance an active placement, and schedule review. A miss enters
 * the review queue (or resets an existing entry); a success advances an
 * existing entry. Pure: the caller persists the returned profile.
 */
export function recordAttempt(profile: Profile, input: RecordAttemptInput): RecordedAttempt {
  const now = input.now ?? new Date();
  const score: 0 | 1 = input.solved ? 1 : 0;
  const puzzle = input.puzzle;
  const themeIds = themesForPuzzle(puzzle.themes, puzzle);
  const priorOverall = profile.rating;
  const nextOverall = updateRating(priorOverall, [puzzleResult(puzzle, score)]);

  const nextThemeRatings: Partial<Record<ThemeId, RatingState>> = { ...profile.themeRatings };
  for (const themeId of themeIds) {
    const prior = profile.themeRatings[themeId] ?? priorOverall;
    nextThemeRatings[themeId] = updateRating(prior, [puzzleResult(puzzle, score)]);
  }

  let placement = profile.placement;
  let placementStep: number | undefined;
  if (profile.placement.status === "active") {
    const step = profile.placement.step;
    placementStep = step;
    placement = {
      ...profile.placement,
      status: step + 1 >= PLACEMENT_TOTAL ? "done" : "active",
      step: step + 1,
      ...(step + 1 >= PLACEMENT_TOTAL ? { completedAt: now.toISOString() } : {}),
    };
  }

  const attempt: Attempt = {
    id: newAttemptId(),
    puzzleId: puzzle.id,
    solved: input.solved,
    reason: input.reason,
    timeMs: Math.max(0, Math.round(input.timeMs)),
    hintsUsed: Math.max(0, Math.min(3, Math.round(input.hintsUsed))),
    movesPlayed: input.movesPlayed,
    createdAt: now.toISOString(),
    mode: input.mode,
    themes: themeIds,
    puzzleRating: puzzle.rating,
    ratingBefore: priorOverall.rating,
    ratingAfter: nextOverall.rating,
    ratingDelta: nextOverall.rating - priorOverall.rating,
    ...(placementStep !== undefined ? { placementStep } : {}),
    ...(input.placementTarget !== undefined ? { placementTarget: input.placementTarget } : {}),
    ...(input.wrongMove ? { wrongMove: input.wrongMove } : {}),
    ...(input.wrongEvalCp !== undefined ? { wrongEvalCp: input.wrongEvalCp } : {}),
    ...(input.bestEvalCp !== undefined ? { bestEvalCp: input.bestEvalCp } : {}),
    ...(input.wrongFen ? { wrongFen: input.wrongFen } : {}),
    ...(input.bestLine && input.bestLine.length > 0 ? { bestLine: input.bestLine } : {}),
    ...(input.refutation && input.refutation.length > 0
      ? { refutation: input.refutation }
      : {}),
  };

  const reviewIndex = profile.reviews.findIndex((entry) => entry.puzzleId === puzzle.id);
  let reviews = profile.reviews;
  if (reviewIndex !== -1) {
    const existing = profile.reviews[reviewIndex];
    if (existing) {
      const scheduled = reviewAfterAttempt(existing, input.solved, now);
      reviews = profile.reviews.map((entry, index) =>
        index === reviewIndex ? { ...entry, ...scheduled } : entry,
      );
    }
  } else if (!input.solved) {
    reviews = [
      ...profile.reviews,
      {
        puzzleId: puzzle.id,
        addedAt: now.toISOString(),
        ...createReviewSchedule(now),
      },
    ];
  }

  return {
    profile: {
      ...profile,
      rating: nextOverall,
      themeRatings: nextThemeRatings,
      attempts: [...profile.attempts, attempt],
      reviews,
      placement,
    },
    attempt,
  };
}

/** Due entries, oldest first. */
export function dueReviewEntries(
  reviews: readonly ReviewEntry[],
  now: Date = new Date(),
): ReviewEntry[] {
  return reviews
    .filter((entry) => isReviewDue(entry, now))
    .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
}

export function dueReviewCount(reviews: readonly ReviewEntry[], now: Date = new Date()): number {
  return dueReviewEntries(reviews, now).length;
}

/** Add a puzzle to the spaced-review queue if it is not already there. */
export function addPuzzleToReview(
  profile: Profile,
  puzzleId: string,
  now: Date = new Date(),
): Profile {
  if (profile.reviews.some((entry) => entry.puzzleId === puzzleId)) return profile;
  return {
    ...profile,
    reviews: [
      ...profile.reviews,
      {
        puzzleId,
        addedAt: now.toISOString(),
        ...createReviewSchedule(now),
      },
    ],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isRatingState(value: unknown): value is RatingState {
  return (
    isRecord(value) &&
    isFiniteNumber(value.rating) &&
    isFiniteNumber(value.deviation) &&
    isFiniteNumber(value.volatility)
  );
}

function isReviewEntry(value: unknown): value is ReviewEntry {
  return (
    isRecord(value) &&
    typeof value.puzzleId === "string" &&
    typeof value.addedAt === "string" &&
    typeof value.dueAt === "string" &&
    Number.isFinite(Date.parse(value.dueAt)) &&
    isFiniteNumber(value.intervalDays) &&
    value.intervalDays >= 0 &&
    Number.isInteger(value.step) &&
    (value.step as number) >= 0 &&
    Number.isInteger(value.lapses) &&
    (value.lapses as number) >= 0 &&
    (value.lastReviewedAt === undefined || typeof value.lastReviewedAt === "string")
  );
}

function isImportPlatform(value: unknown): value is ImportPlatform {
  return value === "lichess" || value === "chess.com";
}

function isColor(value: unknown): value is Color {
  return value === "w" || value === "b";
}

function isImportResult(value: unknown): value is ImportResult {
  return value === "win" || value === "loss" || value === "draw";
}

function parseLinkedAccount(value: unknown): LinkedAccount | null {
  if (!isRecord(value) || !isImportPlatform(value.platform) || typeof value.username !== "string") {
    return null;
  }
  if (!value.username.trim() || typeof value.linkedAt !== "string") return null;
  return {
    platform: value.platform,
    username: value.username,
    linkedAt: value.linkedAt,
    ...(typeof value.lastImportedAt === "string" ? { lastImportedAt: value.lastImportedAt } : {}),
  };
}

function parseImportedGame(value: unknown): ImportedGame | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    !isImportPlatform(value.platform) ||
    typeof value.username !== "string" ||
    typeof value.pgn !== "string" ||
    !isColor(value.playerColor) ||
    !isImportResult(value.result)
  ) {
    return null;
  }
  const status: ImportGameStatus =
    value.status === "analyzing" || value.status === "done" || value.status === "error"
      ? value.status
      : "queued";
  return {
    id: value.id,
    platform: value.platform,
    username: value.username,
    pgn: value.pgn,
    playerColor: value.playerColor,
    result: value.result,
    status,
    ...(typeof value.url === "string" ? { url: value.url } : {}),
    ...(typeof value.playedAt === "string" ? { playedAt: value.playedAt } : {}),
    ...(typeof value.timeControl === "string" ? { timeControl: value.timeControl } : {}),
    ...(typeof value.playerRating === "number" ? { playerRating: value.playerRating } : {}),
    ...(typeof value.opponent === "string" ? { opponent: value.opponent } : {}),
    ...(typeof value.error === "string" ? { error: value.error } : {}),
    ...(typeof value.blunders === "number" ? { blunders: value.blunders } : {}),
    ...(typeof value.missedWins === "number" ? { missedWins: value.missedWins } : {}),
    ...(typeof value.puzzlesCreated === "number" ? { puzzlesCreated: value.puzzlesCreated } : {}),
    ...(typeof value.analyzedAt === "string" ? { analyzedAt: value.analyzedAt } : {}),
  };
}

function parsePersonalPuzzle(value: unknown): PersonalPuzzle | null {
  if (!isRecord(value) || !isRecord(value.personal)) return null;
  if (
    typeof value.id !== "string" ||
    typeof value.fen !== "string" ||
    !Array.isArray(value.moves) ||
    !value.moves.every((move) => typeof move === "string") ||
    !isFiniteNumber(value.rating) ||
    !isFiniteNumber(value.ratingDeviation) ||
    !isFiniteNumber(value.popularity) ||
    !Array.isArray(value.themes) ||
    !value.themes.every((theme) => typeof theme === "string")
  ) {
    return null;
  }
  const source = value.personal;
  if (
    typeof source.gameId !== "string" ||
    !isImportPlatform(source.platform) ||
    typeof source.username !== "string" ||
    !isFiniteNumber(source.moveNumber) ||
    typeof source.moveSan !== "string" ||
    typeof source.playedMove !== "string" ||
    typeof source.bestMove !== "string" ||
    !isFiniteNumber(source.evalBeforeCp) ||
    !isFiniteNumber(source.evalAfterCp) ||
    (source.phase !== "opening" && source.phase !== "middlegame" && source.phase !== "endgame") ||
    typeof source.timePressure !== "boolean" ||
    (source.kind !== "blunder" && source.kind !== "missed-win")
  ) {
    return null;
  }
  return {
    id: value.id,
    fen: value.fen,
    moves: value.moves,
    rating: value.rating,
    ratingDeviation: value.ratingDeviation,
    popularity: value.popularity,
    themes: value.themes,
    personal: {
      gameId: source.gameId,
      platform: source.platform,
      username: source.username,
      moveNumber: source.moveNumber,
      moveSan: source.moveSan,
      playedMove: source.playedMove,
      bestMove: source.bestMove,
      evalBeforeCp: source.evalBeforeCp,
      evalAfterCp: source.evalAfterCp,
      phase: source.phase,
      timePressure: source.timePressure,
      kind: source.kind,
      themeEstimate: true,
      ...(typeof source.url === "string" ? { url: source.url } : {}),
      ...(typeof source.playedAt === "string" ? { playedAt: source.playedAt } : {}),
    },
  };
}

function parseImportState(value: unknown): ImportState {
  if (!isRecord(value)) return { accounts: [], games: [], puzzles: [] };
  const accounts: LinkedAccount[] = [];
  if (Array.isArray(value.accounts)) {
    for (const item of value.accounts) {
      const account = parseLinkedAccount(item);
      if (account && !accounts.some((entry) => entry.platform === account.platform && entry.username.toLowerCase() === account.username.toLowerCase())) {
        accounts.push(account);
      }
    }
  }
  const games: ImportedGame[] = [];
  if (Array.isArray(value.games)) {
    for (const item of value.games) {
      const game = parseImportedGame(item);
      if (game && !games.some((entry) => entry.id === game.id)) games.push(game);
    }
  }
  const puzzles: PersonalPuzzle[] = [];
  if (Array.isArray(value.puzzles)) {
    for (const item of value.puzzles) {
      const puzzle = parsePersonalPuzzle(item);
      if (puzzle && !puzzles.some((entry) => entry.id === puzzle.id)) puzzles.push(puzzle);
    }
  }
  return { accounts, games, puzzles };
}

export function parseProfile(raw: string): Profile | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value) || value.version !== 1) return null;
  if (typeof value.createdAt !== "string") return null;
  if (!isRatingState(value.rating)) return null;
  if (!isRecord(value.settings) || !isRecord(value.placement)) return null;
  if (!Array.isArray(value.attempts)) return null;

  const settings: Settings = {
    sound: typeof value.settings.sound === "boolean" ? value.settings.sound : DEFAULT_SETTINGS.sound,
    boardTheme: ALLOWED_BOARD_THEMES.includes(value.settings.boardTheme as BoardThemeId)
      ? (value.settings.boardTheme as BoardThemeId)
      : DEFAULT_SETTINGS.boardTheme,
    repeatDays: (ALLOWED_REPEAT_DAYS as readonly number[]).includes(
      value.settings.repeatDays as number,
    )
      ? (value.settings.repeatDays as number)
      : DEFAULT_SETTINGS.repeatDays,
    timeLimitSec: (ALLOWED_TIME_LIMITS as readonly number[]).includes(
      value.settings.timeLimitSec as number,
    )
      ? (value.settings.timeLimitSec as number)
      : DEFAULT_SETTINGS.timeLimitSec,
    attemptsPerPuzzle:
      Number.isInteger(value.settings.attemptsPerPuzzle) &&
      (value.settings.attemptsPerPuzzle as number) >= MIN_ATTEMPTS_PER_PUZZLE &&
      (value.settings.attemptsPerPuzzle as number) <= MAX_ATTEMPTS_PER_PUZZLE
        ? (value.settings.attemptsPerPuzzle as number)
        : DEFAULT_SETTINGS.attemptsPerPuzzle,
    showLegalMoves:
      typeof value.settings.showLegalMoves === "boolean"
        ? value.settings.showLegalMoves
        : DEFAULT_SETTINGS.showLegalMoves,
    showEvalBar:
      typeof value.settings.showEvalBar === "boolean"
        ? value.settings.showEvalBar
        : DEFAULT_SETTINGS.showEvalBar,
    trainingMode:
      value.settings.trainingMode === "mixed" ||
      value.settings.trainingMode === "personal" ||
      (typeof value.settings.trainingMode === "string" &&
        isThemeId(value.settings.trainingMode))
        ? (value.settings.trainingMode as TrainingMode)
        : DEFAULT_SETTINGS.trainingMode,
    weakThemeShare: (ALLOWED_WEAK_THEME_SHARES as readonly number[]).includes(
      value.settings.weakThemeShare as number,
    )
      ? (value.settings.weakThemeShare as number)
      : DEFAULT_SETTINGS.weakThemeShare,
    playDifficulty: isPlayDifficulty(value.settings.playDifficulty)
      ? value.settings.playDifficulty
      : DEFAULT_SETTINGS.playDifficulty,
    playShowEval:
      typeof value.settings.playShowEval === "boolean"
        ? value.settings.playShowEval
        : DEFAULT_SETTINGS.playShowEval,
    // Profiles created while "Live evaluation & best move" was one switch keep
    // their best-move hint; otherwise the new hint starts off.
    playShowBestMove:
      typeof value.settings.playShowBestMove === "boolean"
        ? value.settings.playShowBestMove
        : value.settings.playShowEval === true,
    playConfirmMove:
      typeof value.settings.playConfirmMove === "boolean"
        ? value.settings.playConfirmMove
        : DEFAULT_SETTINGS.playConfirmMove,
  };
  if (!["pending", "active", "done", "skipped"].includes(value.placement.status as string)) {
    return null;
  }
  if (!isFiniteNumber(value.placement.step)) return null;

  const reviews: ReviewEntry[] = [];
  if (Array.isArray(value.reviews)) {
    for (const item of value.reviews) {
      if (isReviewEntry(item) && !reviews.some((entry) => entry.puzzleId === item.puzzleId)) {
        reviews.push(item);
      }
    }
  }

  return {
    version: 1,
    createdAt: String(value.createdAt),
    rating: value.rating,
    themeRatings: isRecord(value.themeRatings)
      ? (Object.fromEntries(
          Object.entries(value.themeRatings).filter(([, rating]) => isRatingState(rating)),
        ) as Partial<Record<ThemeId, RatingState>>)
      : {},
    attempts: value.attempts.filter(
      (attempt): attempt is Attempt => isRecord(attempt) && typeof attempt.puzzleId === "string",
    ),
    reviews,
    settings,
    placement: {
      status: value.placement.status as PlacementStatus,
      step: Math.floor(value.placement.step),
      ...(typeof value.placement.startedAt === "string"
        ? { startedAt: value.placement.startedAt }
        : {}),
      ...(typeof value.placement.completedAt === "string"
        ? { completedAt: value.placement.completedAt }
        : {}),
    },
    imports: parseImportState(value.imports),
  };
}
