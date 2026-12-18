import { and, count, eq, sql } from "drizzle-orm";
import { getDb, schema } from "./db/index.js";
import type { ExplanationSource } from "./chess-explain.js";

export interface ExplanationRecord {
  key: string;
  explanation: string;
  source: ExplanationSource;
  model: string | null;
}

export interface ExplanationVotes {
  helpful: number;
  unhelpful: number;
  vote: "helpful" | "wrong" | null;
}

export async function findExplanation(key: string): Promise<ExplanationRecord | null> {
  const db = await getDb();
  const [row] = await db
    .select({
      key: schema.chessExplanation.key,
      explanation: schema.chessExplanation.explanation,
      source: schema.chessExplanation.source,
      model: schema.chessExplanation.model,
    })
    .from(schema.chessExplanation)
    .where(eq(schema.chessExplanation.key, key))
    .limit(1);
  if (!row) return null;
  return {
    key: row.key,
    explanation: row.explanation,
    source: row.source === "llm" ? "llm" : "template",
    model: row.model,
  };
}

export async function saveExplanation(input: {
  key: string;
  puzzleId: string;
  kind: string;
  wrongMove?: string;
  promptVersion: string;
  explanation: string;
  source: ExplanationSource;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
}): Promise<void> {
  const db = await getDb();
  await db
    .insert(schema.chessExplanation)
    .values({
      key: input.key,
      puzzleId: input.puzzleId,
      kind: input.kind,
      wrongMove: input.wrongMove ?? null,
      promptVersion: input.promptVersion,
      explanation: input.explanation,
      source: input.source,
      model: input.model,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
    })
    .onConflictDoNothing();
}

export async function explanationVotes(key: string, userId: string): Promise<ExplanationVotes> {
  const db = await getDb();
  const rows = await db
    .select({ vote: schema.chessExplanationVote.vote, total: count() })
    .from(schema.chessExplanationVote)
    .where(eq(schema.chessExplanationVote.key, key))
    .groupBy(schema.chessExplanationVote.vote);
  const [mine] = await db
    .select({ vote: schema.chessExplanationVote.vote })
    .from(schema.chessExplanationVote)
    .where(
      and(
        eq(schema.chessExplanationVote.key, key),
        eq(schema.chessExplanationVote.userId, userId),
      ),
    )
    .limit(1);
  let helpful = 0;
  let unhelpful = 0;
  for (const row of rows) {
    if (row.vote === "helpful") helpful = Number(row.total);
    else if (row.vote === "wrong") unhelpful = Number(row.total);
  }
  return {
    helpful,
    unhelpful,
    vote: mine?.vote === "helpful" || mine?.vote === "wrong" ? mine.vote : null,
  };
}

export async function voteExplanation(
  key: string,
  userId: string,
  vote: "helpful" | "wrong",
): Promise<ExplanationVotes> {
  const db = await getDb();
  const [exists] = await db
    .select({ key: schema.chessExplanation.key })
    .from(schema.chessExplanation)
    .where(eq(schema.chessExplanation.key, key))
    .limit(1);
  if (!exists) throw new Error("explanation_not_found");
  await db
    .insert(schema.chessExplanationVote)
    .values({ key, userId, vote })
    .onConflictDoUpdate({
      target: [schema.chessExplanationVote.key, schema.chessExplanationVote.userId],
      set: { vote, updatedAt: new Date() },
    });
  return explanationVotes(key, userId);
}

export function usageMonth(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

/**
 * Reserve the maximum possible cost before a provider call. The conditional
 * ON CONFLICT UPDATE means two simultaneous calls cannot both pass the cap.
 */
export async function reserveExplanationBudget(
  month: string,
  maxMicros: number,
  budgetMicros: number,
): Promise<boolean> {
  if (maxMicros <= 0 || maxMicros > budgetMicros) return false;
  const db = await getDb();
  const inserted = await db
    .insert(schema.chessLlmUsage)
    .values({ month, spendMicros: maxMicros })
    .onConflictDoUpdate({
      target: schema.chessLlmUsage.month,
      set: {
        spendMicros: sql`${schema.chessLlmUsage.spendMicros} + ${maxMicros}`,
        updatedAt: new Date(),
      },
      setWhere: sql`${schema.chessLlmUsage.spendMicros} + ${maxMicros} <= ${budgetMicros}`,
    })
    .returning({ month: schema.chessLlmUsage.month });
  return inserted.length > 0;
}

/** Reconcile the reservation with reported usage, or release it on failure. */
export async function settleExplanationBudget(
  month: string,
  reservedMicros: number,
  actualMicros: number,
  inputTokens: number,
  outputTokens: number,
  called: boolean,
): Promise<void> {
  const db = await getDb();
  const delta = actualMicros - reservedMicros;
  await db
    .update(schema.chessLlmUsage)
    .set({
      spendMicros: sql`${schema.chessLlmUsage.spendMicros} + ${delta}`,
      calls: sql`${schema.chessLlmUsage.calls} + ${called ? 1 : 0}`,
      inputTokens: sql`${schema.chessLlmUsage.inputTokens} + ${called ? inputTokens : 0}`,
      outputTokens: sql`${schema.chessLlmUsage.outputTokens} + ${called ? outputTokens : 0}`,
      updatedAt: new Date(),
    })
    .where(eq(schema.chessLlmUsage.month, month));
}
