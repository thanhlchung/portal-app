import { useSyncExternalStore } from "react";
import {
  createDefaultProfile,
  parseProfile,
  type Profile,
} from "./profile.ts";
import { getProfile, setProfile, subscribeProfile } from "./profileStore.ts";
import {
  getRemoteProfile,
  PortalApiError,
  putRemoteProfile,
} from "./portalApi.ts";
import {
  decideReconcile,
  readSyncMeta,
  writeSyncMeta,
} from "./portalReconcile.ts";

export type SyncPhase =
  | "signed-out"
  | "checking"
  | "syncing"
  | "synced"
  | "offline"
  | "error"
  | "conflict"
  | "unavailable";

export interface SyncConflict {
  local: Profile;
  remote: Profile | null;
}

export interface SyncState {
  phase: SyncPhase;
  userId?: string;
  email?: string;
  message?: string;
  lastSyncedAt?: string;
  conflict?: SyncConflict;
}

export interface SessionUser {
  id: string;
  email: string;
}

const listeners = new Set<() => void>();
let state: SyncState = { phase: "signed-out" };

let activeUserId: string | null = null;
let activeEmail = "";
let ready = false;
let generation = 0;
let suppressProfileEvents = 0;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let pushInFlight = false;
let pushPending = false;

function emit(): void {
  for (const listener of listeners) listener();
}

function setState(next: SyncState): void {
  state = next;
  emit();
}

export function getSyncState(): SyncState {
  return state;
}

export function subscribeSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSyncState(): SyncState {
  return useSyncExternalStore(subscribeSync, getSyncState, getSyncState);
}

function clearPushTimer(): void {
  if (pushTimer !== null) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
}

function accountIdentity(userId: string, email: string): SessionUser {
  return { id: userId, email };
}

function rememberAccount(user: SessionUser, updatedAt: string | null): void {
  writeSyncMeta({
    accountId: user.id,
    email: user.email,
    ...(updatedAt ? { lastSyncedAt: updatedAt } : {}),
  });
}

function applyRemote(profile: Profile): void {
  suppressProfileEvents += 1;
  try {
    setProfile(profile);
  } finally {
    suppressProfileEvents -= 1;
  }
}

function describeError(error: unknown): { phase: SyncPhase; message: string } {
  if (error instanceof PortalApiError) {
    if (error.status === 401) {
      return { phase: "error", message: "Your portal session expired. Return to the portal to sign in again." };
    }
    if (error.status === 0) {
      return {
        phase: "offline",
        message: "The sync service is unavailable. Training still works offline.",
      };
    }
    return {
      phase: "error",
      message: error.message === "INVALID_PROFILE" ? "The server rejected this profile." : error.message,
    };
  }
  return {
    phase: "offline",
    message: "The sync service is unavailable. Training still works offline.",
  };
}

export async function activateSession(user: SessionUser, force = false): Promise<void> {
  if (activeUserId === user.id && !force) return;
  generation += 1;
  const currentGeneration = generation;
  activeUserId = user.id;
  activeEmail = user.email;
  ready = false;
  pushPending = false;
  clearPushTimer();
  setState({ phase: "checking", userId: user.id, email: user.email });

  try {
    const remoteResponse = await getRemoteProfile();
    if (currentGeneration !== generation) return;
    const remote = remoteResponse.profile
      ? parseProfile(JSON.stringify(remoteResponse.profile))
      : null;
    if (remoteResponse.profile && !remote) {
      throw new PortalApiError("The account profile is not valid.", 500, "INVALID_REMOTE_PROFILE");
    }
    const local = getProfile();
    const meta = readSyncMeta();
    const decision = decideReconcile({
      local,
      remote,
      localOwnerId: meta.accountId,
      accountId: user.id,
    });

    if (decision === "use-remote") {
      if (remote) applyRemote(remote);
      const syncedAt = remoteResponse.updatedAt ?? new Date().toISOString();
      rememberAccount(user, syncedAt);
      ready = true;
      setState({
        phase: "synced",
        userId: user.id,
        email: user.email,
        lastSyncedAt: syncedAt,
      });
      return;
    }

    if (decision === "upload-local") {
      const saved = await putRemoteProfile(local);
      if (currentGeneration !== generation) return;
      rememberAccount(user, saved.updatedAt);
      ready = true;
      setState({
        phase: "synced",
        userId: user.id,
        email: user.email,
        lastSyncedAt: saved.updatedAt,
      });
      return;
    }

    setState({
      phase: "conflict",
      userId: user.id,
      email: user.email,
      conflict: { local, remote },
    });
  } catch (error) {
    if (currentGeneration !== generation) return;
    const { phase, message } = describeError(error);
    setState({
      phase,
      userId: user.id,
      email: user.email,
      message,
    });
  }
}

export function handleSignedOut(): void {
  generation += 1;
  activeUserId = null;
  activeEmail = "";
  ready = false;
  pushPending = false;
  clearPushTimer();
  setState({ phase: "signed-out" });
}

export function markPortalUnavailable(): void {
  if (activeUserId) return;
  setState({
    phase: "unavailable",
    message: "The sync service is unavailable. Training still works offline.",
  });
}

export async function resolveConflict(choice: "remote" | "local"): Promise<void> {
  const conflict = state.conflict;
  if (!conflict || !activeUserId) return;
  const generationBefore = generation;
  setState({ ...state, message: "Saving your choice…" });
  try {
    if (choice === "local") {
      const saved = await putRemoteProfile(getProfile());
      if (generationBefore !== generation) return;
      rememberAccount(accountIdentity(activeUserId, activeEmail), saved.updatedAt);
      ready = true;
      setState({
        phase: "synced",
        userId: activeUserId,
        email: activeEmail,
        lastSyncedAt: saved.updatedAt,
      });
      return;
    }

    if (conflict.remote) {
      applyRemote(conflict.remote);
      const syncedAt = new Date().toISOString();
      rememberAccount(accountIdentity(activeUserId, activeEmail), syncedAt);
      ready = true;
      setState({
        phase: "synced",
        userId: activeUserId,
        email: activeEmail,
        lastSyncedAt: syncedAt,
      });
      return;
    }

    const fresh = createDefaultProfile(new Date());
    applyRemote(fresh);
    const saved = await putRemoteProfile(fresh);
    if (generationBefore !== generation) return;
    rememberAccount(accountIdentity(activeUserId, activeEmail), saved.updatedAt);
    ready = true;
    setState({
      phase: "synced",
      userId: activeUserId,
      email: activeEmail,
      lastSyncedAt: saved.updatedAt,
    });
  } catch (error) {
    if (generationBefore !== generation) return;
    const { message } = describeError(error);
    setState({
      phase: "conflict",
      userId: activeUserId,
      email: activeEmail,
      conflict,
      message,
    });
  }
}

async function pushLocal(): Promise<void> {
  if (!activeUserId || !ready) return;
  if (pushInFlight) {
    pushPending = true;
    return;
  }
  pushInFlight = true;
  const generationBefore = generation;
  setState({ phase: "syncing", userId: activeUserId, email: activeEmail });
  try {
    const saved = await putRemoteProfile(getProfile());
    if (generationBefore !== generation) return;
    rememberAccount(accountIdentity(activeUserId, activeEmail), saved.updatedAt);
    setState({
      phase: "synced",
      userId: activeUserId,
      email: activeEmail,
      lastSyncedAt: saved.updatedAt,
    });
  } catch (error) {
    if (generationBefore !== generation) return;
    if (error instanceof PortalApiError && error.status === 401) {
      ready = false;
      pushPending = false;
      clearPushTimer();
    }
    const { phase, message } = describeError(error);
    setState({
      phase,
      userId: activeUserId,
      email: activeEmail,
      message,
    });
  } finally {
    pushInFlight = false;
    if (pushPending && generationBefore === generation) {
      pushPending = false;
      schedulePush(0);
    }
  }
}

function schedulePush(delay = 700): void {
  if (!activeUserId || !ready) return;
  clearPushTimer();
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void pushLocal();
  }, delay);
}

export async function requestSyncNow(): Promise<void> {
  if (!activeUserId) return;
  if (!ready) {
    if (state.phase === "conflict") return;
    await activateSession(accountIdentity(activeUserId, activeEmail), true);
    return;
  }
  schedulePush(0);
}

if (typeof window !== "undefined") {
  subscribeProfile(() => {
    if (suppressProfileEvents > 0) return;
    if (!activeUserId || !ready) return;
    schedulePush();
  });
  window.addEventListener("online", () => {
    if (activeUserId && ready) schedulePush(0);
  });
}
