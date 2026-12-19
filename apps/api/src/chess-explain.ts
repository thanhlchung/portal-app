import { createHash } from "node:crypto";
import { Chess, type Move } from "chess.js";

/**
 * FR-7: engine-grounded coach explanations.
 *
 * The client supplies the position, stored/engine line and the player's move
 * plus evaluations. This module validates every move by replaying it with
 * chess.js, builds a deliberately constrained prompt, and checks that any move
 * the model names is one of the legal moves it was given. If anything is not
 * grounded, the caller falls back to a deterministic template.
 */
export const EXPLANATION_PROMPT_VERSION = "explain-v2";
export const DEFAULT_MAX_OUTPUT_TOKENS = 250;
export const DEFAULT_MONTHLY_BUDGET_USD = 5;

export type ExplanationKind = "idea" | "wrong";
export type ExplanationSource = "llm" | "template";
export type ExplanationFallbackReason = "no_key" | "budget" | "provider_error" | "invalid_answer";

export interface ExplanationInput {
  puzzleId: string;
  kind: ExplanationKind;
  fen: string;
  solverColor: "w" | "b";
  solution: string[];
  wrongMove?: string;
  wrongFen?: string;
  bestLine?: string[];
  refutation?: string[];
  bestEvalCp?: number;
  wrongEvalCp?: number;
  theme?: string;
}

export interface ExplanationContext {
  puzzleId: string;
  kind: ExplanationKind;
  fen: string;
  solverColor: "w" | "b";
  theme?: string;
  setupSan: string;
  solutionSan: string[];
  solverLineSan: string[];
  /** Position the explanation is about: the start for "idea", the miss for "wrong". */
  positionFen: string;
  wrongMoveSan?: string;
  /** Best engine line from positionFen, in SAN. */
  bestLineSan: string[];
  refutationSan: string[];
  bestEvalCp?: number;
  wrongEvalCp?: number;
  allowedMoves: string[];
}

export class ChessExplanationError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ChessExplanationError";
  }
}

const UCI_PATTERN = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/i;

function applyUci(chess: Chess, uci: string): Move | null {
  const match = UCI_PATTERN.exec(uci);
  if (!match) return null;
  try {
    return chess.move({
      from: match[1] as never,
      to: match[2] as never,
      ...(match[3] ? { promotion: match[3].toLowerCase() as never } : {}),
    });
  } catch {
    return null;
  }
}

function applyAny(chess: Chess, token: string): Move | null {
  try {
    return chess.move(token);
  } catch {
    return applyUci(chess, token);
  }
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function stripMoveDecoration(move: string): string {
  return move.replace(/[!?]+$/g, "").replace(/[+#]+$/g, "");
}

function positionKey(fen: string): string {
  return fen.split(" ").slice(0, 4).join(" ");
}

/** Build and validate the exact legal move vocabulary available to the model. */
export function buildExplanationContext(input: ExplanationInput): ExplanationContext {
  if (input.solution.length < 2) {
    throw new ChessExplanationError(400, "invalid_line", "A puzzle needs an opponent setup move and a solution.");
  }
  let board: Chess;
  try {
    board = new Chess(input.fen);
  } catch {
    throw new ChessExplanationError(400, "invalid_position", "The position is not valid.");
  }

  const solutionSan: string[] = [];
  for (const [index, uci] of input.solution.entries()) {
    const move = applyUci(board, uci);
    if (!move) {
      throw new ChessExplanationError(400, "invalid_line", "The puzzle line contains an illegal move.");
    }
    solutionSan.push(move.san);
    if (index === 0 && board.turn() !== input.solverColor) {
      throw new ChessExplanationError(400, "wrong_side", "The solver colour does not match the puzzle line.");
    }
  }
  const setupSan = solutionSan[0]!;
  const solverLineSan = solutionSan.slice(1);

  // Record every position along the stored line so a later miss can find its
  // matching continuation (ignoring clocks, which differ after real play).
  const linePositions: string[] = [];
  {
    const lineBoard = new Chess(input.fen);
    linePositions.push(positionKey(lineBoard.fen()));
    for (const uci of input.solution) {
      if (!applyUci(lineBoard, uci)) {
        throw new ChessExplanationError(400, "invalid_line", "The puzzle line contains an illegal move.");
      }
      linePositions.push(positionKey(lineBoard.fen()));
    }
  }

  let wrongMoveSan: string | undefined;
  let refutationSan: string[] = [];
  let wrongBaseFen = positionFenAfterSetup(input);
  let bestLineSan: string[] = [];
  if (input.wrongMove) {
    let wrongBase: Chess;
    let wrongFen = input.wrongFen;
    if (!wrongFen) {
      wrongFen = positionAfterSetupFen(input);
    }
    try {
      wrongBase = new Chess(wrongFen);
    } catch {
      throw new ChessExplanationError(400, "invalid_position", "The miss position is not valid.");
    }
    if (wrongBase.turn() !== input.solverColor) {
      throw new ChessExplanationError(400, "wrong_side", "The miss position is not the player's turn.");
    }
    wrongBaseFen = wrongFen;
    const wrong = applyAny(wrongBase, input.wrongMove);
    if (!wrong) {
      throw new ChessExplanationError(400, "invalid_move", "The explained move is not legal in the position.");
    }
    wrongMoveSan = wrong.san;
    for (const uci of input.refutation ?? []) {
      const reply = applyUci(wrongBase, uci);
      if (!reply) {
        throw new ChessExplanationError(400, "invalid_refutation", "The refutation contains an illegal move.");
      }
      refutationSan.push(reply.san);
    }
    if (input.bestLine && input.bestLine.length > 0) {
      const bestBoard = new Chess(wrongBaseFen);
      for (const uci of input.bestLine) {
        const best = applyUci(bestBoard, uci);
        if (!best) {
          throw new ChessExplanationError(400, "invalid_best_line", "The best line contains an illegal move.");
        }
        bestLineSan.push(best.san);
      }
    } else {
      const at = linePositions.indexOf(positionKey(wrongBaseFen));
      if (at !== -1) bestLineSan = solutionSan.slice(at);
    }
  }

  const allowedMoves = unique(
    input.solution.flatMap((uci, index) => {
      const san = solutionSan[index];
      return san ? [san, uci] : [uci];
    })
      .concat(input.bestLine ?? [])
      .concat(bestLineSan)
      .concat(wrongMoveSan ? [wrongMoveSan] : [])
      .concat(input.refutation ?? [])
      .concat(refutationSan),
  );

  return {
    puzzleId: input.puzzleId,
    kind: input.kind,
    fen: input.fen,
    solverColor: input.solverColor,
    ...(input.theme ? { theme: input.theme } : {}),
    setupSan,
    solutionSan,
    solverLineSan,
    positionFen: input.kind === "wrong" ? wrongBaseFen : input.fen,
    ...(wrongMoveSan ? { wrongMoveSan } : {}),
    bestLineSan,
    refutationSan,
    ...(input.bestEvalCp !== undefined ? { bestEvalCp: input.bestEvalCp } : {}),
    ...(input.wrongEvalCp !== undefined ? { wrongEvalCp: input.wrongEvalCp } : {}),
    allowedMoves,
  };
}

function positionFenAfterSetup(input: ExplanationInput): string {
  return positionKey(positionAfterSetupFen(input));
}

function positionAfterSetupFen(input: ExplanationInput): string {
  const afterSetup = new Chess(input.fen);
  if (!applyUci(afterSetup, input.solution[0]!)) {
    throw new ChessExplanationError(400, "invalid_line", "The setup move is illegal.");
  }
  return afterSetup.fen();
}

export function explanationCacheKey(context: ExplanationContext, model: string): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        promptVersion: EXPLANATION_PROMPT_VERSION,
        model,
        puzzleId: context.puzzleId,
        kind: context.kind,
        fen: context.fen,
        solverColor: context.solverColor,
        solutionSan: context.solutionSan,
        positionFen: context.positionFen,
        wrongMoveSan: context.wrongMoveSan ?? null,
        bestLineSan: context.bestLineSan,
        refutationSan: context.refutationSan,
        bestEvalCp: context.bestEvalCp ?? null,
        wrongEvalCp: context.wrongEvalCp ?? null,
        theme: context.theme ?? null,
      }),
    )
    .digest("hex");
}

function formatCp(cp: number): string {
  if (cp >= 100_000) return "+M";
  if (cp <= -100_000) return "-M";
  const pawns = cp / 100;
  return `${pawns >= 0 ? "+" : ""}${pawns.toFixed(1)}`;
}

export function buildExplanationMessages(context: ExplanationContext): {
  system: string;
  user: string;
} {
  const allowed = context.allowedMoves.filter((move) => !UCI_PATTERN.test(move));
  const allowedText = unique(allowed.map(stripMoveDecoration)).join(", ");
  const evaluation =
    context.bestEvalCp !== undefined && context.wrongEvalCp !== undefined
      ? `Engine evaluation before the player's move: ${formatCp(context.bestEvalCp)}; after: ${formatCp(context.wrongEvalCp)} (centipawns, player's perspective).`
      : "";
  const lines = [
    `Task: ${context.kind === "idea" ? "explain the key tactical idea of this puzzle" : "explain why the player's move is not the best"}.`,
    `Position FEN: ${context.positionFen}`,
    `Player to move: ${context.solverColor === "w" ? "White" : "Black"}`,
    context.theme ? `Theme: ${context.theme}` : "",
    context.kind === "idea" ? `Opponent's setup move: ${context.setupSan}` : "",
    context.kind === "idea" ? `Winning line (SAN): ${context.solverLineSan.join(" ")}` : "",
    context.kind === "wrong" && context.bestLineSan.length > 0
      ? `Engine best line at this position (SAN): ${context.bestLineSan.join(" ")}`
      : "",
    context.wrongMoveSan ? `Player's move: ${context.wrongMoveSan}` : "",
    context.refutationSan.length > 0
      ? `Engine refutation (SAN): ${context.refutationSan.join(" ")}`
      : "",
    evaluation,
    `Allowed SAN moves (use only these, exactly): ${allowedText}`,
    "Write 2-4 sentences of plain text. Do not add a heading, markdown, or any move outside the allowed list.",
  ].filter(Boolean);
  return {
    system:
      "You are a concise chess tactics coach. Always answer in 2-4 sentences of plain text. Ground every statement in the supplied position and lines. Never invent moves, variations, or evaluations. Only name moves that appear in the allowed SAN list.",
    user: lines.join("\n"),
  };
}

export function buildTemplateExplanation(context: ExplanationContext): string {
  const theme = context.theme?.trim();
  if (context.kind === "wrong" && context.wrongMoveSan) {
    const best = context.bestLineSan.join(" ");
    const refutation = context.refutationSan[0];
    const evalLine =
      context.bestEvalCp !== undefined && context.wrongEvalCp !== undefined
        ? ` Stockfish rated the position ${formatCp(context.bestEvalCp)} before your move and ${formatCp(context.wrongEvalCp)} after it.`
        : "";
    const themeLine = theme ? ` The pattern to recognise is ${theme}.` : "";
    return `Your move ${context.wrongMoveSan} does not keep the winning advantage.${best ? ` The engine prefers ${best}.` : ""}${refutation ? ` After ${context.wrongMoveSan}, the refutation begins with ${refutation}.` : ""}${evalLine}${themeLine}`;
  }
  const first = context.solverLineSan[0];
  const rest = context.solverLineSan.slice(1);
  if (!first) return "Step through the solution to see the winning continuation.";
  return `${theme ? `The key idea is ${theme}.` : "The position is a tactical sequence."} After the setup move ${context.setupSan}, the winning line begins with ${first}${rest.length > 0 ? `, followed by ${rest.join(" ")}` : ""}. Use the stored line to see why the alternatives give up the advantage.`;
}

const MOVE_TOKEN =
  /\b(?:[a-h][1-8][a-h][1-8][qrbn]?|O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|(?:[a-h]x)?[a-h][1-8](?:=[QRBN])?[+#]?)\b/g;

function normalizeMoveToken(token: string): string {
  return stripMoveDecoration(token.replace(/^0-0-0$/, "O-O-O").replace(/^0-0$/, "O-O"));
}

function allowedLookup(context: ExplanationContext): Set<string> {
  const allowed = new Set<string>();
  for (const move of context.allowedMoves) {
    allowed.add(move);
    allowed.add(stripMoveDecoration(move));
    allowed.add(normalizeMoveToken(move));
    // A bare square in prose ("the rook on d8") is not a move. It is still a
    // square from a validated line, so accept it as a reference. Piece moves,
    // castling and UCI-style moves remain checked against the line vocabulary.
    for (const square of move.match(/[a-h][1-8]/g) ?? []) allowed.add(square);
  }
  return allowed;
}

export function invalidExplanationMoves(text: string, context: ExplanationContext): string[] {
  const allowed = allowedLookup(context);
  const textWithCastling = text.replace(/0-0-0/g, "O-O-O").replace(/0-0/g, "O-O");
  const matches = textWithCastling.match(MOVE_TOKEN) ?? [];
  return unique(
    matches
      .map(normalizeMoveToken)
      .filter((token) => token && !allowed.has(token)),
  );
}

export type ExplanationRejection =
  | "empty"
  | "too_short"
  | "too_long"
  | "too_few_sentences"
  | "ungrounded_moves";

export interface ExplanationValidation {
  ok: boolean;
  reason?: ExplanationRejection;
  length: number;
  sentences: number;
  invalidMoves: string[];
  /** First 200 characters only; safe to log without storing the full model answer. */
  preview: string;
}

/**
 * Validate an LLM answer against FR-7.3 and the 2-4 sentence shape.
 *
 * Kept as a structured result so the route can explain which check rejected the
 * answer instead of silently returning the template. That distinction matters:
 * provider errors, budget exhaustion and rejected moves need different fixes.
 */
export function checkExplanation(text: string, context: ExplanationContext): ExplanationValidation {
  const trimmed = text.trim();
  const length = trimmed.length;
  const sentences = trimmed.split(/[.!?]+/).filter((part) => part.trim().length > 0).length;
  const invalidMoves = invalidExplanationMoves(trimmed, context);
  const base = {
    length,
    sentences,
    invalidMoves,
    preview: trimmed.slice(0, 200),
  };
  if (length === 0) return { ...base, ok: false, reason: "empty" };
  if (length < 30) return { ...base, ok: false, reason: "too_short" };
  if (length > 1_200) return { ...base, ok: false, reason: "too_long" };
  if (sentences < 2) return { ...base, ok: false, reason: "too_few_sentences" };
  if (invalidMoves.length > 0) return { ...base, ok: false, reason: "ungrounded_moves" };
  return { ...base, ok: true };
}

/** LLM-provider configuration; all values are server-side. */
export interface LlmConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  maxOutputTokens: number;
  budgetUsd: number;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
  timeoutMs: number;
  rateLimitPerMinute: number;
  /** DeepSeek's top-level thinking toggle; unset for providers without it. */
  thinking?: "enabled" | "disabled";
}

export function llmConfigFromEnv(env: NodeJS.ProcessEnv = process.env): LlmConfig {
  const number = (value: string | undefined, fallback: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  };
  return {
    apiKey: env.EXPLANATION_LLM_API_KEY?.trim() ?? "",
    baseUrl: (env.EXPLANATION_LLM_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, ""),
    model: env.EXPLANATION_LLM_MODEL?.trim() || "gpt-4o-mini",
    maxOutputTokens: Math.max(40, Math.floor(number(env.EXPLANATION_MAX_OUTPUT_TOKENS, DEFAULT_MAX_OUTPUT_TOKENS))),
    budgetUsd: number(env.EXPLANATION_MONTHLY_BUDGET_USD, DEFAULT_MONTHLY_BUDGET_USD),
    inputUsdPerMillion: number(env.EXPLANATION_INPUT_USD_PER_MILLION, 0.15),
    outputUsdPerMillion: number(env.EXPLANATION_OUTPUT_USD_PER_MILLION, 0.6),
    timeoutMs: Math.max(2_000, Math.floor(number(env.EXPLANATION_TIMEOUT_MS, 20_000))),
    rateLimitPerMinute: Math.max(1, Math.floor(number(env.EXPLANATION_RATE_LIMIT_PER_MINUTE, 10))),
    ...(env.EXPLANATION_LLM_THINKING === "enabled" || env.EXPLANATION_LLM_THINKING === "disabled"
      ? { thinking: env.EXPLANATION_LLM_THINKING }
      : {}),
  };
}

export function llmConfigured(config: LlmConfig = llmConfigFromEnv()): boolean {
  return Boolean(config.apiKey);
}

export function estimateInputTokens(text: string): number {
  // Deliberately conservative: used for a hard budget reservation, so an
  // English-heavy prompt is estimated above its likely token count.
  return Math.max(1, Math.ceil(text.length / 3) + 64);
}

export function explanationCostMicros(inputTokens: number, outputTokens: number, config: LlmConfig): number {
  return Math.round(
    inputTokens * config.inputUsdPerMillion + outputTokens * config.outputUsdPerMillion,
  );
}

export function maxExplanationCostMicros(inputTokens: number, config: LlmConfig): number {
  return explanationCostMicros(inputTokens, config.maxOutputTokens, config);
}

export interface LlmResult {
  explanation: string;
  inputTokens: number;
  outputTokens: number;
}

export async function callExplanationLlm(
  context: ExplanationContext,
  config: LlmConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<LlmResult> {
  const messages = buildExplanationMessages(context);
  const response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: messages.system },
        { role: "user", content: messages.user },
      ],
      temperature: 0.2,
      max_tokens: config.maxOutputTokens,
      ...(config.thinking ? { thinking: { type: config.thinking } } : {}),
    }),
    signal: AbortSignal.timeout(config.timeoutMs),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`LLM provider returned ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const content = payload.choices?.[0]?.message?.content;
  const explanation = Array.isArray(content)
    ? content.map((part) => part.text ?? "").join("")
    : (content ?? "");
  if (!explanation.trim()) throw new Error("The LLM provider returned an empty explanation.");
  return {
    explanation: explanation.trim(),
    inputTokens: payload.usage?.prompt_tokens ?? estimateInputTokens(messages.system + messages.user),
    outputTokens: payload.usage?.completion_tokens ?? estimateInputTokens(explanation),
  };
}

/**
 * Validate an LLM answer. A 2 sentence minimum guards against refusals/one-word
 * replies; the move check is the important one: one invented SAN falls back.
 */
export function validateExplanation(text: string, context: ExplanationContext): boolean {
  return checkExplanation(text, context).ok;
}
