import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ChessExplanationError,
  buildExplanationContext,
  buildExplanationMessages,
  buildTemplateExplanation,
  estimateInputTokens,
  explanationCostMicros,
  explanationCacheKey,
  invalidExplanationMoves,
  llmConfigFromEnv,
  llmConfigured,
  maxExplanationCostMicros,
  validateExplanation,
  type ExplanationInput,
} from "./chess-explain.js";

const FEN = "rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR b KQkq - 0 1";
const IDEA: ExplanationInput = {
  puzzleId: "test-idea",
  kind: "idea",
  fen: FEN,
  solverColor: "w",
  solution: ["e7e5", "d2d4"],
  theme: "Fork",
};
const WRONG: ExplanationInput = {
  puzzleId: "test-wrong",
  kind: "wrong",
  fen: FEN,
  solverColor: "w",
  solution: ["e7e5", "d2d4"],
  wrongMove: "g4",
  refutation: ["d8h4"],
  bestEvalCp: 20,
  wrongEvalCp: -100000,
  theme: "Hanging piece",
};

describe("explanation grounding", () => {
  it("replays the legal line and exposes only SAN/UCI from that line", () => {
    const context = buildExplanationContext(IDEA);
    assert.deepEqual(context.solutionSan, ["e5", "d4"]);
    assert.deepEqual(context.solverLineSan, ["d4"]);
    assert.ok(context.allowedMoves.includes("d4"));
    assert.ok(context.allowedMoves.includes("e7e5"));
    const messages = buildExplanationMessages(context);
    assert.match(messages.system, /allowed SAN/i);
    assert.match(messages.user, /Winning line \(SAN\): d4/);
  });

  it("includes the player's wrong move and the engine refutation", () => {
    const context = buildExplanationContext(WRONG);
    assert.equal(context.wrongMoveSan, "g4");
    assert.deepEqual(context.refutationSan, ["Qh4#"]);
    const template = buildTemplateExplanation(context);
    assert.match(template, /g4/);
    assert.match(template, /d4/);
    assert.match(template, /Qh4#/);
  });

  it("rejects an illegal solution or wrong move", () => {
    assert.throws(
      () =>
        buildExplanationContext({
          ...IDEA,
          solution: ["e7e5", "d2d5"],
        }),
      (error: unknown) => error instanceof ChessExplanationError && error.code === "invalid_line",
    );
    assert.throws(
      () => buildExplanationContext({ ...WRONG, wrongMove: "Qh5" }),
      (error: unknown) => error instanceof ChessExplanationError && error.code === "invalid_move",
    );
  });

  it("accepts only moves named in the supplied legal lines", () => {
    const context = buildExplanationContext(WRONG);
    const good = "The key idea is a fork. Your move g4 allows Qh4#, while d4 is the best move.";
    assert.deepEqual(invalidExplanationMoves(good, context), []);
    assert.deepEqual(invalidExplanationMoves("The key idea is a fork. Play Qh5 instead!", context), ["Qh5"]);
    assert.equal(validateExplanation(good, context), true);
    assert.equal(validateExplanation("Play Qh5.", context), false);
  });

  it("uses a deterministic template without an API key", () => {
    const deepseek = llmConfigFromEnv({
      EXPLANATION_LLM_API_KEY: "test",
      EXPLANATION_LLM_BASE_URL: "https://api.deepseek.com",
      EXPLANATION_LLM_MODEL: "deepseek-flash",
      EXPLANATION_LLM_THINKING: "disabled",
    });
    assert.equal(deepseek.thinking, "disabled");
    assert.equal(deepseek.baseUrl, "https://api.deepseek.com");
    const config = llmConfigFromEnv({});
    assert.equal(llmConfigured(config), false);
    assert.equal(config.baseUrl, "https://api.openai.com/v1");
    const template = buildTemplateExplanation(buildExplanationContext(IDEA));
    assert.match(template, /Fork/);
    assert.match(template, /d4/);
    assert.doesNotMatch(template, /Qh5/);
  });

  it("prices and reserves the maximum output budget conservatively", () => {
    const config = { ...llmConfigFromEnv({ EXPLANATION_MONTHLY_BUDGET_USD: "5" }), maxOutputTokens: 200 };
    const promptTokens = estimateInputTokens("a".repeat(400));
    const max = maxExplanationCostMicros(promptTokens, config);
    assert.ok(promptTokens > 100, "conservative input estimate");
    assert.equal(max, explanationCostMicros(promptTokens, 200, config));
    assert.ok(max > 0);
    assert.equal(
      explanationCacheKey(buildExplanationContext(IDEA), "model-a"),
      explanationCacheKey(buildExplanationContext(IDEA), "model-a"),
    );
    assert.notEqual(
      explanationCacheKey(buildExplanationContext(IDEA), "model-a"),
      explanationCacheKey(buildExplanationContext(IDEA), "model-b"),
    );
  });
});
