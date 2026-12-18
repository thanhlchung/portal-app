import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import {
  LESSONS,
  THEMES,
  getLesson,
  resolveLessonExample,
  type ThemeLesson,
} from "./index.ts";

describe("theme lessons", () => {
  it("gives every curriculum theme a complete lesson", () => {
    expect(Object.keys(LESSONS).sort()).toEqual(THEMES.map((theme) => theme.id).sort());

    for (const theme of THEMES) {
      const lesson: ThemeLesson = getLesson(theme.id);
      expect(lesson, theme.id).toBeDefined();
      expect(lesson.definition.length, `${theme.id} definition`).toBeGreaterThan(50);
      expect(lesson.signs.length, `${theme.id} signs`).toBeGreaterThanOrEqual(3);
      expect(lesson.examples.length, `${theme.id} examples`).toBeGreaterThanOrEqual(2);
      expect(lesson.examples.length, `${theme.id} examples`).toBeLessThanOrEqual(4);

      for (const example of lesson.examples) {
        expect(example.title.trim().length, `${theme.id} title`).toBeGreaterThan(3);
        expect(example.annotation.length, `${theme.id} annotation`).toBeGreaterThan(50);
        expect(example.move, `${theme.id} move punctuation`).not.toMatch(/[!?]/);
        expect(example.fen.split(" "), `${theme.id} FEN`).toHaveLength(6);
      }
    }
  });

  it("validates every annotated example and resolves its key move", () => {
    for (const theme of THEMES) {
      for (const example of getLesson(theme.id).examples) {
        const board = new Chess(example.fen);
        const color = board.turn();
        const resolved = resolveLessonExample(example);
        expect(resolved.color, `${theme.id}: ${example.title}`).toBe(color);
        expect(resolved.from, `${theme.id}: ${example.title}`).toMatch(/^[a-h][1-8]$/);
        expect(resolved.to, `${theme.id}: ${example.title}`).toMatch(/^[a-h][1-8]$/);
        expect(resolved.from, `${theme.id}: ${example.title}`).not.toBe(resolved.to);
      }
    }
  });

  it("keeps the examples within each lesson distinct", () => {
    for (const theme of THEMES) {
      const lesson = getLesson(theme.id);
      const keys = lesson.examples.map((example) => `${example.fen}|${example.move}`);
      expect(new Set(keys).size, theme.id).toBe(keys.length);
      expect(new Set(lesson.examples.map((example) => example.title)).size, theme.id).toBe(
        lesson.examples.length,
      );
    }
  });
});
