export type BoardOrientation = "white" | "black";

/**
 * Move the keyboard cursor one square, respecting the board orientation.
 * Returns null at an edge so callers can avoid wrapping unexpectedly.
 */
export function nextKeyboardSquare(
  square: string,
  key: string,
  orientation: BoardOrientation,
): string | null {
  if (!/^[a-h][1-8]$/.test(square)) return null;
  const vertical = orientation === "white" ? 1 : -1;
  const horizontal = orientation === "white" ? 1 : -1;
  let df = 0;
  let dr = 0;
  switch (key) {
    case "ArrowUp":
      dr = vertical;
      break;
    case "ArrowDown":
      dr = -vertical;
      break;
    case "ArrowLeft":
      df = -horizontal;
      break;
    case "ArrowRight":
      df = horizontal;
      break;
    default:
      return null;
  }
  const file = square.charCodeAt(0) - 97 + df;
  const rank = Number(square[1]) + dr;
  if (file < 0 || file > 7 || rank < 1 || rank > 8) return null;
  return `${String.fromCharCode(97 + file)}${rank}`;
}

/** Where the board cursor lands when keyboard focus enters the board. */
export function initialKeyboardSquare(selected: string | null, orientation: BoardOrientation): string {
  if (selected && /^[a-h][1-8]$/.test(selected)) return selected;
  return orientation === "white" ? "a1" : "h8";
}
