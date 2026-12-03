import type { GameProps } from "../registry";
import { ArcadeShell } from "../shared/ArcadeShell";
import { snakeDefinition } from "./definition";

/** Snake's entry point: the shared shell plus its definition. */
export default function Game({ user, game }: GameProps) {
  return <ArcadeShell game={game} user={user} definition={snakeDefinition} />;
}
