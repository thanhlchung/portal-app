import { getLesson, getTheme, resolveLessonExample, type ThemeId } from "@chess/core";
import { ChessBoard } from "./ChessBoard";
import { IconChevronRight } from "./Icons";
import { Modal } from "./Modal";
import type { BoardTheme } from "../lib/boardThemes";

interface LessonDialogProps {
  themeId: ThemeId | null;
  boardTheme: BoardTheme;
  onClose: () => void;
  onDrill: (themeId: ThemeId) => void;
}

/**
 * One theme lesson: definition, recognition signs and annotated example
 * positions. The board shows the position before the key move, with the
 * moving piece selected and its destination marked.
 */
export function LessonDialog({ themeId, boardTheme, onClose, onDrill }: LessonDialogProps) {
  const theme = themeId ? getTheme(themeId) : null;
  const lesson = themeId ? getLesson(themeId) : null;

  return (
    <Modal
      open={themeId !== null}
      title={theme ? `${theme.name} lesson` : "Theme lesson"}
      onClose={onClose}
      wide
    >
      {theme && lesson && (
        <div className="lesson">
          <p className="lesson-definition">{lesson.definition}</p>

          {lesson.note && <p className="callout info lesson-note">{lesson.note}</p>}

          <section className="lesson-section" aria-labelledby={`lesson-${theme.id}-signs`}>
            <h3 id={`lesson-${theme.id}-signs`} className="lesson-section-title">
              Signs to look for
            </h3>
            <ul className="lesson-signs">
              {lesson.signs.map((sign) => (
                <li key={sign}>{sign}</li>
              ))}
            </ul>
          </section>

          <section className="lesson-section" aria-labelledby={`lesson-${theme.id}-examples`}>
            <h3 id={`lesson-${theme.id}-examples`} className="lesson-section-title">
              Annotated examples
            </h3>
            <p className="lesson-legend">
              The moving piece is outlined and its destination is marked.
            </p>

            {lesson.examples.map((example, index) => {
              const move = resolveLessonExample(example);
              const mover = move.color === "w" ? "White" : "Black";
              return (
                <figure className="lesson-example" key={`${theme.id}-${index}`}>
                  <div className="lesson-example-board">
                    <ChessBoard
                      id={`lesson-${theme.id}-${index}`}
                      fen={example.fen}
                      orientation={move.color === "w" ? "white" : "black"}
                      theme={boardTheme}
                      movable="none"
                      selected={move.from}
                      legalTargets={[move.to]}
                      showLegalMoves
                      lastMove={null}
                      onSquareClick={() => undefined}
                      onDrop={() => false}
                      onPromotionRequest={() => undefined}
                      compact
                      ariaLabel={`Lesson example ${index + 1}: ${example.title}. ${mover} to move and play ${example.move}.`}
                    />
                  </div>
                  <figcaption className="lesson-example-copy">
                    <span className="lesson-example-number">Example {index + 1}</span>
                    <h4>{example.title}</h4>
                    <p className="lesson-example-move">
                      <span>{mover} to move</span>
                      <strong>{example.move}</strong>
                    </p>
                    <p>{example.annotation}</p>
                  </figcaption>
                </figure>
              );
            })}
          </section>

          <button
            type="button"
            className="button primary lesson-drill"
            onClick={() => onDrill(theme.id)}
          >
            Drill this theme
            <IconChevronRight />
          </button>
        </div>
      )}
    </Modal>
  );
}
