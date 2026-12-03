/**
 * The seam between Snake and the shared shell.
 *
 * Two things are specific to this game and can fail silently: four direction
 * buttons that must each reach a real engine input (the shell renders a custom
 * pad, so a name typo is a dead button), and the tap-action model — a direction
 * is a *request*, so a press must queue a turn and a release must do nothing.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { fakeCanvas, resetHarness } from "../shared/testHarness";
import type { ArcadeEngine } from "../shared/types";
import { snakeControlNames, snakeDefinition } from "./definition";
import type { Direction } from "./types";

interface EngineInternals {
  dir: Direction;
  queued: Direction[];
}

const SHELL_CALLS = [
  "start",
  "pause",
  "resume",
  "togglePause",
  "primaryAction",
  "setInput",
  "toggleMute",
  "destroy",
] as const;

/**
 * A direction is only a legal turn when it is neither the current heading nor
 * its reverse, so each button is tested from a heading where it is valid.
 */
const TURNED_FROM: Record<Direction, Direction> = {
  up: "left",
  left: "up",
  down: "right",
  right: "down",
};

let engine: ArcadeEngine;

beforeEach(() => {
  resetHarness();
  engine = snakeDefinition.createEngine(fakeCanvas(), {});
});

afterEach(() => {
  engine.destroy();
});

describe("snake definition", () => {
  it("builds an engine that exposes the whole shell contract", () => {
    for (const call of SHELL_CALLS) {
      assert.equal(
        typeof (engine as unknown as Record<string, unknown>)[call],
        "function",
        `the shell calls ${call}(), and the engine does not implement it`,
      );
    }
  });

  it("declares four controls that each reach a real engine input", () => {
    assert.deepEqual([...snakeControlNames], ["up", "left", "down", "right"]);
    assert.deepEqual(
      snakeDefinition.controls.map((control) => control.name),
      [...snakeControlNames],
    );

    engine.start();
    const internals = engine as unknown as EngineInternals;
    for (const control of snakeDefinition.controls) {
      const name = control.name as Direction;
      internals.dir = TURNED_FROM[name];
      internals.queued = [];
      engine.setInput(name, true);
      assert.deepEqual(internals.queued, [name], `control "${name}" queues no turn`);
      // A release carries no information, and must not clear the queued turn.
      engine.setInput(name, false);
      assert.deepEqual(internals.queued, [name]);
    }
  });

  it("lays out its own four-button d-pad", () => {
    const render = snakeDefinition.renderControls;
    assert.ok(render, "Snake needs a custom d-pad");

    const markup = renderToStaticMarkup(<>{render(() => ({}) as never)}</>);
    assert.equal((markup.match(/<button/g) ?? []).length, 4);
    for (const label of ["Turn up", "Turn left", "Turn down", "Turn right"]) {
      assert.ok(markup.includes(`aria-label="${label}"`), `missing button: ${label}`);
    }
    for (const area of ["snake-up", "snake-left", "snake-down", "snake-right"]) {
      assert.ok(markup.includes(area), `missing pad area: ${area}`);
    }
  });

  it("maps a finished run onto the score report the API accepts", () => {
    assert.deepEqual(snakeDefinition.submission({ score: 1230, level: 4 }), {
      kind: "score",
      score: 1230,
      level: 4,
    });
  });

  it("renders its HUD", () => {
    const markup = renderToStaticMarkup(
      <>{snakeDefinition.renderHud({ score: 1230, level: 4, length: 11 })}</>,
    );
    assert.ok(markup.includes("1230"));
    assert.ok(markup.includes("LEVEL 4"));
    assert.ok(markup.includes("LENGTH 11"));
  });
});
