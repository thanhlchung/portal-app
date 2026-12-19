import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BOARD_THEMES } from "./boardThemes.ts";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

function parseTokens(source: string): Record<string, string> {
  return Object.fromEntries(
    [...source.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6})/g)].map((match) => [match[1], match[2]]),
  );
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => {
    const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  const high = Math.max(a, b);
  const low = Math.min(a, b);
  return (high + 0.05) / (low + 0.05);
}

const lightSource = css.slice(0, css.indexOf("@media (prefers-color-scheme: dark)"));
const darkSource = css.slice(css.indexOf("@media (prefers-color-scheme: dark)"));
const light = parseTokens(lightSource);
const dark = parseTokens(darkSource);

describe("chess color contrast", () => {
  it.each([
    ["text", "bg"],
    ["text", "bg-elevated"],
    ["text", "bg-sunken"],
    ["text-muted", "bg"],
    ["text-muted", "bg-elevated"],
    ["text-muted", "bg-sunken"],
    ["text-subtle", "bg"],
    ["text-subtle", "bg-elevated"],
    ["text-subtle", "bg-sunken"],
    ["accent", "bg"],
    ["accent", "bg-elevated"],
    ["accent", "accent-soft"],
    ["accent-contrast", "accent"],
    ["gold", "bg"],
    ["gold", "bg-elevated"],
    ["gold", "gold-soft"],
    ["warning", "bg"],
    ["warning", "bg-elevated"],
    ["danger", "bg"],
    ["danger", "bg-elevated"],
    ["danger", "danger-soft"],
    ["success", "bg"],
    ["success", "bg-elevated"],
  ])("light %s on %s is at least 4.5:1", (foreground, background) => {
    expect(contrast(light[foreground]!, light[background]!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ["text", "bg"],
    ["text", "bg-elevated"],
    ["text", "bg-sunken"],
    ["text-muted", "bg"],
    ["text-muted", "bg-elevated"],
    ["text-muted", "bg-sunken"],
    ["text-subtle", "bg"],
    ["text-subtle", "bg-elevated"],
    ["text-subtle", "bg-sunken"],
    ["accent", "bg"],
    ["accent", "bg-elevated"],
    ["accent", "accent-soft"],
    ["accent-contrast", "accent"],
    ["gold", "bg"],
    ["gold", "bg-elevated"],
    ["gold", "gold-soft"],
    ["warning", "bg"],
    ["warning", "bg-elevated"],
    ["danger", "bg"],
    ["danger", "bg-elevated"],
    ["danger", "danger-soft"],
    ["success", "bg"],
    ["success", "bg-elevated"],
  ])("dark %s on %s is at least 4.5:1", (foreground, background) => {
    expect(contrast(dark[foreground]!, dark[background]!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(Object.values(BOARD_THEMES))(
    "board notation is readable on $name's light and dark squares",
    (theme) => {
      expect(contrast(theme.notationOnLight, theme.light)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.notationOnDark, theme.dark)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("keeps the keyboard cursor legible on both square colours via a white/black ring", () => {
    expect(css).toContain("border: 2px dashed #fffdf8");
    expect(css).toContain("box-shadow: inset 0 0 0 2px #0b1510");
  });
});
