import { describe, expect, it } from "vitest";
import { initialKeyboardSquare, nextKeyboardSquare } from "./boardKeyboard.ts";

describe("keyboard board navigation", () => {
  it("moves in reading order for White", () => {
    expect(nextKeyboardSquare("e4", "ArrowUp", "white")).toBe("e5");
    expect(nextKeyboardSquare("e4", "ArrowDown", "white")).toBe("e3");
    expect(nextKeyboardSquare("e4", "ArrowLeft", "white")).toBe("d4");
    expect(nextKeyboardSquare("e4", "ArrowRight", "white")).toBe("f4");
  });

  it("flips visually for Black's orientation", () => {
    expect(nextKeyboardSquare("e4", "ArrowUp", "black")).toBe("e3");
    expect(nextKeyboardSquare("e4", "ArrowDown", "black")).toBe("e5");
    expect(nextKeyboardSquare("e4", "ArrowLeft", "black")).toBe("f4");
    expect(nextKeyboardSquare("e4", "ArrowRight", "black")).toBe("d4");
  });

  it("stops at board edges and ignores non-arrow keys", () => {
    expect(nextKeyboardSquare("a4", "ArrowLeft", "white")).toBeNull();
    expect(nextKeyboardSquare("h4", "ArrowRight", "white")).toBeNull();
    expect(nextKeyboardSquare("e8", "ArrowUp", "white")).toBeNull();
    expect(nextKeyboardSquare("e1", "ArrowDown", "white")).toBeNull();
    expect(nextKeyboardSquare("e4", "Enter", "white")).toBeNull();
    expect(nextKeyboardSquare("nope", "ArrowUp", "white")).toBeNull();
  });

  it("starts at the selected piece, otherwise the player's bottom-left corner", () => {
    expect(initialKeyboardSquare("g1", "white")).toBe("g1");
    expect(initialKeyboardSquare(null, "white")).toBe("a1");
    expect(initialKeyboardSquare(null, "black")).toBe("h8");
  });
});
