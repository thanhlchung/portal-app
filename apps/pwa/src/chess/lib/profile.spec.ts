import { describe, expect, it } from "vitest";
import type { Puzzle } from "@chess/core";
import {
  PLACEMENT_TOTAL,
  createDefaultProfile,
  addPuzzleToReview,
  dueReviewCount,
  dueReviewEntries,
  isPersonalPuzzle,
  parseProfile,
  recordAttempt,
  type Attempt,
  type Profile,
} from "./profile.ts";

const puzzle: Puzzle = {
  id: "puzzle-1",
  fen: "7k/1P6/8/8/8/8/8/K7 b - - 0 1",
  moves: ["h8g8", "b7b8q"],
  rating: 1500,
  ratingDeviation: 80,
  popularity: 95,
  themes: ["fork", "quietMove", "mate"],
};

function activePlacementProfile(): Profile {
  return {
    ...createDefaultProfile(new Date("2026-05-01T00:00:00.000Z")),
    placement: { status: "active", step: 0, startedAt: "2026-05-01T00:00:00.000Z" },
  };
}

describe("recordAttempt", () => {
  it("updates the overall and mapped theme ratings", () => {
    const profile = createDefaultProfile();
    const outcome = recordAttempt(profile, {
      puzzle,
      solved: true,
      reason: "solved",
      timeMs: 4200,
      hintsUsed: 0,
      movesPlayed: ["h8g8", "b7b8q"],
      mode: "mixed",
    });
    expect(outcome.profile.rating.rating).toBeGreaterThan(profile.rating.rating);
    expect(outcome.attempt.ratingAfter).toBe(outcome.profile.rating.rating);
    expect(outcome.attempt.ratingDelta).toBeCloseTo(
      outcome.profile.rating.rating - profile.rating.rating,
      6,
    );
    expect(outcome.attempt.themes).toEqual(["fork", "mating-pattern", "quiet-move"]);
    expect(outcome.profile.themeRatings.fork?.rating).toBeGreaterThan(1300);
    expect(outcome.profile.themeRatings["quiet-move"]?.rating).toBeGreaterThan(1300);
    expect(outcome.profile.attempts).toHaveLength(1);
  });

  it("lowers the rating after a miss and records the reason", () => {
    const profile = createDefaultProfile();
    const outcome = recordAttempt(profile, {
      puzzle,
      solved: false,
      reason: "wrong",
      timeMs: 1600,
      hintsUsed: 0,
      movesPlayed: ["h8g8", "b7b8n"],
      mode: "fork",
      wrongMove: "b8=N",
      wrongEvalCp: -200,
      bestEvalCp: 600,
      now: new Date("2026-05-02T10:00:00.000Z"),
    });
    expect(outcome.profile.rating.rating).toBeLessThan(profile.rating.rating);
    expect(outcome.attempt).toMatchObject({
      solved: false,
      reason: "wrong",
      mode: "fork",
      wrongMove: "b8=N",
      wrongEvalCp: -200,
      bestEvalCp: 600,
      timeMs: 1600,
    });
    expect(outcome.attempt.createdAt).toBe("2026-05-02T10:00:00.000Z");
  });

  it("advances an active placement and finishes it on the tenth puzzle", () => {
    let profile: Profile = activePlacementProfile();
    for (let index = 0; index < PLACEMENT_TOTAL; index += 1) {
      const outcome = recordAttempt(profile, {
        puzzle,
        solved: index % 2 === 0,
        reason: index % 2 === 0 ? "solved" : "wrong",
        timeMs: 1000,
        hintsUsed: 0,
        movesPlayed: ["h8g8", "b7b8q"],
        mode: "placement",
        placementTarget: 1400,
      });
      profile = outcome.profile;
      expect(outcome.attempt.placementStep).toBe(index);
      expect(outcome.attempt.placementTarget).toBe(1400);
    }
    expect(profile.placement).toMatchObject({ status: "done", step: PLACEMENT_TOTAL });
    expect(profile.placement.completedAt).toBeTruthy();
    expect(profile.attempts).toHaveLength(PLACEMENT_TOTAL);
  });

  it("does not start a placement that is not active", () => {
    const profile = createDefaultProfile();
    const outcome = recordAttempt(profile, {
      puzzle,
      solved: true,
      reason: "solved",
      timeMs: 1000,
      hintsUsed: 0,
      movesPlayed: [],
      mode: "placement",
      placementTarget: 1200,
    });
    expect(outcome.profile.placement.status).toBe("pending");
    expect(outcome.attempt.placementStep).toBeUndefined();
  });

  it("queues a failed puzzle for review tomorrow", () => {
    const now = new Date("2026-05-02T10:00:00.000Z");
    const profile = createDefaultProfile(new Date("2026-05-01T00:00:00.000Z"));
    const outcome = recordAttempt(profile, {
      puzzle,
      solved: false,
      reason: "wrong",
      timeMs: 1000,
      hintsUsed: 0,
      movesPlayed: ["h8g8"],
      mode: "mixed",
      now,
    });
    expect(outcome.profile.reviews).toEqual([
      {
        puzzleId: puzzle.id,
        addedAt: now.toISOString(),
        dueAt: "2026-05-03T10:00:00.000Z",
        intervalDays: 1,
        step: 0,
        lapses: 0,
      },
    ]);
    expect(dueReviewCount(outcome.profile.reviews, now)).toBe(0);
    expect(dueReviewCount(outcome.profile.reviews, new Date("2026-05-03T10:00:00.000Z"))).toBe(1);
  });

  it("does not queue a solved puzzle, but advances one already in review", () => {
    const now = new Date("2026-05-02T10:00:00.000Z");
    const profile = createDefaultProfile(new Date("2026-05-01T00:00:00.000Z"));
    const solved = recordAttempt(profile, {
      puzzle,
      solved: true,
      reason: "solved",
      timeMs: 1000,
      hintsUsed: 0,
      movesPlayed: [],
      mode: "mixed",
      now,
    });
    expect(solved.profile.reviews).toEqual([]);

    const queued = addPuzzleToReview(profile, puzzle.id, now);
    const advanced = recordAttempt(queued, {
      puzzle,
      solved: true,
      reason: "solved",
      timeMs: 1000,
      hintsUsed: 0,
      movesPlayed: [],
      mode: "review",
      now,
    });
    expect(advanced.profile.reviews[0]).toMatchObject({
      puzzleId: puzzle.id,
      step: 1,
      intervalDays: 3,
      lapses: 0,
    });
    expect(advanced.profile.reviews[0]?.dueAt).toBe("2026-05-05T10:00:00.000Z");
  });

  it("adds a puzzle manually once and lists due entries oldest first", () => {
    const now = new Date("2026-05-02T10:00:00.000Z");
    const profile = createDefaultProfile(new Date("2026-05-01T00:00:00.000Z"));
    const added = addPuzzleToReview(profile, puzzle.id, now);
    expect(added.reviews).toHaveLength(1);
    expect(addPuzzleToReview(added, puzzle.id, now)).toBe(added);

    const older = {
      ...added.reviews[0]!,
      puzzleId: "older",
      dueAt: "2026-05-01T10:00:00.000Z",
    };
    expect(
      dueReviewEntries([added.reviews[0]!, older], new Date("2026-05-03T10:00:00.000Z")).map(
        (entry) => entry.puzzleId,
      ),
    ).toEqual([
      "older",
      puzzle.id,
    ]);
  });
});

describe("personal puzzle identity", () => {
  it("distinguishes personal puzzles from the normal pool", () => {
    expect(isPersonalPuzzle(puzzle)).toBe(false);
    const personal = {
      ...puzzle,
      personal: {
        gameId: "lich:g1",
        platform: "lichess",
        username: "alice",
        moveNumber: 24,
        moveSan: "Qxf6",
        playedMove: "Qxf6",
        bestMove: "Qxf6",
        evalBeforeCp: 300,
        evalAfterCp: 250,
        phase: "middlegame",
        timePressure: false,
        kind: "blunder",
        themeEstimate: true,
      },
    };
    expect(isPersonalPuzzle(personal)).toBe(true);
  });
});

describe("profile persistence", () => {
  it("round-trips a valid profile", () => {
    const original = createDefaultProfile(new Date("2026-05-01T00:00:00.000Z"));
    const parsed = parseProfile(JSON.stringify(original));
    expect(parsed).toEqual(original);
  });

  it("normalises invalid settings instead of trusting them", () => {
    const raw = {
      ...createDefaultProfile(),
      settings: {
        sound: "loud",
        boardTheme: "neon",
        repeatDays: 999,
        timeLimitSec: -1,
        showLegalMoves: "yes",
        trainingMode: "nonsense",
      },
    };
    const parsed = parseProfile(JSON.stringify(raw));
    expect(parsed?.settings).toEqual({
      sound: true,
      boardTheme: "green",
      repeatDays: 30,
      timeLimitSec: 0,
      attemptsPerPuzzle: 3,
      showLegalMoves: true,
      showEvalBar: true,
      trainingMode: "mixed",
      weakThemeShare: 0.4,
      playDifficulty: "club",
      playShowEval: false,
      playShowBestMove: false,
      playConfirmMove: true,
    });
  });

  it("defaults attempts per puzzle for older profiles and keeps a valid custom value", () => {
    const legacy = {
      ...createDefaultProfile(),
      settings: {
        sound: true,
        boardTheme: "green",
        repeatDays: 30,
        timeLimitSec: 0,
        trainingMode: "mixed",
      },
    };
    expect(parseProfile(JSON.stringify(legacy))?.settings.attemptsPerPuzzle).toBe(3);
    expect(parseProfile(JSON.stringify(legacy))?.settings.showLegalMoves).toBe(true);
    expect(parseProfile(JSON.stringify(legacy))?.settings.showEvalBar).toBe(true);
    expect(parseProfile(JSON.stringify(legacy))?.settings.playDifficulty).toBe("club");
    expect(parseProfile(JSON.stringify(legacy))?.settings.playShowEval).toBe(false);
    expect(parseProfile(JSON.stringify(legacy))?.settings.playShowBestMove).toBe(false);
    expect(parseProfile(JSON.stringify(legacy))?.settings.playConfirmMove).toBe(true);

    const custom = {
      ...legacy,
      settings: {
        ...legacy.settings,
        attemptsPerPuzzle: 7,
        showLegalMoves: false,
        playDifficulty: "expert",
        playShowEval: true,
        playConfirmMove: false,
      },
    };
    const parsed = parseProfile(JSON.stringify(custom));
    expect(parsed?.settings.attemptsPerPuzzle).toBe(7);
    expect(parsed?.settings.showLegalMoves).toBe(false);
    expect(parsed?.settings.playDifficulty).toBe("expert");
    expect(parsed?.settings.playShowEval).toBe(true);
    // The old combined switch migrates to the new best-move option.
    expect(parsed?.settings.playShowBestMove).toBe(true);
    expect(parsed?.settings.playConfirmMove).toBe(false);

    expect(
      parseProfile(JSON.stringify({ ...custom, settings: { ...custom.settings, playDifficulty: "nonsense" } }))
        ?.settings.playDifficulty,
    ).toBe("club");
  });

  it("parses imported-game state and drops corrupt rows", () => {
    const original = createDefaultProfile(new Date("2026-05-01T00:00:00.000Z"));
    original.imports.accounts = [{ platform: "lichess", username: "Alice", linkedAt: "2026-05-02T00:00:00.000Z" }];
    original.imports.games = [
      {
        id: "lichess:g1",
        platform: "lichess",
        username: "Alice",
        pgn: "1. e4 e5",
        playerColor: "w",
        result: "win",
        status: "queued",
      },
    ];
    original.imports.puzzles = [
      {
        id: "personal:lichess:g1:2",
        fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        moves: ["e2e4", "e7e5"],
        rating: 1500,
        ratingDeviation: 200,
        popularity: 0,
        themes: ["fork"],
        personal: {
          gameId: "lichess:g1",
          platform: "lichess",
          username: "Alice",
          moveNumber: 1,
          moveSan: "e4",
          playedMove: "e2e4",
          bestMove: "d2d4",
          evalBeforeCp: 0,
          evalAfterCp: -300,
          phase: "opening",
          timePressure: false,
          kind: "blunder",
          themeEstimate: true,
        },
      },
    ];
    const raw = JSON.parse(JSON.stringify(original));
    raw.imports.games.push({ id: "bad", platform: "lichess" });
    raw.imports.puzzles.push({ id: "bad" });
    const parsed = parseProfile(JSON.stringify(raw));
    expect(parsed?.imports.accounts).toEqual(original.imports.accounts);
    expect(parsed?.imports.games).toEqual(original.imports.games);
    expect(parsed?.imports.puzzles).toEqual(original.imports.puzzles);
  });

  it("accepts personal as a saved training mode", () => {
    const raw = JSON.parse(JSON.stringify(createDefaultProfile()));
    raw.settings.trainingMode = "personal";
    expect(parseProfile(JSON.stringify(raw))?.settings.trainingMode).toBe("personal");
  });

  it("rejects corrupt or future data", () => {
    expect(parseProfile("{not json")).toBeNull();
    expect(parseProfile(JSON.stringify({ ...createDefaultProfile(), version: 2 }))).toBeNull();
    expect(parseProfile(JSON.stringify({ version: 1 }))).toBeNull();
  });

  it("starts with an empty review queue and filters corrupt review rows", () => {
    const original = createDefaultProfile(new Date("2026-05-01T00:00:00.000Z"));
    expect(original.reviews).toEqual([]);
    const parsed = parseProfile(
      JSON.stringify({
        ...original,
        reviews: [
          { ...original, nope: true },
          {
            puzzleId: "puzzle-1",
            addedAt: "2026-05-01T00:00:00.000Z",
            dueAt: "2026-05-02T00:00:00.000Z",
            intervalDays: 1,
            step: 0,
            lapses: 0,
          },
          {
            puzzleId: "puzzle-1",
            addedAt: "2026-05-01T00:00:00.000Z",
            dueAt: "2026-05-04T00:00:00.000Z",
            intervalDays: 3,
            step: 1,
            lapses: 1,
          },
        ],
      }),
    );
    expect(parsed?.reviews).toHaveLength(1);
    expect(parsed?.reviews[0]?.puzzleId).toBe("puzzle-1");
    expect(parsed?.reviews[0]?.intervalDays).toBe(1);
  });

  it("keeps attempts that have a puzzle id", () => {
    const attempt = {
      id: "a",
      puzzleId: "puzzle-1",
      solved: true,
      reason: "solved",
      timeMs: 1000,
      hintsUsed: 0,
      movesPlayed: [],
      createdAt: "2026-05-01T00:00:00.000Z",
      mode: "mixed",
      themes: [],
      puzzleRating: 1200,
      ratingBefore: 1300,
      ratingAfter: 1310,
      ratingDelta: 10,
    } satisfies Attempt;
    const parsed = parseProfile(
      JSON.stringify({ ...createDefaultProfile(), attempts: [attempt, { nope: true }] }),
    );
    expect(parsed?.attempts).toHaveLength(1);
    expect(parsed?.attempts[0]?.puzzleId).toBe("puzzle-1");
  });
});
