import type { Profile } from "./profile.ts";

export const SYNC_META_KEY = "chess-tactics:portal";

export interface SyncMeta {
  /** The account whose profile was last written to this browser. */
  accountId?: string;
  email?: string;
  lastSyncedAt?: string;
}

export type ReconcileDecision = "use-remote" | "upload-local" | "conflict";

export function hasTrainingProgress(profile: Profile): boolean {
  return profile.attempts.length > 0 || profile.reviews.length > 0;
}

export function sameProfile(a: Profile, b: Profile): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Decide what to do when a signed-in account meets the local profile.
 *
 * - A fresh portal account accepts this browser's local document (for example
 *   progress cached from before the portal integration), unless that document
 *   belongs to a different account.
 * - Signing out clears the local document, so a new account normally starts
 *   empty and adopts the server copy.
 * - An empty device adopts the account profile.
 * - Both sides having different progress is a user decision; silently picking
 *   a winner would destroy data.
 * - A profile belonging to a different account never uploads itself into a
 *   fresh account without asking.
 */
export function decideReconcile(options: {
  local: Profile;
  remote: Profile | null;
  localOwnerId?: string;
  accountId: string;
}): ReconcileDecision {
  const { local, remote, localOwnerId, accountId } = options;
  const localHasProgress = hasTrainingProgress(local);
  if (remote === null) {
    if (localHasProgress && localOwnerId && localOwnerId !== accountId) return "conflict";
    return "upload-local";
  }
  if (!localHasProgress) return "use-remote";
  if (sameProfile(local, remote)) return "use-remote";
  return "conflict";
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readSyncMeta(): SyncMeta {
  const store = storage();
  if (!store) return {};
  try {
    const raw = store.getItem(SYNC_META_KEY);
    if (!raw) return {};
    const value = JSON.parse(raw) as unknown;
    if (typeof value !== "object" || value === null) return {};
    const record = value as Record<string, unknown>;
    return {
      ...(typeof record.accountId === "string" ? { accountId: record.accountId } : {}),
      ...(typeof record.email === "string" ? { email: record.email } : {}),
      ...(typeof record.lastSyncedAt === "string"
        ? { lastSyncedAt: record.lastSyncedAt }
        : {}),
    };
  } catch {
    return {};
  }
}

export function writeSyncMeta(meta: SyncMeta): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(SYNC_META_KEY, JSON.stringify(meta));
  } catch {
    // A full or blocked localStorage is not fatal for an in-memory session.
  }
}

export function clearSyncMeta(): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(SYNC_META_KEY);
  } catch {
    // Nothing else to do.
  }
}
