import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Chess, type Move, type Square } from "chess.js";
import type { Color } from "@chess/core";
import { ChessBoard } from "../components/ChessBoard";
import { EvalBar, EvalReadout } from "../components/EvalBar";
import { bestMoveSuggestion } from "../lib/bestMove";
import { PromotionPicker } from "../components/PromotionPicker";
import { getBoardTheme } from "../lib/boardThemes";
import { getEngine } from "../lib/engine";
import {
  PLAY_DIFFICULTIES,
  canTakeBack,
  getPlayDifficulty,
  isPlayDifficulty,
  isPromotionMove,
  parseUciMove,
} from "../lib/play";
import type { Settings } from "../lib/profile";
import { setProfile, useProfile } from "../lib/profileStore";
import { playCapture, playMove, unlockAudio } from "../lib/sound";
import { useEngineEval } from "../lib/useEngineEval";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

interface PendingMove {
  from: string;
  to: string;
  san: string;
}

interface PromotionState {
  from: string;
  to: string;
  color: Color;
}

/**
 * Free game against the shared Stockfish worker. The board reuses the same
 * ChessBoard, theme, sounds and slides as the trainer.
 *
 * The player's move can stop at a confirmation step before Stockfish replies;
 * while waiting, Undo takes the move back. If a game starts with Black, White
 * (Stockfish) moves first.
 */
export function PlayScreen({ active }: { active: boolean }) {
  const profile = useProfile();
  const gameRef = useRef<Chess>(new Chess());
  const runIdRef = useRef(0);
  const [fen, setFen] = useState(START_FEN);
  const [playerColor, setPlayerColor] = useState<Color>("w");
  const [selected, setSelected] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [promotion, setPromotion] = useState<PromotionState | null>(null);
  const [thinking, setThinking] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);

  const [boardSize, setBoardSize] = useState<number | null>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const boardRowRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  const position = useMemo(() => new Chess(fen), [fen]);
  const gameOver = position.isGameOver();
  const showEval = profile.settings.playShowEval;
  const showBestMove = profile.settings.playShowBestMove;
  const difficulty = getPlayDifficulty(profile.settings.playDifficulty);
  const boardTheme = getBoardTheme(profile.settings.boardTheme);
  const evaluation = useEngineEval({ fen, enabled: active && (showEval || showBestMove) });
  const playerTurn = !gameOver && !pending && !thinking && position.turn() === playerColor;
  const bestMove = useMemo(
    () => (showBestMove ? bestMoveSuggestion(evaluation, fen, playerColor, playerTurn) : null),
    [evaluation, fen, playerColor, playerTurn, showBestMove],
  );

  const targets = useMemo<string[]>(() => {
    if (!selected || !playerTurn || promotion) return [];
    try {
      return position
        .moves({ square: selected as Square, verbose: true })
        .map((move) => move.to);
    } catch {
      return [];
    }
  }, [playerTurn, position, promotion, selected]);

  const { lastMove, takeBackAvailable } = useMemo(() => {
    const history = gameRef.current.history({ verbose: true });
    const last = history.at(-1);
    return {
      lastMove: last ? { from: last.from, to: last.to } : null,
      takeBackAvailable: canTakeBack(history, playerColor),
    };
  }, [fen, playerColor]);

  const resultText = gameOver
    ? position.isCheckmate()
      ? position.turn() === playerColor
        ? "Checkmate — Stockfish wins"
        : "Checkmate — you win"
      : position.isStalemate()
        ? "Draw — stalemate"
        : "Draw"
    : null;
  const statusText =
    resultText ??
    (pending
      ? `Confirm ${pending.san}`
      : engineError
        ? engineError
        : thinking
          ? "Stockfish is thinking…"
          : position.turn() === playerColor
            ? "Your move"
            : "Computer to move");

  useEffect(() => {
    if (!active || gameOver || pending || thinking || engineError || promotion) return;
    if (position.turn() === playerColor) return;

    const runId = runIdRef.current;
    const level = getPlayDifficulty(profile.settings.playDifficulty);
    setThinking(true);
    setEngineError(null);
    void getEngine()
      .chooseMove(fen, level.skill, level.depth)
      .then((uci) => {
        if (runIdRef.current !== runId) return;
        setThinking(false);
        const parsed = uci ? parseUciMove(uci) : null;
        if (!parsed) {
          setEngineError("Stockfish returned no move.");
          return;
        }
        const game = gameRef.current;
        let played: Move | null = null;
        try {
          played = game.move({
            from: parsed.from,
            to: parsed.to,
            ...(parsed.promotion ? { promotion: parsed.promotion } : {}),
          });
        } catch {
          played = null;
        }
        if (!played) {
          setEngineError("Stockfish returned an illegal move.");
          return;
        }
        setFen(game.fen());
        if (played.captured) playCapture(profile.settings.sound);
        else playMove(profile.settings.sound);
      })
      .catch(() => {
        if (runIdRef.current !== runId) return;
        setThinking(false);
        setEngineError("Stockfish couldn't move.");
      });
  }, [
    active,
    engineError,
    fen,
    gameOver,
    pending,
    playerColor,
    position,
    profile.settings.playDifficulty,
    profile.settings.sound,
    promotion,
    thinking,
  ]);

  useLayoutEffect(() => {
    if (!active) return;
    const layout = layoutRef.current;
    const row = boardRowRef.current;
    const toolbar = toolbarRef.current;
    const footer = footerRef.current;
    const panel = panelRef.current;
    if (!layout || !row || !toolbar || !footer || !panel) return;

    const measure = (): void => {
      const width = row.clientWidth;
      const height = layout.clientHeight;
      if (width <= 0 || height <= 0) return;
      const stacked = window.matchMedia("(max-width: 979px)").matches;
      const rowGap = Number.parseFloat(getComputedStyle(layout).rowGap) || 0;
      const reserved =
        toolbar.offsetHeight +
        footer.offsetHeight +
        rowGap * (stacked ? 3 : 2) +
        (stacked ? panel.offsetHeight : 0);
      const rail = 18;
      const next = Math.max(
        160,
        Math.min(620, Math.floor(Math.min(width - rail, height - reserved))),
      );
      setBoardSize((previous) => (previous === next ? previous : next));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(layout);
    observer.observe(toolbar);
    observer.observe(footer);
    observer.observe(panel);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [active]);

  function updateSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
    setProfile((previous) => ({
      ...previous,
      settings: { ...previous.settings, [key]: value },
    }));
  }

  function startGame(color: Color = playerColor): void {
    runIdRef.current += 1;
    gameRef.current = new Chess();
    setFen(gameRef.current.fen());
    setPlayerColor(color);
    setSelected(null);
    setPending(null);
    setPromotion(null);
    setThinking(false);
    setEngineError(null);
    if (profile.settings.sound) unlockAudio();
  }

  function makePlayerMove(from: string, to: string, promotionPiece?: "q" | "r" | "b" | "n"): void {
    if (pending || thinking || gameOver || position.turn() !== playerColor) return;
    const game = gameRef.current;
    let played: Move | null = null;
    try {
      played = game.move({
        from,
        to,
        ...(promotionPiece ? { promotion: promotionPiece } : {}),
      });
    } catch {
      played = null;
    }
    if (!played) {
      setSelected(null);
      return;
    }
    if (profile.settings.sound) unlockAudio();
    setFen(game.fen());
    setSelected(null);
    setPromotion(null);
    if (played.captured) playCapture(profile.settings.sound);
    else playMove(profile.settings.sound);
    if (profile.settings.playConfirmMove && !game.isGameOver()) {
      setPending({ from, to, san: played.san });
    }
  }

  function handleSquareClick(square: string): void {
    if (!playerTurn || promotion) return;
    if (selected && targets.includes(square)) {
      const piece = gameRef.current.get(selected as Square);
      if (piece && isPromotionMove(piece, square)) {
        setPromotion({ from: selected, to: square, color: playerColor });
        setSelected(null);
        return;
      }
      makePlayerMove(selected, square);
      return;
    }
    const piece = gameRef.current.get(square as Square);
    if (piece && piece.color === playerColor) setSelected(square);
    else setSelected(null);
  }

  function handleDrop(from: string, to: string): boolean {
    if (!playerTurn || promotion) return false;
    const game = gameRef.current;
    const piece = game.get(from as Square);
    if (!piece || piece.color !== playerColor) return false;
    const legal = game.moves({ square: from as Square, verbose: true }).find((move) => move.to === to);
    if (!legal) return false;
    if (isPromotionMove(piece, to)) {
      setPromotion({ from, to, color: playerColor });
      setSelected(null);
      return false;
    }
    makePlayerMove(from, to);
    return true;
  }

  function handlePromotionRequest(from: string, to: string): void {
    if (!playerTurn || promotion) return;
    setPromotion({ from, to, color: playerColor });
    setSelected(null);
  }

  function choosePromotion(piece: "q" | "r" | "b" | "n"): void {
    if (!promotion) return;
    const current = promotion;
    setPromotion(null);
    makePlayerMove(current.from, current.to, piece);
  }

  function confirmMove(): void {
    if (!pending) return;
    setPending(null);
  }

  function undoPendingMove(): void {
    if (!pending) return;
    gameRef.current.undo();
    setFen(gameRef.current.fen());
    setPending(null);
    setSelected(null);
    setPromotion(null);
  }

  function takeBackMove(): void {
    if (!takeBackAvailable || pending || thinking) return;
    const game = gameRef.current;
    game.undo();
    game.undo();
    setFen(game.fen());
    setSelected(null);
    setPromotion(null);
    setPending(null);
    setEngineError(null);
  }

  function retryComputer(): void {
    setEngineError(null);
  }

  const playActions = pending ? (
    <span className="play-confirm-actions">
      <button type="button" className="button primary compact" onClick={confirmMove}>
        Confirm
      </button>
      <button type="button" className="button secondary compact" onClick={undoPendingMove}>
        Undo
      </button>
    </span>
  ) : engineError ? (
    <button type="button" className="button secondary compact" onClick={retryComputer}>
      Retry
    </button>
  ) : takeBackAvailable ? (
    <button type="button" className="button secondary compact" onClick={takeBackMove}>
      Take back
    </button>
  ) : null;

  return (
    <section className="train-screen">
    <div className="train-layout play-layout" ref={layoutRef}>
      <h1 className="sr-only">Play against Stockfish</h1>

      <div className="train-toolbar play-toolbar" ref={toolbarRef}>
        <div className="play-title">
          <span className="eyebrow">Play</span>
          <strong>Stockfish</strong>
        </div>
        <button type="button" className="button secondary compact" onClick={() => startGame()}>
          New game
        </button>
      </div>

      <div className="board-row" ref={boardRowRef}>
        <div className="board-eval-layout has-eval">
          {showEval ? (
            <EvalBar evaluation={evaluation} solverColor={playerColor} />
          ) : (
            <div className="eval-rail-placeholder" aria-hidden="true" />
          )}
          <div
            className="board-shell"
            style={boardSize ? { width: `${boardSize}px` } : undefined}
          >
            <ChessBoard
              id="play-board"
              fen={fen}
              orientation={playerColor === "w" ? "white" : "black"}
              theme={boardTheme}
              ariaLabel={`Chess board, playing Stockfish as ${
                playerColor === "w" ? "White" : "Black"
              }`}
              movable={playerTurn && !promotion ? playerColor : "none"}
              selected={selected}
              legalTargets={targets}
              showLegalMoves={profile.settings.showLegalMoves}
              lastMove={lastMove}
              suggestedMove={bestMove ? { from: bestMove.from, to: bestMove.to } : null}
              hintSquare={null}
              onSquareClick={handleSquareClick}
              onDrop={handleDrop}
              onPromotionRequest={handlePromotionRequest}
            />
            {promotion && (
              <PromotionPicker
                color={promotion.color}
                onSelect={choosePromotion}
                onCancel={() => setPromotion(null)}
              />
            )}
          </div>
        </div>
      </div>

      <div className="board-footer play-footer" ref={footerRef}>
        {pending ? (
          <span className="board-footer-turn" role="status" aria-live="polite">
            <span className={`turn-dot is-${playerColor === "w" ? "white" : "black"}`} />
            {statusText}
          </span>
        ) : engineError ? (
          <span className="board-footer-turn" role="status" aria-live="polite">
            {statusText}
          </span>
        ) : (
          <span className="board-footer-turn" role="status" aria-live="polite">
            <span className={`turn-dot is-${position.turn() === "w" ? "white" : "black"}`} />
            {statusText}
          </span>
        )}
        <span className="play-footer-actions">{playActions}</span>
      </div>

      <aside className="panel play-panel" ref={panelRef} aria-label="Play controls">
        <div className="play-panel-body">
          {playActions && <div className="play-panel-actions">{playActions}</div>}
          {(showEval || bestMove) && (
            <div className="review-readout-row">
              {showEval && <EvalReadout evaluation={evaluation} solverColor={playerColor} />}
              {bestMove && (
                <span
                  className="eval-suggestion"
                  role="status"
                  aria-live="polite"
                  aria-label={`Best move ${bestMove.san}`}
                >
                  <span className="eyebrow">Best</span>
                  <strong>{bestMove.san}</strong>
                </span>
              )}
            </div>
          )}
          <div className="play-side-row">
            <span>
              <strong>Play as</strong>
              <span>Changing sides starts a new game.</span>
            </span>
            <div className="play-side-buttons" role="group" aria-label="Play as">
              {(["w", "b"] as const).map((color) => (
                <button
                  key={color}
                  type="button"
                  className={`button compact play-side ${playerColor === color ? "is-active" : ""}`}
                  aria-pressed={playerColor === color}
                  onClick={() => {
                    if (playerColor !== color) startGame(color);
                  }}
                >
                  {color === "w" ? "White" : "Black"}
                </button>
              ))}
            </div>
          </div>

          <label className="setting-row" htmlFor="play-difficulty">
            <span>
              <strong>Difficulty</strong>
              <span>{difficulty.label} · {difficulty.rating}</span>
            </span>
            <select
              id="play-difficulty"
              value={profile.settings.playDifficulty}
              onChange={(event) => {
                if (isPlayDifficulty(event.target.value)) {
                  updateSetting("playDifficulty", event.target.value);
                }
              }}
            >
              {PLAY_DIFFICULTIES.map((level) => (
                <option key={level.id} value={level.id}>
                  {level.label}
                </option>
              ))}
            </select>
          </label>

          <div className="setting-row">
            <span>
              <strong>Live evaluation</strong>
              <span>Show Stockfish's evaluation rail during the game. Off by default.</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={profile.settings.playShowEval}
              aria-label="Show live evaluation"
              className={`switch ${profile.settings.playShowEval ? "is-on" : ""}`}
              onClick={() => updateSetting("playShowEval", !profile.settings.playShowEval)}
            >
              <span className="switch-track">
                <span className="switch-thumb" />
              </span>
            </button>
          </div>

          <div className="setting-row">
            <span>
              <strong>Best move hint</strong>
              <span>Show Stockfish's best move and arrow for your position during the game.</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={profile.settings.playShowBestMove}
              aria-label="Show best move hint"
              className={`switch ${profile.settings.playShowBestMove ? "is-on" : ""}`}
              onClick={() => updateSetting("playShowBestMove", !profile.settings.playShowBestMove)}
            >
              <span className="switch-track">
                <span className="switch-thumb" />
              </span>
            </button>
          </div>

          <div className="setting-row">
            <span>
              <strong>Confirm my move</strong>
              <span>Stockfish waits until you confirm; Undo lets you take it back.</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={profile.settings.playConfirmMove}
              aria-label="Confirm my move before Stockfish replies"
              className={`switch ${profile.settings.playConfirmMove ? "is-on" : ""}`}
              onClick={() => updateSetting("playConfirmMove", !profile.settings.playConfirmMove)}
            >
              <span className="switch-track">
                <span className="switch-thumb" />
              </span>
            </button>
          </div>

        </div>
      </aside>
    </div>
    </section>
  );
}
