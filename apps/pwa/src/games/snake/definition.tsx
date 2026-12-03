import { formatScore } from "../shared/format";
import type { ArcadeDefinition, ControlSpec, GameResult } from "../shared/types";
import { SnakeGame } from "./engine";
import type { ControlName, HudState } from "./types";

/**
 * Snake as far as the shell is concerned.
 *
 * Four direction buttons, because that is the whole control scheme: the shell
 * renders them as the usual 3×2 d-pad, and the engine treats each press as a
 * turn request rather than a held direction.
 */
const PAD: readonly (ControlSpec & { area: string; name: ControlName })[] = [
  { name: "up", glyph: "\u25B2", label: "Turn up", area: "snake-up" },
  { name: "left", glyph: "\u25C0", label: "Turn left", area: "snake-left" },
  { name: "down", glyph: "\u25BC", label: "Turn down", area: "snake-down" },
  { name: "right", glyph: "\u25B6", label: "Turn right", area: "snake-right" },
];

export const snakeDefinition: ArcadeDefinition<HudState, GameResult> = {
  controls: PAD,

  createEngine: (canvas, events) => new SnakeGame(canvas, events),

  renderHud: (hud) => (
    <>
      <span className="play-score">{formatScore(hud.score)}</span>
      <span className="play-level">LEVEL {hud.level}</span>
      <span className="play-level">LENGTH {hud.length}</span>
    </>
  ),

  renderIntro: () => (
    <dl className="play-keys">
      <div>
        <dt>&#9664; &#9650; &#9660; &#9654;</dt>
        <dd>turn (or WASD)</dd>
      </div>
      <div>
        <dt>apple</dt>
        <dd>eat it to grow</dd>
      </div>
      <div>
        <dt>walls</dt>
        <dd>and your own tail end the run</dd>
      </div>
      <div>
        <dt>pace</dt>
        <dd>four apples a level, and it speeds up</dd>
      </div>
    </dl>
  ),

  renderControls: (bind) => (
    <div className="snake-pad">
      {PAD.map((control) => (
        <button
          key={control.name}
          className={`pad-button ${control.area}`}
          type="button"
          aria-label={control.label}
          {...bind(control.name)}
        >
          <span aria-hidden="true">{control.glyph}</span>
        </button>
      ))}
    </div>
  ),

  submission: (result) => ({ kind: "score", score: result.score, level: result.level }),
};

/** Exported for the definition test: every pad button must be a real input. */
export const snakeControlNames: readonly ControlName[] = PAD.map((control) => control.name);
