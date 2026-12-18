import { useEffect, useRef } from "react";
import type { Color } from "@chess/core";

interface PromotionPickerProps {
  color: Color;
  onSelect: (piece: "q" | "r" | "b" | "n") => void;
  onCancel: () => void;
}

const CHOICES: Array<{ piece: "q" | "r" | "b" | "n"; label: string }> = [
  { piece: "q", label: "Queen" },
  { piece: "r", label: "Rook" },
  { piece: "b", label: "Bishop" },
  { piece: "n", label: "Knight" },
];

const GLYPHS: Record<"q" | "r" | "b" | "n", { w: string; b: string }> = {
  q: { w: "♕", b: "♛" },
  r: { w: "♖", b: "♜" },
  b: { w: "♗", b: "♝" },
  n: { w: "♘", b: "♞" },
};

export function PromotionPicker({ color, onSelect, onCancel }: PromotionPickerProps) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus();
  }, []);

  return (
    <div className="promotion-layer" role="dialog" aria-modal="true" aria-label="Choose a promotion piece">
      <div className="promotion-card">
        <p className="eyebrow">Promote to</p>
        <div className="promotion-grid">
          {CHOICES.map((choice, index) => (
            <button
              key={choice.piece}
              ref={index === 0 ? first : undefined}
              type="button"
              className="promotion-choice"
              onClick={() => onSelect(choice.piece)}
            >
              <span className={`promotion-glyph ${color === "w" ? "is-white" : "is-black"}`}>
                {GLYPHS[choice.piece].b}
              </span>
              <span className="sr-only">{choice.label}</span>
            </button>
          ))}
        </div>
        <button type="button" className="text-button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
