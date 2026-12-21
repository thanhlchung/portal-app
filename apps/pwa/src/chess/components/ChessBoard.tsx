import { useEffect, useMemo, useRef, useState } from "react";
import { Chess, type Square } from "chess.js";
import {
  Chessboard,
  defaultPieces,
  fenStringToPositionObject,
  getPositionUpdates,
  getPromotionUpdates,
} from "react-chessboard";
import type { CSSProperties } from "react";
import type { Color } from "@chess/core";
import type { BoardTheme } from "../lib/boardThemes.ts";
import { initialKeyboardSquare, nextKeyboardSquare } from "../lib/boardKeyboard.ts";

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
  /** The rejected move, flashed red after it has been undone. */
  incorrectMove?: MovePair | null;
  /** Stockfish's suggested move for the player, drawn as an arrow + hints. */
  suggestedMove?: MovePair | null;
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
  incorrectMove = null,
  suggestedMove = null,
  hintSquare,
  onSquareClick,
  onDrop,
  onPromotionRequest,
}: ChessBoardProps) {
  const position = useMemo(() => new Chess(fen), [fen]);

  // The board renders the new position immediately and this wrapper slides the
  // moved piece in from its previous square. This is deliberately driven by the
  // app's lastMove rather than the library's FEN-difference inference, which
  // can skip a move in some directions.
  const previousFenRef = useRef(fen);
  const lastMoveRef = useRef(lastMove);
  lastMoveRef.current = lastMove;
  const skipSlideRef = useRef(false);
  const slides = useMemo(() => {
    const previousFen = previousFenRef.current;
    previousFenRef.current = fen;
    const move = lastMoveRef.current;
    const skipped = skipSlideRef.current;
    skipSlideRef.current = false;
    const empty: Record<string, { x: number; y: number; key: string }> = {};
    if (previousFen === fen || !move || skipped) return empty;
    try {
      const oldPosition = fenStringToPositionObject(previousFen, 8, 8);
      const newPosition = fenStringToPositionObject(fen, 8, 8);
      let updates: Record<string, string> = getPositionUpdates(
        oldPosition,
        newPosition,
        8,
        orientation,
      );
      if (Object.keys(updates).length === 0) {
        updates = getPromotionUpdates(oldPosition, newPosition, 8, 8);
      }
      // A new puzzle, review reset or other unrelated FEN jump must not slide
      // pieces across the board. Only animate the move the app actually made.
      if (updates[move.from] !== move.to) return empty;
      const sign = orientation === "white" ? 1 : -1;
      const file = (square: string): number => square.charCodeAt(0) - 97;
      const rank = (square: string): number => Number(square[1]);
      const result: Record<string, { x: number; y: number; key: string }> = {};
      for (const [from, to] of Object.entries(updates)) {
        result[to] = {
          x: (file(from) - file(to)) * 100 * sign,
          y: (rank(to) - rank(from)) * 100 * sign,
          key: `${fen}-${from}-${to}`,
        };
      }
      return result;
    } catch {
      return empty;
    }
  }, [fen, orientation]);

  const [hoverSquare, setHoverSquare] = useState<string | null>(null);
  const [dragSource, setDragSource] = useState<string | null>(null);
  const [cursor, setCursor] = useState(() => initialKeyboardSquare(selected, orientation));
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const frameRef = useRef<HTMLDivElement | null>(null);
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
  // The library makes every piece a draggable focus target. The board frame
  // now owns keyboard navigation, so keep those handles out of the tab order
  // while leaving pointer/touch drag intact.
  useEffect(() => {
    const root = frameRef.current;
    if (!root) return;
    for (const node of root.querySelectorAll<HTMLElement>('[aria-roledescription="draggable"]')) {
      node.tabIndex = -1;
    }
  });

  useEffect(() => {
    if (selected) setCursor(selected);
  }, [selected]);

  const checkSquare = useMemo(() => {
    try {
      return position.inCheck() ? findKing(position, position.turn()) : null;
    } catch {
      return null;
    }
  }, [position]);

  // Play the check pulse once when the checked king appears or changes, not on
  // every unrelated re-render while the same king remains in check.
  const [checkPulse, setCheckPulse] = useState(0);
  const previousCheck = useRef<string | null>(null);
  useEffect(() => {
    if (checkSquare && checkSquare !== previousCheck.current) {
      setCheckPulse((count) => count + 1);
    }
    previousCheck.current = checkSquare;
  }, [checkSquare]);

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
    // Theme accents alone can be under 3:1 on one of the two square colours.
    // Pair every state with a white/black inner ring so it survives light and
    // dark squares, while retaining the theme colour as the outer accent.
    const contrastRing = "inset 0 0 0 2px #fffdf8, inset 0 0 0 4px #0b1510";
    if (activeSource) {
      add(activeSource, {
        backgroundColor: `color-mix(in srgb, ${theme.select} 32%, transparent)`,
        outline: `3px solid ${theme.select}`,
        outlineOffset: "-5px",
        boxShadow: `${contrastRing}${styles[activeSource]?.boxShadow ? `, ${styles[activeSource].boxShadow}` : ""}`,
      });
    }
    if (hintSquare) {
      add(hintSquare, {
        outline: `3px solid ${theme.hint}`,
        outlineOffset: "-5px",
        boxShadow: `${contrastRing}${styles[hintSquare]?.boxShadow ? `, ${styles[hintSquare].boxShadow}` : ""}`,
      });
    }
    if (suggestedMove) {
      for (const square of [suggestedMove.from, suggestedMove.to]) {
        add(square, {
          outline: `3px solid ${theme.hint}`,
          outlineOffset: "-5px",
          boxShadow: `${contrastRing}${styles[square]?.boxShadow ? `, ${styles[square].boxShadow}` : ""}`,
        });
      }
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
          ? `radial-gradient(circle, transparent 0 54%, #fffdf8 56% 64%, #0b1510 66% 78%, transparent 80%)`
          : `radial-gradient(circle, #0b1510 0 12%, #fffdf8 14% 24%, transparent 26%)`;
        const existing = styles[target]?.backgroundImage;
        add(target, { backgroundImage: existing ? `${existing}, ${dot}` : dot });
      }
    }
    if (checkSquare) {
      // Same outer ring geometry as a capturable target, red instead of black,
      // so the checked king is as obvious as a piece that can be taken.
      add(checkSquare, {
        backgroundImage:
          "radial-gradient(circle, transparent 0 54%, #fffdf8 56% 64%, #b33b30 66% 78%, transparent 80%)",
      });
    }
    if (incorrectMove) {
      const ring = "inset 0 0 0 2px #fffdf8, inset 0 0 0 5px var(--danger)";
      for (const square of [incorrectMove.from, incorrectMove.to]) {
        add(square, {
          backgroundColor: "color-mix(in srgb, var(--danger) 22%, transparent)",
          outline: "3px solid var(--danger)",
          outlineOffset: "-5px",
          boxShadow: ring,
        });
      }
    }
    return styles;
  }, [
    activeSource,
    checkSquare,
    hintSquare,
    hoverSquare,
    incorrectMove,
    lastMove,
    suggestedMove,
    position,
    showLegalMoves,
    shownTargets,
    theme,
  ]);

  const allowDragging = movable !== "none";

  const cursorPiece = useMemo(() => {
    try {
      const piece = position.get(cursor as Square);
      return piece ? { pieceType: `${piece.color}${piece.type.toUpperCase()}` } : null;
    } catch {
      return null;
    }
  }, [position, cursor]);

  const cursorLabel = useMemo(() => {
    const parts = [squareDescription(cursor, cursorPiece)];
    if (activeSource === cursor) parts.push("selected");
    if (shownTargets.includes(cursor)) parts.push("legal move");
    if (hintSquare === cursor) parts.push("hint");
    if (checkSquare === cursor) parts.push("in check");
    if (incorrectMove && (incorrectMove.from === cursor || incorrectMove.to === cursor)) {
      parts.push("incorrect move");
    }
    return parts.join(", ");
  }, [activeSource, checkSquare, cursor, cursorPiece, hintSquare, incorrectMove, shownTargets]);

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

  function handleBoardKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (event.target !== event.currentTarget) return;
    const target = nextKeyboardSquare(cursor, event.key, orientation);
    if (target) {
      event.preventDefault();
      setCursor(target);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSquareClick(cursor);
    }
  }

  return (
    <div
      ref={frameRef}
      className="board-frame"
      role="group"
      tabIndex={0}
      aria-label={
        ariaLabel ??
        (orientation === "white" ? "Chess board, you play White" : "Chess board, you play Black")
      }
      aria-describedby={`${id}-keyboard-help`}
      onKeyDown={handleBoardKeyDown}
      onFocus={() => setKeyboardFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setKeyboardFocused(false);
        }
      }}
    >
      <span id={`${id}-keyboard-help`} className="sr-only">
        Chess board. Use the arrow keys to move the cursor between squares. Press Enter or Space to
        select a piece or make a move. You can also type a move such as Nf3 in the move field.
      </span>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {keyboardFocused ? cursorLabel : ""}
      </span>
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
          squareRenderer: ({ piece, square, children }) => {
            const slide = slides[square];
            return (
              <div
                className="square-layer"
                style={{ width: "100%", height: "100%", ...squareStyles[square] }}
              >
                {lastMove?.to === square && (
                  <span
                    key={`landing-${lastMove.from}-${lastMove.to}-${fen}`}
                    className="square-landing-pulse"
                    style={{
                      backgroundColor: `color-mix(in srgb, ${theme.select} 45%, transparent)`,
                    }}
                    aria-hidden="true"
                  />
                )}
                {slide ? (
                  <div
                    key={slide.key}
                    className="piece-slide"
                    style={
                      {
                        "--slide-x": `${slide.x}%`,
                        "--slide-y": `${slide.y}%`,
                      } as CSSProperties
                    }
                  >
                    {children}
                  </div>
                ) : (
                  children
                )}
              {checkSquare === square && checkPulse > 0 && (
                <span key={`check-${checkPulse}`} className="square-check-pulse" aria-hidden="true" />
              )}
              {incorrectMove?.to === square && (
                <span className="incorrect-mark" aria-hidden="true">
                  ×
                </span>
              )}
              {keyboardFocused && cursor === square && (
                <span className="keyboard-cursor" aria-hidden="true" />
              )}
              <span className="sr-only">
                {squareDescription(square, piece)}
                {incorrectMove?.from === square || incorrectMove?.to === square
                  ? ", incorrect move"
                  : ""}
                {suggestedMove?.from === square || suggestedMove?.to === square
                  ? ", suggested move"
                  : ""}
              </span>
            </div>
            );
          },
          animationDurationInMs: 190,
          showAnimations: false,
          allowDragging,
          allowDrawingArrows: false,
          arrows: suggestedMove
            ? [
                {
                  startSquare: suggestedMove.from,
                  endSquare: suggestedMove.to,
                  color: theme.hint,
                },
              ]
            : [],
          clearArrowsOnClick: false,
          clearArrowsOnPositionChange: false,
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
          onSquareClick: ({ square }) => {
            setCursor(square);
            onSquareClick(square);
          },
          onPieceDrop: ({ sourceSquare, targetSquare, piece }) => {
            setDragSource(null);
            setHoverSquare(null);
            if (!targetSquare || movable === "none") return false;
            setCursor(targetSquare);
            if (isPromotion(piece.pieceType, targetSquare)) {
              // The parent decides whether this move is legal; showing the
              // picker is harmless if it turns out not to be.
              onPromotionRequest(sourceSquare, targetSquare);
              return false;
            }
            const accepted = onDrop(sourceSquare, targetSquare);
            if (accepted) skipSlideRef.current = true;
            return accepted;
          },
        }}
      />
    </div>
  );
}
