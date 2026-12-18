import { useMemo, useState } from "react";
import { Chess, type Square } from "chess.js";
import { Chessboard, defaultPieces } from "react-chessboard";
import type { CSSProperties } from "react";
import type { Color } from "@chess/core";
import type { BoardTheme } from "../lib/boardThemes.ts";

export interface MovePair {
  from: string;
  to: string;
}

interface ChessBoardProps {
  fen: string;
  orientation: "white" | "black";
  theme: BoardTheme;
  /** DOM id prefix for the library board; keep unique when boards share a page. */
  id?: string;
  /** Accessible name; lesson boards describe the example instead of "you play". */
  ariaLabel?: string;
  /** Smaller notation for compact, read-only example boards. */
  compact?: boolean;
  /** Which colour may pick up pieces. "both" is free analysis. */
  movable: "none" | Color | "both";
  selected: string | null;
  legalTargets: readonly string[];
  showLegalMoves: boolean;
  lastMove: MovePair | null;
  hintSquare?: string | null;
  onSquareClick: (square: string) => void;
  onDrop: (from: string, to: string) => boolean;
  onPromotionRequest: (from: string, to: string) => void;
}

function isPromotion(pieceType: string, targetSquare: string): boolean {
  if (pieceType[1]?.toLowerCase() !== "p") return false;
  const rank = targetSquare[1];
  return (pieceType[0] === "w" && rank === "8") || (pieceType[0] === "b" && rank === "1");
}

function colorOfSquare(chess: Chess, square: string): Color | null {
  try {
    const piece = chess.get(square as Square);
    return piece ? piece.color : null;
  } catch {
    return null;
  }
}

function findKing(chess: Chess, color: Color): string | null {
  for (const row of chess.board()) {
    for (const square of row) {
      if (square?.type === "k" && square.color === color) return square.square;
    }
  }
  return null;
}

const PIECE_NAMES: Record<string, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};

function squareDescription(square: string, piece: { pieceType: string } | null): string {
  if (!piece) return `${square}, empty`;
  const color = piece.pieceType[0] === "w" ? "white" : "black";
  const name = PIECE_NAMES[piece.pieceType[1]?.toLowerCase() ?? ""] ?? "piece";
  return `${square}, ${color} ${name}`;
}

/**
 * Thin controlled wrapper over react-chessboard.
 *
 * All rules stay outside the board: the parent decides what a click or drop
 * means. This component only renders positions/highlights and translates the
 * library's callbacks into square/from-to events. Promotions are handed back
 * so the parent can show a picker before making the move.
 */
export function ChessBoard({
  fen,
  orientation,
  theme,
  id = "chessboard",
  ariaLabel,
  compact = false,
  movable,
  selected,
  legalTargets,
  showLegalMoves,
  lastMove,
  hintSquare,
  onSquareClick,
  onDrop,
  onPromotionRequest,
}: ChessBoardProps) {
  const position = useMemo(() => new Chess(fen), [fen]);
  const [hoverSquare, setHoverSquare] = useState<string | null>(null);
  const [dragSource, setDragSource] = useState<string | null>(null);
  const dragTargets = useMemo((): string[] => {
    if (!dragSource) return [];
    try {
      return position
        .moves({ square: dragSource as Square, verbose: true })
        .map((move) => move.to);
    } catch {
      return [];
    }
  }, [dragSource, position]);
  const activeSource = dragSource ?? selected;
  const shownTargets = dragSource ? dragTargets : legalTargets;
  const checkSquare = useMemo(() => {
    try {
      return position.inCheck() ? findKing(position, position.turn()) : null;
    } catch {
      return null;
    }
  }, [position]);

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    const add = (square: string, style: CSSProperties): void => {
      styles[square] = { ...styles[square], ...style };
    };

    if (lastMove) {
      const tint = `inset 0 0 0 999px color-mix(in srgb, ${theme.select} 30%, transparent)`;
      add(lastMove.from, { boxShadow: tint });
      add(lastMove.to, { boxShadow: tint });
    }
    if (activeSource) {
      add(activeSource, {
        backgroundColor: `color-mix(in srgb, ${theme.select} 32%, transparent)`,
        outline: `3px solid ${theme.select}`,
        outlineOffset: "-3px",
      });
    }
    if (hintSquare) {
      add(hintSquare, { outline: `3px solid ${theme.hint}`, outlineOffset: "-3px" });
    }

    if (
      showLegalMoves &&
      activeSource &&
      hoverSquare &&
      hoverSquare !== activeSource &&
      shownTargets.includes(hoverSquare)
    ) {
      add(hoverSquare, {
        backgroundColor: `color-mix(in srgb, ${theme.select} 52%, transparent)`,
        outline: `3px solid ${theme.select}`,
        outlineOffset: "-3px",
      });
    }

    if (showLegalMoves) {
      const targetChess = position;
      for (const target of shownTargets) {
        const occupied = colorOfSquare(targetChess, target) !== null;
        const dot = occupied
          ? `radial-gradient(circle, transparent 0 62%, rgba(15, 23, 18, 0.44) 64% 74%, transparent 76%)`
          : `radial-gradient(circle, rgba(15, 23, 18, 0.46) 0 16%, transparent 18%)`;
        const existing = styles[target]?.backgroundImage;
        add(target, { backgroundImage: existing ? `${existing}, ${dot}` : dot });
      }
    }
    if (checkSquare) {
      add(checkSquare, {
        backgroundImage: "radial-gradient(circle, rgba(196, 52, 38, 0.72) 0 38%, transparent 62%)",
      });
    }
    return styles;
  }, [
    activeSource,
    checkSquare,
    hintSquare,
    hoverSquare,
    lastMove,
    position,
    showLegalMoves,
    shownTargets,
    theme,
  ]);

  const allowDragging = movable !== "none";

  const pieces = useMemo(() => {
    const labelled: Record<
      string,
      (props?: { fill?: string; square?: string; svgStyle?: CSSProperties }) => React.JSX.Element
    > = {};
    for (const [key, render] of Object.entries(defaultPieces)) {
      const name = PIECE_NAMES[key[1]?.toLowerCase() ?? ""] ?? "piece";
      const color = key[0] === "w" ? "White" : "Black";
      labelled[key] = (props) => (
        <>
          {render(props)}
          <span className="sr-only">
            {color} {name}
            {props?.square ? ` on ${props.square}` : ""}
          </span>
        </>
      );
    }
    return labelled;
  }, []);

  return (
    <div
      className="board-frame"
      role="group"
      aria-label={
        ariaLabel ??
        (orientation === "white" ? "Chess board, you play White" : "Chess board, you play Black")
      }
    >
      <Chessboard
        options={{
          id,
          position: fen,
          boardOrientation: orientation,
          pieces,
          boardStyle: { width: "100%", height: "100%" },
          darkSquareStyle: { backgroundColor: theme.dark },
          lightSquareStyle: { backgroundColor: theme.light },
          darkSquareNotationStyle: { color: theme.notationOnDark },
          lightSquareNotationStyle: { color: theme.notationOnLight },
          dropSquareStyle: { boxShadow: `inset 0 0 0 3px ${theme.select}` },
          alphaNotationStyle: {
            fontSize: compact ? "8px" : "12px",
            fontWeight: compact ? 550 : 650,
          },
          numericNotationStyle: {
            fontSize: compact ? "8px" : "12px",
            fontWeight: compact ? 550 : 650,
          },
          squareStyles,
          squareRenderer: ({ piece, square, children }) => (
            <div
              className="square-layer"
              style={{ width: "100%", height: "100%", ...squareStyles[square] }}
            >
              {children}
              <span className="sr-only">{squareDescription(square, piece)}</span>
            </div>
          ),
          animationDurationInMs: 190,
          showAnimations: true,
          allowDragging,
          allowDrawingArrows: false,
          dragActivationDistance: 3,
          canDragPiece: ({ piece }) => {
            if (movable === "none") return false;
            if (movable === "both") return true;
            return piece.pieceType[0] === movable;
          },
          onPieceDrag: ({ square, isSparePiece }) => {
            if (!isSparePiece && square) setDragSource(square);
            setHoverSquare(null);
          },
          onPieceDragCancel: () => {
            setDragSource(null);
            setHoverSquare(null);
          },
          onMouseOverSquare: ({ square }) => setHoverSquare(square),
          onMouseOutSquare: () => setHoverSquare(null),
          onSquareClick: ({ square }) => onSquareClick(square),
          onPieceDrop: ({ sourceSquare, targetSquare, piece }) => {
            setDragSource(null);
            setHoverSquare(null);
            if (!targetSquare || movable === "none") return false;
            if (isPromotion(piece.pieceType, targetSquare)) {
              // The parent decides whether this move is legal; showing the
              // picker is harmless if it turns out not to be.
              onPromotionRequest(sourceSquare, targetSquare);
              return false;
            }
            return onDrop(sourceSquare, targetSquare);
          },
        }}
      />
    </div>
  );
}
