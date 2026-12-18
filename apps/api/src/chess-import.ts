/**
 * Public game import for the chess trainer.
 *
 * The browser never calls Lichess or Chess.com directly: the portal API makes
 * one request at a time, backs off on 429, and normalizes both providers to the
 * same shape. These are public endpoints and need no password or API key.
 */

export type ImportPlatform = "lichess" | "chess.com";
export type ImportColor = "w" | "b";
export type ImportResult = "win" | "loss" | "draw";

export interface ImportedGamePayload {
  id: string;
  platform: ImportPlatform;
  username: string;
  url?: string;
  pgn: string;
  playedAt?: string;
  timeControl?: string;
  playerColor: ImportColor;
  playerRating?: number;
  opponent?: string;
  result: ImportResult;
}

export interface ChessImportResult {
  platform: ImportPlatform;
  username: string;
  games: ImportedGamePayload[];
  fetchedAt: string;
}

export class ChessImportError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ChessImportError";
  }
}

export interface ImportOptions {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

const USER_AGENT = "ChessTacticsPortal/1.0";
const MAX_ATTEMPTS = 3;
const CHESS_COM_ARCHIVE_LIMIT = 4;

function validateUsername(value: string): string {
  const username = value.trim();
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(username)) {
    throw new ChessImportError(400, "invalid_username", "Use a public username with letters, numbers, _ or -.");
  }
  return username;
}

async function request(
  url: string,
  headers: Record<string, string>,
  options: ImportOptions,
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        headers: { "user-agent": USER_AGENT, ...headers },
        signal: AbortSignal.timeout(25_000),
      });
    } catch (error) {
      throw new ChessImportError(
        502,
        "import_unavailable",
        `Could not reach the game provider: ${error instanceof Error ? error.message : "network error"}`,
      );
    }
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get("retry-after") ?? "1");
      const seconds = Number.isFinite(retryAfter) ? Math.min(30, Math.max(0.5, retryAfter)) : 1;
      if (attempt + 1 < MAX_ATTEMPTS) {
        await sleep(seconds * 1_000);
        continue;
      }
      throw new ChessImportError(429, "rate_limited", "The game provider rate-limited the import. Try again shortly.");
    }
    if (response.status === 404) {
      throw new ChessImportError(404, "not_found", "No public games were found for that username.");
    }
    if (!response.ok) {
      throw new ChessImportError(502, "import_failed", `The game provider returned HTTP ${response.status}.`);
    }
    return response;
  }
  throw new ChessImportError(429, "rate_limited", "The game provider rate-limited the import. Try again shortly.");
}

function resultFor(color: ImportColor, winner: "white" | "black" | undefined): ImportResult {
  if (!winner) return "draw";
  return (winner === "white") === (color === "w") ? "win" : "loss";
}

async function importLichessGames(username: string, max: number, options: ImportOptions): Promise<ImportedGamePayload[]> {
  const url = new URL(`https://lichess.org/api/games/user/${encodeURIComponent(username)}`);
  url.searchParams.set("max", String(max));
  url.searchParams.set("rated", "true");
  url.searchParams.set("clocks", "true");
  url.searchParams.set("pgnInJson", "true");
  url.searchParams.set("perfType", "bullet,blitz,rapid,classical");
  const response = await request(url.toString(), { accept: "application/x-ndjson" }, options);
  const text = await response.text();
  const games: ImportedGamePayload[] = [];

  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let game: {
      id?: string;
      rated?: boolean;
      variant?: string;
      speed?: string;
      createdAt?: number;
      lastMoveAt?: number;
      winner?: "white" | "black";
      pgn?: string;
      players?: {
        white?: { user?: { name?: string; id?: string }; rating?: number };
        black?: { user?: { name?: string; id?: string }; rating?: number };
      };
    };
    try {
      game = JSON.parse(line) as typeof game;
    } catch {
      continue;
    }
    if (!game.id || !game.pgn || game.variant !== "standard" || game.rated === false) continue;
    const white = game.players?.white;
    const black = game.players?.black;
    const whiteId = (white?.user?.id ?? white?.user?.name ?? "").toLowerCase();
    const blackId = (black?.user?.id ?? black?.user?.name ?? "").toLowerCase();
    const lower = username.toLowerCase();
    const playerColor: ImportColor | null =
      whiteId === lower ? "w" : blackId === lower ? "b" : null;
    if (!playerColor) continue;
    const side = playerColor === "w" ? white : black;
    const other = playerColor === "w" ? black : white;
    const playedAtMs = game.lastMoveAt ?? game.createdAt;
    games.push({
      id: `lichess:${game.id}`,
      platform: "lichess",
      username,
      url: `https://lichess.org/${game.id}`,
      pgn: game.pgn,
      ...(playedAtMs ? { playedAt: new Date(playedAtMs).toISOString() } : {}),
      ...(game.speed ? { timeControl: game.speed } : {}),
      playerColor,
      ...(typeof side?.rating === "number" ? { playerRating: side.rating } : {}),
      ...(other?.user?.name ? { opponent: other.user.name } : {}),
      result: resultFor(playerColor, game.winner),
    });
  }
  return games.slice(0, max);
}

function sideResult(result: string | undefined, winner: string | undefined): ImportResult {
  if (result === "win") return "win";
  if (winner === "win") return "loss";
  return "draw";
}

async function importChessComGames(username: string, max: number, options: ImportOptions): Promise<ImportedGamePayload[]> {
  const lower = username.toLowerCase();
  const archivesResponse = await request(
    `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`,
    { accept: "application/json" },
    options,
  );
  const archives = ((await archivesResponse.json()) as { archives?: string[] }).archives ?? [];
  const games: ImportedGamePayload[] = [];

  for (const archiveUrl of [...archives].reverse().slice(0, CHESS_COM_ARCHIVE_LIMIT)) {
    const archiveResponse = await request(archiveUrl, { accept: "application/json" }, options);
    const archive = (await archiveResponse.json()) as {
      games?: Array<{
        url?: string;
        pgn?: string;
        uuid?: string;
        rated?: boolean;
        rules?: string;
        time_class?: string;
        time_control?: string;
        end_time?: number;
        white?: { username?: string; rating?: number; result?: string };
        black?: { username?: string; rating?: number; result?: string };
      }>;
    };
    for (const game of archive.games ?? []) {
      if (!game.pgn || !game.rated || game.rules !== "chess") continue;
      const whiteName = (game.white?.username ?? "").toLowerCase();
      const blackName = (game.black?.username ?? "").toLowerCase();
      const playerColor: ImportColor | null = whiteName === lower ? "w" : blackName === lower ? "b" : null;
      if (!playerColor) continue;
      const side = playerColor === "w" ? game.white : game.black;
      const other = playerColor === "w" ? game.black : game.white;
      games.push({
        id: `chess.com:${game.uuid ?? game.url ?? `${game.end_time}`}`,
        platform: "chess.com",
        username,
        ...(game.url ? { url: game.url } : {}),
        pgn: game.pgn,
        ...(game.end_time ? { playedAt: new Date(game.end_time * 1_000).toISOString() } : {}),
        ...(game.time_class || game.time_control ? { timeControl: game.time_class ?? game.time_control } : {}),
        playerColor,
        ...(typeof side?.rating === "number" ? { playerRating: side.rating } : {}),
        ...(other?.username ? { opponent: other.username } : {}),
        result: sideResult(side?.result, other?.result),
      });
    }
    if (games.length >= max) break;
  }
  return games.sort((a, b) => (b.playedAt ?? "").localeCompare(a.playedAt ?? "")).slice(0, max);
}

export async function importChessGames(
  platform: ImportPlatform,
  rawUsername: string,
  max: number,
  options: ImportOptions = {},
): Promise<ChessImportResult> {
  const username = validateUsername(rawUsername);
  const safeMax = Math.min(100, Math.max(1, Math.floor(max)));
  const games =
    platform === "lichess"
      ? await importLichessGames(username, safeMax, options)
      : await importChessComGames(username, safeMax, options);
  return {
    platform,
    username,
    games,
    fetchedAt: (options.now ?? (() => new Date()))().toISOString(),
  };
}
