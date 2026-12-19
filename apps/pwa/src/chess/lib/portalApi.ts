import type { ChessImportResult, ImportPlatform } from "@portal/api";
import { api, ApiError, unwrap } from "../../lib/api";
import type { Profile } from "./profile.ts";

/**
 * The chess trainer's cloud document, stored by the portal API.
 *
 * Unlike a standalone portal, there is no sign-in or account management here:
 * the portal owns the session and the account. These wrappers keep the chess
 * sync store's small error surface while the actual requests go through the
 * portal's typed Hono client.
 */
export interface RemoteProfileResponse {
  profile: Record<string, unknown> | null;
  updatedAt: string | null;
}

export interface SavedProfileResponse {
  profile: Record<string, unknown>;
  updatedAt: string;
}

export interface ExplanationRequest {
  puzzleId: string;
  kind: "idea" | "wrong";
  fen: string;
  solverColor: "w" | "b";
  solution: string[];
  wrongMove?: string;
  wrongFen?: string;
  bestLine?: string[];
  refutation?: string[];
  bestEvalCp?: number;
  wrongEvalCp?: number;
  theme?: string;
}

export interface ExplanationVotes {
  helpful: number;
  unhelpful: number;
  vote: "helpful" | "wrong" | null;
}

export interface ExplanationResponse {
  key: string;
  explanation: string;
  source: "llm" | "template";
  model: string | null;
  cached: boolean;
  fallbackReason?: "no_key" | "budget" | "provider_error" | "invalid_answer";
  fallbackDetail?: string;
  votes: ExplanationVotes;
}

export class PortalApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code = "PORTAL_REQUEST_FAILED") {
    super(message);
    this.name = "PortalApiError";
    this.status = status;
    this.code = code;
  }
}

function asPortalError(error: unknown): never {
  if (error instanceof ApiError) {
    throw new PortalApiError(error.message, error.status, error.code);
  }
  if (error instanceof TypeError) {
    throw new PortalApiError("The sync service could not be reached.", 0, "OFFLINE");
  }
  throw error;
}

export async function getRemoteProfile(): Promise<RemoteProfileResponse> {
  try {
    return await unwrap<RemoteProfileResponse>(await api.chess.profile.$get());
  } catch (error) {
    asPortalError(error);
  }
}

export async function putRemoteProfile(profile: Profile): Promise<SavedProfileResponse> {
  try {
    return await unwrap<SavedProfileResponse>(
      // The server validates the transport shape; the trainer's Profile is the
      // richer source type, so the route's inferred JSON type is narrower.
      await api.chess.profile.$put({ json: { profile } as never }),
    );
  } catch (error) {
    asPortalError(error);
  }
}

export async function importPublicGames(
  platform: ImportPlatform,
  username: string,
  max = 100,
): Promise<ChessImportResult> {
  try {
    return await unwrap<ChessImportResult>(
      await api.chess.import.$post({ json: { platform, username, max } }),
    );
  } catch (error) {
    asPortalError(error);
  }
}

export async function explainPosition(input: ExplanationRequest): Promise<ExplanationResponse> {
  try {
    return await unwrap<ExplanationResponse>(await api.chess.explain.$post({ json: input }));
  } catch (error) {
    asPortalError(error);
  }
}

export async function voteExplanation(
  key: string,
  vote: "helpful" | "wrong",
): Promise<ExplanationVotes> {
  try {
    return await unwrap<ExplanationVotes>(
      await api.chess.explain.vote.$post({ json: { key, vote } }),
    );
  } catch (error) {
    asPortalError(error);
  }
}

export async function deleteRemoteProfile(): Promise<void> {
  try {
    const response = await api.chess.profile.$delete();
    if (!response.ok) {
      let message = `http_${response.status}`;
      try {
        const body = (await response.json()) as { error?: string };
        message = body.error ?? message;
      } catch {
        // Keep the status-based code for a non-JSON error body.
      }
      throw new ApiError(response.status, message);
    }
  } catch (error) {
    asPortalError(error);
  }
}
