import type { BoardThemeId } from "@chess/core";

export interface BoardTheme {
  id: BoardThemeId;
  name: string;
  light: string;
  dark: string;
  notationOnLight: string;
  notationOnDark: string;
  select: string;
  hint: string;
}

export const BOARD_THEMES: Record<BoardThemeId, BoardTheme> = {
  green: {
    id: "green",
    name: "Forest",
    light: "#eee5d3",
    dark: "#5d7e63",
    notationOnLight: "#4e6d55",
    notationOnDark: "#f1e9d7",
    select: "#e9b949",
    hint: "#4aa3df",
  },
  blue: {
    id: "blue",
    name: "Ocean",
    light: "#e7eef5",
    dark: "#55708f",
    notationOnLight: "#486483",
    notationOnDark: "#f0f5fb",
    select: "#f0c04e",
    hint: "#e07a3f",
  },
  walnut: {
    id: "walnut",
    name: "Walnut",
    light: "#eddcbf",
    dark: "#8b5e3c",
    notationOnLight: "#7b5135",
    notationOnDark: "#f6ead8",
    select: "#f2c14e",
    hint: "#3f8fc4",
  },
  slate: {
    id: "slate",
    name: "Slate",
    light: "#e2e7ec",
    dark: "#4d5b6a",
    notationOnLight: "#4c5b6b",
    notationOnDark: "#eef2f6",
    select: "#f0b942",
    hint: "#45a0d0",
  },
};

export function getBoardTheme(id: BoardThemeId): BoardTheme {
  return BOARD_THEMES[id] ?? BOARD_THEMES.green;
}
